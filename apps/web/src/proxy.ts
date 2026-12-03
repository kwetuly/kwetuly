import { NextResponse, type NextRequest } from 'next/server';
import { defaultLocale, hasLocale, type Locale } from '@/i18n/config';
import { updateSession } from '@/lib/supabase/proxy';
import { hasPreviewAccess, PREVIEW_COOKIE, siteClosed } from '@/lib/coming-soon';
import { CURRENCY_COOKIE, CURRENCY_COOKIE_MAX_AGE, guessCurrency, parseCurrencyCookie } from '@/lib/currency-cookie';

function preferredLocale(request: NextRequest): Locale {
  const saved = request.cookies.get('lang')?.value;
  if (saved && hasLocale(saved)) return saved;
  // Accept-Language looks like "pl-PL,pl;q=0.9,en;q=0.8": take the best-ranked language we support.
  const ranked = (request.headers.get('accept-language') ?? '')
    .split(',')
    .map((part) => {
      const [tag, q] = part.trim().split(';q=');
      return { base: tag.split('-')[0].toLowerCase(), q: q ? Number(q) : 1 };
    })
    .sort((a, b) => b.q - a.q);
  const best = ranked.find((r) => hasLocale(r.base))?.base;
  return best && hasLocale(best) ? best : defaultLocale;
}

// Pages a visitor can open while the site is closed (see src/lib/coming-soon.ts).
const OPEN_WHILE_CLOSED = ['/coming-soon', '/team-access'];

// Legal pages Google and Meta reviewers must reach without the team cookie: /privacy, /terms and
// /data-deletion, with or without a language prefix (/en/privacy, /sw/terms, ...). They then go
// through the normal language redirect and session handling below.
const LEGAL_PAGES = ['privacy', 'terms', 'data-deletion'];
function isLegalPage(pathname: string) {
  const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  if (parts.length === 1) return LEGAL_PAGES.includes(parts[0]);
  return parts.length === 2 && hasLocale(parts[0]) && LEGAL_PAGES.includes(parts[1]);
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const firstSegment = pathname.split('/')[1] ?? '';

  if (siteClosed() && !OPEN_WHILE_CLOSED.includes(pathname) && !isLegalPage(pathname) && !(await hasPreviewAccess(request.cookies.get(PREVIEW_COOKIE)?.value))) {
    const response = NextResponse.rewrite(new URL('/coming-soon', request.url));
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
    return response;
  }
  if (OPEN_WHILE_CLOSED.includes(pathname)) return NextResponse.next();

  // Icons, robots.txt and sitemap.xml are excluded by the matcher below so they are never redirected.
  // Pages live under /en/..., /sw/..., /fr/... and so on; send everything else to the visitor's language.
  if (!hasLocale(firstSegment) && !pathname.startsWith('/auth/')) {
    const url = request.nextUrl.clone();
    url.pathname = `/${preferredLocale(request)}${pathname === '/' ? '' : pathname}`;
    return NextResponse.redirect(url);
  }

  const response = NextResponse.next({ request });
  if (hasLocale(firstSegment)) {
    response.cookies.set('lang', firstSegment, { path: '/', maxAge: 60 * 60 * 24 * 365 });
  }
  // kw_cur (slice S49): the visitor's currency for the grey "about" estimate, set once from the
  // country Vercel saw (else the browser language's region). A valid cookie, including the visitor's
  // own "Show prices in" choice, is never overwritten. Display only; nothing is charged in it.
  if (!parseCurrencyCookie(request.cookies.get(CURRENCY_COOKIE)?.value)) {
    const currency = guessCurrency(request.headers.get('x-vercel-ip-country'), request.headers.get('accept-language'));
    if (currency) {
      response.cookies.set(CURRENCY_COOKIE, currency, { path: '/', maxAge: CURRENCY_COOKIE_MAX_AGE, sameSite: 'lax', secure: request.nextUrl.protocol === 'https:' });
    }
  }
  return updateSession(request, response, adminOnly(request) ?? groupTripMissing(request));
}

// Admin pages stream behind a loading skeleton, so a redirect made inside the page arrives after
// the page shell. Check here first, as the visitor, so everyone who is not an admin with a two-step
// session gets a real HTTP redirect and never receives any admin page. The pages and the database
// still check again (requireAdmin, private.is_admin()).
function adminOnly(request: NextRequest) {
  const match = /^\/([a-z]{2})\/admin(?:\/|$)/.exec(request.nextUrl.pathname);
  if (!match || !hasLocale(match[1])) return undefined;
  const lang = match[1];
  // Where to come back after signing in: the admin page itself, never a file address (a file is opened
  // only by the form on the documents page). The login action checks it again with safeLocalPath.
  const path = request.nextUrl.pathname;
  const next = /^\/[a-z]{2}\/admin\/documents\/[^/]+\/file\/?$/.test(path) ? `/${lang}/admin/documents` : path;
  // 303, not 307: a POST from an admin form (such as "Open the file") then arrives at sign-in as a GET.
  const go = (target: string) => {
    const response = NextResponse.redirect(new URL(target, request.url), 303);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  };
  return async (supabase: Parameters<NonNullable<Parameters<typeof updateSession>[2]>>[0], user: { id: string } | null) => {
    if (!user) return go(`/${lang}/login?next=${encodeURIComponent(next)}`);
    const [{ data: profile, error }, { data: level }] = await Promise.all([
      supabase.from('profiles').select('role').eq('id', user.id).maybeSingle() as PromiseLike<{ data: { role: string } | null; error: unknown }>,
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    ]);
    // On a database error stay closed: send them home rather than show admin pages.
    if (error || profile?.role !== 'admin') return go(`/${lang}`);
    if (level?.currentLevel === 'aal2') return null;
    if (level?.nextLevel === 'aal2') return go(`/${lang}/login/verify?next=${encodeURIComponent(next)}`);
    return go(`/${lang}/security?admin=two-step`);
  };
}

// Group trips are only visible to some people (pending trips to their organiser), so the page
// cannot know before streaming whether a trip exists. Check here, as the visitor, and answer
// unknown or hidden trips with a real HTTP 404 instead of a 200 "not found" page.
function groupTripMissing(request: NextRequest) {
  const match = /^\/([a-z]{2})\/group-trips\/([^/]+)\/?$/.exec(request.nextUrl.pathname);
  if (!match || !hasLocale(match[1]) || match[2] === 'new' || match[2] === 'mine') return undefined;
  const [, lang, id] = match;
  const notFound = () => NextResponse.rewrite(new URL(`/${lang}/not-found`, request.url), { status: 404, request: { headers: request.headers } });
  return async (supabase: Parameters<NonNullable<Parameters<typeof updateSession>[2]>>[0]) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return notFound();
    const { data, error } = await supabase.from('group_trips').select('id').eq('id', id).maybeSingle();
    // On a database error let the page decide, rather than show a wrong 404.
    return !error && !data ? notFound() : null;
  };
}

export const config = {
  matcher: ['/((?!_next/|api/|icon|apple-icon|favicon.ico|manifest.webmanifest|robots.txt|sitemap.xml|.*\\.(?:png|jpg|jpeg|svg|webp|ico|txt|xml)$).*)'],
};
