import { GUIDE_EXPERTISE, paymentConsoleName } from '@kwetuly/shared';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { getDictionary, getLocale, type Dictionary } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { requireAdmin } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { languageName, specialtyName } from '@/components/guide-card';
import { jobRoleName } from '@/lib/labels';
import { LEGACY_DOCS, copiedLegacyPaths, legacyKindChecks } from '@/lib/legacy-documents';
import { dateRange, maskPhone } from '@/lib/admin-format';
import { SavedNote } from '@/components/saved-note';
import { SubmitButton } from '@/components/submit-button';
import { reviewGroupTrip, confirmPhone, reviewGuide, reviewJob, setPaidOut, setPaidOutWithReason, setReviewHidden } from '../actions';
import { PendingPackages } from '../pending-packages';
import { BusinessesAdmin } from '../businesses-admin';

type PendingJob = {
  id: string;
  company_name: string;
  role_needed: string;
  title: string;
  kind: 'crew' | 'handover';
  location: string;
  pay: string | null;
  how_to_apply: string;
  description: string | null;
  updated_at: string;
};

async function PendingJobs({ t, locale }: { t: Dictionary; locale: Locale }) {
  const user = await requireAdmin(locale);
  if (user.role !== 'admin') return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from('jobs')
    .select('id, company_name, role_needed, title, location, pay, how_to_apply, description, kind, updated_at')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .returns<PendingJob[]>();
  const jobs = data ?? [];

  return (
    <section id="jobs" className="mt-12">
      <h2 className="text-2xl font-bold">Jobs ({jobs.length})</h2>
      {jobs.length === 0 && <p className="mt-3 text-muted">No jobs waiting for review.</p>}
      <div className="mt-4 space-y-4">
        {jobs.map((j) => (
          <div key={j.id} className="card grid gap-4 sm:grid-cols-[1fr_auto]">
            <div className="space-y-1 text-sm">
              <p className="text-base font-semibold">{j.title} · {j.kind === 'handover' ? 'Client handover' : jobRoleName(j.role_needed, locale)}</p>
              <p>{j.company_name} · {j.location} · {j.pay ?? 'Pay not given'}</p>
              <p className="text-muted">{j.description}</p>
              <p>{j.how_to_apply}</p>
            </div>
            <form action={reviewJob} className="flex items-start gap-2">
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="job_id" value={j.id} />
              <input type="hidden" name="updated_at" value={j.updated_at} />
              <button name="decision" value="approve" className="btn px-4 py-2 text-sm">{t.admin.approve}</button>
              <button name="decision" value="reject" className="btn-outline px-4 py-2 text-sm">{t.admin.reject}</button>
            </form>
          </div>
        ))}
      </div>
    </section>
  );
}

export const metadata: Metadata = { title: 'Admin', robots: { index: false } };

type PendingGuide = {
  owner_id: string;
  id: string;
  slug: string;
  display_name: string;
  headline: string | null;
  base_region: string;
  specialties: string[];
  languages: string[];
  expertise: string[];
  female_guide: boolean;
  association: string | null;
  created_at: string;
  updated_at: string;
  verification_status: 'pending' | 'approved' | 'rejected';
  identity_checked_at: string | null;
  licence_checked_at: string | null;
  first_aid_checked_at: string | null;
  first_aid_valid_until: string | null;
  guide_private: {
    phone: string | null;
    whatsapp_number: string | null;
    registration_number: string | null;
    kinapa_tanapa_id: string | null;
    id_document_path: string | null;
    license_document_path: string | null;
    first_aid_document_path: string | null;
  } | null;
};

const DOCUMENTS = LEGACY_DOCS;

// The old long admin page, kept as "All sections (old page)" until phase 2 moves each section.
export default async function AdminPage({ searchParams }: PageProps<'/[lang]/admin/all'>) {
  const [t, locale] = await Promise.all([getDictionary(), getLocale()]);
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <Link href={`/${locale}/admin`} className="text-sm font-semibold text-forest underline">Admin home</Link>
      <h1 className="mt-2 text-3xl font-bold">All sections (old page)</h1>
      <p className="mt-1 text-muted">
        Everything on one page, as before. The new <Link href={`/${locale}/admin/review`} className="font-semibold text-forest underline">review page</Link> approves several ready items at once.
      </p>
      <Suspense fallback={<div className="mt-6 h-64 animate-pulse rounded-[5px] bg-surface" />}>
        <ResultNotice searchParams={searchParams} />
        <PendingList t={t} locale={locale} />
        <PendingPackages t={t} locale={locale} />
        <BusinessesAdmin t={t} locale={locale} />
        <PendingJobs t={t} locale={locale} />
        <PendingGroupTrips t={t} locale={locale} searchParams={searchParams} />
        <Payments t={t} locale={locale} searchParams={searchParams} />
        <LatestRequests t={t} locale={locale} />
        <Inbox locale={locale} />
        <RecentReviews locale={locale} />
      </Suspense>
    </div>
  );
}

// The result of the last approve or reject on this page (group trip phone errors show in their section).
async function ResultNotice({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { error, done } = await searchParams;
  const message =
    error === 'changed'
      ? 'Nothing was changed: this item changed or was already decided after the page was loaded. Look at it again below.'
      : error === 'save'
        ? 'Could not save. Nothing was changed. Please try again.'
        : error === 'checks'
          ? 'Not approved: the ID and the licence must both be ticked first. Any ticks you made were saved; tick both, then approve.'
          : null;
  if (message) return <p role="alert" className="mt-6 rounded-[5px] bg-red-50 p-4 text-red-800">{message}</p>;
  const saved = done === 'approved' ? 'Approved.' : done === 'rejected' ? 'Rejected.' : done === 'checks' ? 'Checks saved.' : done === 'phone' ? 'Phone confirmed.' : null;
  return saved ? <SavedNote className="mt-6 rounded-[5px] bg-mint p-4 font-semibold text-forest">{saved}</SavedNote> : null;
}

// Group trips wait here until approved. Check the organiser, dates, price and what is included.
async function PendingGroupTrips({ t, locale, searchParams }: { t: Dictionary; locale: Locale; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireAdmin(locale);
  if (user.role !== 'admin') return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from('group_trips')
    .select('id, organizer_id, organizer_kind, already_going, title, description, company_name, region, start_date, end_date, price_per_person_usd, min_people, max_people, includes, updated_at, guides(display_name, slug), group_trip_private(contact)')
    .eq('status', 'pending')
    .eq('cancelled', false)
    .order('created_at', { ascending: true })
    .returns<{ id: string; updated_at: string; organizer_id: string; organizer_kind: string; already_going: number; group_trip_private: { contact: string } | null; title: string; description: string; company_name: string | null; region: string; start_date: string; end_date: string; price_per_person_usd: number; min_people: number; max_people: number; includes: string | null; guides: { display_name: string; slug: string } | null }[]>();
  const trips = data ?? [];
  // Travellers' groups need a confirmed phone before approval: call the number, then confirm it here.
  const ids = trips.filter((g) => g.organizer_kind === 'traveller').map((g) => g.organizer_id);
  const { data: people } = ids.length
    ? await supabase.from('profiles').select('id, full_name, phone, phone_called_at').in('id', ids)
    : { data: [] as { id: string; full_name: string | null; phone: string | null; phone_called_at: string | null }[] };
  const person = new Map((people ?? []).map((p) => [p.id, p]));
  const { error: errorParam } = await searchParams;
  const notice =
    errorParam === 'phone_changed'
      ? 'Not confirmed: the organiser’s phone number changed after this page was loaded (or none was shown). Check the new number below, call it, then press "Phone confirmed" again.'
      : errorParam === 'phone_confirm'
        ? 'Could not save the phone confirmation. Please try again.'
        : errorParam === 'phone'
          ? 'Not approved: the traveller organiser’s phone number is not confirmed yet.'
          : null;

  return (
    <section id="groups" className="mt-12">
      <h2 className="text-2xl font-bold">Group trips ({trips.length})</h2>
      {notice && <p role="alert" className="mt-4 rounded-[5px] bg-red-50 p-4 text-red-800">{notice}</p>}
      {trips.length === 0 && <p className="mt-3 text-muted">No group trips waiting for review.</p>}
      <div className="mt-4 space-y-4">
        {trips.map((g) => (
          <div key={g.id} className="card grid gap-4 sm:grid-cols-[1fr_auto]">
            <div className="space-y-1 text-sm">
              <Link href={`/${locale}/group-trips/${g.id}`} className="text-base font-semibold underline">{g.title}</Link>
              <p>
                {g.guides ? `Guide: ${g.guides.display_name}` : g.organizer_kind === 'traveller' ? `Traveller: ${person.get(g.organizer_id)?.full_name ?? 'no name given'}` : `Company: ${g.company_name}`} · {g.region} · {dateRange(g.start_date, g.end_date)}
              </p>
              {g.already_going > 0 && <p>Completing a group: {g.already_going} already going</p>}
              {g.group_trip_private && <p>Contact given: {g.group_trip_private.contact}</p>}
              {g.organizer_kind === 'traveller' && (
                <p className={person.get(g.organizer_id)?.phone_called_at ? 'font-semibold text-forest' : 'font-semibold text-red-800'}>
                  Phone {person.get(g.organizer_id)?.phone ?? '(none given)'}:{' '}
                  {person.get(g.organizer_id)?.phone_called_at ? 'confirmed' : 'not confirmed yet. Call this number, then press "Phone confirmed".'}
                </p>
              )}
              <p>${g.price_per_person_usd} per person · {g.min_people}–{g.max_people} people</p>
              <p className="whitespace-pre-line text-muted">{g.description}</p>
              {g.includes && <p className="text-muted">Includes: {g.includes}</p>}
            </div>
            <form action={reviewGroupTrip} className="flex items-start gap-2">
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="group_trip_id" value={g.id} />
              <input type="hidden" name="updated_at" value={g.updated_at} />
              <button name="decision" value="approve" className="btn px-4 py-2 text-sm">{t.admin.approve}</button>
              <button name="decision" value="reject" className="btn-outline px-4 py-2 text-sm">{t.admin.reject}</button>
            </form>
            {g.organizer_kind === 'traveller' && !person.get(g.organizer_id)?.phone_called_at && (
              <form action={confirmPhone} className="sm:col-span-2">
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="user_id" value={g.organizer_id} />
                <input type="hidden" name="phone" value={person.get(g.organizer_id)?.phone ?? ''} />
                <button className="btn-outline px-4 py-2 text-sm">Phone confirmed</button>
              </form>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Dar_es_Salaam', dateStyle: 'medium', timeStyle: 'short' });

// Trip enquiries (not addressed to a single guide) and sign-ups from partner and coming-soon pages.
async function Inbox({ locale }: { locale: Locale }) {
  const user = await requireAdmin(locale);
  if (user.role !== 'admin') return null;
  const supabase = await createClient();
  // Enquiries to sample guides have no guide to read them, so they come here too.
  const { data: sampleGuides } = await supabase.from('guides').select('id').eq('is_sample', true);
  const sampleIds = (sampleGuides ?? []).map((g) => g.id as string);
  const [leads, signups] = await Promise.all([
    supabase
      .from('leads')
      .select('id, traveler_name, traveler_contact, message, created_at, trips(title_en), providers(business_name, is_sample), guides(display_name)')
      .or(sampleIds.length ? `guide_id.is.null,guide_id.in.(${sampleIds.join(',')})` : 'guide_id.is.null')
      .order('created_at', { ascending: false })
      .limit(30)
      .returns<{ id: string; traveler_name: string; traveler_contact: string; message: string | null; created_at: string; trips: { title_en: string } | null; providers: { business_name: string; is_sample: boolean } | null; guides: { display_name: string } | null }[]>(),
    supabase
      .from('interest_signups')
      .select('id, section, item, kind, name, contact, business_name, message, locale, created_at, user_id')
      .order('created_at', { ascending: false })
      .limit(50)
      .returns<{ id: string; section: string; item: string; kind: string; name: string; contact: string; business_name: string | null; message: string | null; locale: string; created_at: string; user_id: string | null }[]>(),
  ]);

  return (
    <section id="inbox" className="mt-12 grid gap-8 lg:grid-cols-2">
      <div>
        <h2 className="text-2xl font-bold">Trip enquiries ({leads.data?.length ?? 0})</h2>
        <ul className="mt-4 space-y-3">
          {(leads.data ?? []).map((l) => (
            <li key={l.id} className="card p-4 text-sm">
              <p className="font-semibold">{l.trips?.title_en ?? (l.guides ? `To ${l.guides.display_name}` : l.providers ? `To ${l.providers.business_name}${l.providers.is_sample ? ' (sample listing)' : ''}` : 'General enquiry')}</p>
              <p>{l.traveler_name} · {l.traveler_contact}</p>
              {l.message && <p className="mt-1 whitespace-pre-line text-muted">{l.message}</p>}
              <p className="mt-1 text-xs text-muted">{when(l.created_at)}</p>
            </li>
          ))}
          {!leads.data?.length && <li className="text-muted">No enquiries without a guide.</li>}
        </ul>
      </div>
      <div>
        <h2 className="text-2xl font-bold">Sign-ups & partner applications ({signups.data?.length ?? 0})</h2>
        <ul className="mt-4 space-y-3">
          {(signups.data ?? []).map((s) => (
            <li key={s.id} className={`card p-4 text-sm ${s.section === 'partners' ? 'border-leaf' : ''}`}>
              <p className="font-semibold">
                {s.section === 'partners' ? 'Travel agent application' : `${s.kind === 'business' ? 'Business listing' : 'Traveller interest'}: ${s.section} / ${s.item}`}
              </p>
              <p>{s.business_name ? `${s.business_name} · ` : ''}{s.name} · {s.contact} · {s.locale.toUpperCase()}</p>
              {s.message && <p className="mt-1 whitespace-pre-line text-muted">{s.message}</p>}
              {/* user_id (20261126000060): set when it was sent signed in; older rows and signed-out forms have none. */}
              <p className="mt-1 text-xs text-muted">{when(s.created_at)} · {s.user_id ? 'Linked to an account' : 'No account linked'}</p>
            </li>
          ))}
          {!signups.data?.length && <li className="text-muted">No sign-ups yet.</li>}
        </ul>
      </div>
    </section>
  );
}

async function RecentReviews({ locale }: { locale: Locale }) {
  const user = await requireAdmin(locale);
  if (user.role !== 'admin') return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from('guide_reviews')
    .select('id, author_name, rating, body, hidden, created_at, guides(display_name, slug)')
    .order('created_at', { ascending: false })
    .limit(30)
    .returns<{ id: string; author_name: string; rating: number; body: string; hidden: boolean; created_at: string; guides: { display_name: string; slug: string } | null }[]>();

  return (
    <section id="reviews" className="mt-12">
      <h2 className="text-2xl font-bold">Latest reviews</h2>
      <ul className="mt-4 space-y-3">
        {(data ?? []).map((r) => (
          <li key={r.id} className={`card grid gap-3 p-4 text-sm sm:grid-cols-[1fr_auto] ${r.hidden ? 'opacity-60' : ''}`}>
            <div>
              <p className="font-semibold">
                {'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)} · {r.guides?.display_name} · by {r.author_name}
                {r.hidden && ' · Hidden'}
              </p>
              <p className="mt-1 whitespace-pre-line">{r.body}</p>
              <p className="mt-1 text-xs text-muted">{when(r.created_at)}</p>
            </div>
            <form action={setReviewHidden}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="review_id" value={r.id} />
              <input type="hidden" name="hidden" value={r.hidden ? 'false' : 'true'} />
              <button className="btn-outline px-4 py-2 text-sm">{r.hidden ? 'Show' : 'Hide'}</button>
            </form>
          </li>
        ))}
        {!data?.length && <li className="text-muted">No reviews yet.</li>}
      </ul>
    </section>
  );
}

async function PendingList({ t, locale }: { t: Dictionary; locale: Locale }) {
  const user = await requireAdmin(locale);
  if (user.role !== 'admin') redirect(`/${locale}`);

  const supabase = await createClient();
  const { data } = await supabase
    .from('guides')
    .select(
      'id, owner_id, slug, display_name, headline, base_region, specialties, languages, expertise, female_guide, association, created_at, updated_at, verification_status, identity_checked_at, licence_checked_at, first_aid_checked_at, first_aid_valid_until, guide_private(phone, whatsapp_number, registration_number, kinapa_tanapa_id, id_document_path, license_document_path, first_aid_document_path)',
    )
    .in('verification_status', ['pending', 'approved'])
    .order('created_at', { ascending: true })
    .returns<PendingGuide[]>();
  // Old paths copied into person_documents and kinds checked there are reviewed only in Documents
  // (security review M3, badge sync): they are read-only here and do not count as unchecked.
  const all = data ?? [];
  const [copied, checks] = await Promise.all([
    copiedLegacyPaths(supabase, all.flatMap((g) => DOCUMENTS.map((doc) => g.guide_private?.[doc.path]))),
    legacyKindChecks(supabase, all.map((g) => g.owner_id)),
  ]);
  // Fails closed: if either lookup could not be read, every box is read-only.
  const readOnly = (g: PendingGuide, doc: (typeof DOCUMENTS)[number]) => {
    const path = g.guide_private?.[doc.path];
    if (!copied || !checks) return true;
    return !!checks.get(g.owner_id)?.[doc.kind] || (!!path && copied.has(path));
  };
  // New applications, plus approved guides who uploaded a document that still needs a check.
  const guides = all.filter((g) => g.verification_status === 'pending' || DOCUMENTS.some((doc) => !readOnly(g, doc) && g.guide_private?.[doc.path] && !g[doc.check]));

  // Short-lived links to the private documents, keyed "guideId:path".
  const docLinks = new Map<string, string>();
  await Promise.all(
    guides.flatMap((g) =>
      DOCUMENTS.map(async (doc) => {
        const path = g.guide_private?.[doc.path];
        if (!path || readOnly(g, doc)) return;
        const { data: signed } = await supabase.storage.from('verification').createSignedUrl(path, 600);
        if (signed) docLinks.set(`${g.id}:${doc.path}`, signed.signedUrl);
      }),
    ),
  );

  if (guides.length === 0) return <p className="mt-6 text-muted">{t.admin.none}</p>;

  return (
    <div className="mt-6 space-y-4">
      <h2 className="font-semibold text-muted">
        {t.admin.pending} ({guides.length})
      </h2>
      {guides.map((g) => {
        const p = g.guide_private;
        return (
          <div key={g.id} className="card grid gap-4 sm:grid-cols-[1fr_auto]">
            <div className="space-y-1 text-sm">
              <p className="text-base font-semibold">{g.display_name}</p>
              {g.headline && <p className="text-muted">{g.headline}</p>}
              <p>{g.base_region} · {g.specialties.map((s) => specialtyName(s, locale)).join(', ')}</p>
              <p>{g.languages.map(languageName).join(', ')}</p>
              {(g.expertise.length > 0 || g.female_guide) && (
                <p className="font-semibold text-amber-700">
                  {/* Special skills are self-declared: ask for proof before approving. */}
                  Check proof: {[...(g.female_guide ? ['Female guide'] : []), ...GUIDE_EXPERTISE.filter((e) => g.expertise.includes(e.id)).map((e) => e.label.en)].join(', ')}
                </p>
              )}
              <p>Registration: <strong>{p?.registration_number ?? 'not given'}</strong> · KINAPA/TANAPA: {p?.kinapa_tanapa_id ?? 'not given'}</p>
              <p>Phone: {p?.phone ?? 'not given'} · WhatsApp: {p?.whatsapp_number ?? 'not given'}{g.association ? ` · ${g.association}` : ''}</p>
              {g.verification_status === 'approved' && <p className="font-semibold text-leaf-dark">Approved guide: new document to check</p>}
            </div>
            {/* Tick only what you actually looked at: each tick shows publicly as "… checked". */}
            <form action={reviewGuide} className="space-y-2 text-sm sm:w-72">
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="guide_id" value={g.id} />
              <input type="hidden" name="updated_at" value={g.updated_at} />
              <input type="hidden" name="with_checks" value="1" />
              <p className="text-xs text-muted">
                New uploads: <Link href={`/${locale}/admin/documents`} className="font-semibold text-forest underline">Documents</Link>
              </p>
              {DOCUMENTS.map((doc) => {
                if (readOnly(g, doc)) {
                  return (
                    <p key={doc.field} className="text-muted">
                      <input type="hidden" name={doc.field} value="keep" />
                      {doc.label}: in Documents
                    </p>
                  );
                }
                const link = docLinks.get(`${g.id}:${doc.path}`);
                return (
                  <label key={doc.field} className="flex items-center gap-2">
                    <input type="checkbox" name={doc.field} defaultChecked={!!g[doc.check]} disabled={!link} className="size-4 accent-leaf" />
                    {/* A box that cannot be ticked keeps any earlier check as it is. */}
                    {!link && <input type="hidden" name={doc.field} value="keep" />}
                    {link ? (
                      <a href={link} target="_blank" rel="noopener" className="font-semibold text-leaf-dark underline">
                        {doc.label} checked
                      </a>
                    ) : (
                      <span className="text-muted">{doc.label}: not uploaded</span>
                    )}
                  </label>
                );
              })}
              <label className="block">
                <span className="text-xs text-muted">First aid valid until</span>
                <input type="date" name="first_aid_valid_until" defaultValue={g.first_aid_valid_until ?? ''} className="field py-1.5" />
              </label>
              <div className="flex gap-2 pt-1">
                {g.verification_status === 'pending' ? (
                  <>
                    <button name="decision" value="approve" className="btn px-4 py-2 text-sm">{t.admin.approve}</button>
                    <button name="decision" value="reject" className="btn-outline px-4 py-2 text-sm">{t.admin.reject}</button>
                  </>
                ) : (
                  <button name="decision" value="checks" className="btn px-4 py-2 text-sm">Save checks</button>
                )}
              </div>
            </form>
          </div>
        );
      })}
    </div>
  );
}

type PaymentRow = {
  id: string;
  user_id: string;
  payee_user_id: string | null;
  description: string;
  amount_tzs: number;
  amount_usd: number;
  status: string;
  order_id: string;
  provider_reference: string | null;
  provider_channel: string | null;
  payout_done: boolean;
  kind: 'offer_deposit' | 'group_deposit';
  trip_offer_id: string | null;
  group_member_id: string | null;
  // Added by 20261016001100_security_review_fixes.sql; optional until that migration is applied.
  payout_by?: string | null;
  payout_at?: string | null;
  // Added by the payout override migration; optional until it is applied.
  payout_override_reason?: string | null;
  payout_override_by?: string | null;
  payout_override_at?: string | null;
  // Added by 20261016001600_payments_review_fixes.sql; optional until that migration is applied.
  provider_amount?: number | null;
  // Added by 20261122100000_flutterwave_provider.sql; optional until that migration is applied.
  provider?: string | null;
  status_reason?: string | null;
  status_source?: string | null;
  created_at: string;
};

// Phone numbers on the payments list are masked with maskPhone (lib/admin-format).

// Deposits paid on the payment processor's page. Kwetuly pays them out to the guide or company, then ticks them here.
// Paid deposits the database will refuse to mark paid out, by exactly the rule in private.guard_payout.
// A paid, not-yet-paid-out deposit is stopped when:
// * group deposit: its trip is cancelled or rejected (status not 'approved' or 'pending'), or the
//   traveller's spot was declined ('cancelled' does not block);
// * offer deposit: the offer is not 'accepted' (the request's status is not checked);
// * the payee is not approved: for a guide-run trip or offer, the guide row must belong to the payee,
//   be 'approved' and not a sample; otherwise the payee must own an approved, non-sample business;
//   no payee at all is stopped;
// * the spot or offer row is gone, or the kind is unknown.
// Stopped rows get the reason box instead of the plain tick. If a lookup itself fails, the row keeps
// the plain tick and the database decides.
async function stoppedDeposits(supabase: Awaited<ReturnType<typeof createClient>>, rows: PaymentRow[]): Promise<Set<string>> {
  const unpaidOut = rows.filter((r) => r.status === 'paid' && !r.payout_done);
  const memberIds = unpaidOut.flatMap((r) => (r.kind === 'group_deposit' && r.group_member_id ? [r.group_member_id] : []));
  const offerIds = unpaidOut.flatMap((r) => (r.kind === 'offer_deposit' && r.trip_offer_id ? [r.trip_offer_id] : []));
  const [members, offers] = await Promise.all([
    memberIds.length
      ? supabase
          .from('group_trip_members')
          .select('id, status, group_trips(status, cancelled, guide_id)')
          .in('id', memberIds)
          .returns<{ id: string; status: string; group_trips: { status: string; cancelled: boolean; guide_id: string | null } | null }[]>()
      : Promise.resolve({ data: [], error: null }),
    offerIds.length
      ? supabase.from('trip_offers').select('id, status, guide_id').in('id', offerIds).returns<{ id: string; status: string; guide_id: string | null }[]>()
      : Promise.resolve({ data: [], error: null }),
  ]);
  const memberRows = new Map((members.data ?? []).map((m) => [m.id, m]));
  const offerRows = new Map((offers.data ?? []).map((o) => [o.id, o]));

  // The guide behind each row (null: run by a business or a company), then the payee checks.
  const guideOf = (r: PaymentRow): string | null =>
    r.kind === 'group_deposit' ? (memberRows.get(r.group_member_id ?? '')?.group_trips?.guide_id ?? null) : (offerRows.get(r.trip_offer_id ?? '')?.guide_id ?? null);
  const guideIds = [...new Set(unpaidOut.map(guideOf).filter((g): g is string => !!g))];
  const businessPayees = [...new Set(unpaidOut.filter((r) => !guideOf(r) && r.payee_user_id).map((r) => r.payee_user_id!))];
  const [guides, providers] = await Promise.all([
    guideIds.length
      ? supabase
          .from('guides')
          .select('id, owner_id, verification_status, is_sample')
          .in('id', guideIds)
          .returns<{ id: string; owner_id: string; verification_status: string; is_sample: boolean }[]>()
      : Promise.resolve({ data: [], error: null }),
    businessPayees.length
      ? supabase
          .from('providers')
          .select('owner_id, verification_status, is_sample')
          .in('owner_id', businessPayees)
          .returns<{ owner_id: string; verification_status: string; is_sample: boolean }[]>()
      : Promise.resolve({ data: [], error: null }),
  ]);
  const guideRows = new Map((guides.data ?? []).map((g) => [g.id, g]));
  const approvedBusinessOwners = new Set((providers.data ?? []).filter((p) => p.verification_status === 'approved' && !p.is_sample).map((p) => p.owner_id));

  const payeeStopped = (r: PaymentRow): boolean => {
    if (!r.payee_user_id) return true;
    const gid = guideOf(r);
    if (gid) {
      if (guides.error) return false;
      const guide = guideRows.get(gid);
      return !guide || guide.owner_id !== r.payee_user_id || guide.verification_status !== 'approved' || guide.is_sample;
    }
    if (providers.error) return false;
    return !approvedBusinessOwners.has(r.payee_user_id);
  };

  const stopped = new Set<string>();
  for (const r of unpaidOut) {
    let stop: boolean;
    if (r.kind === 'group_deposit') {
      const member = r.group_member_id ? memberRows.get(r.group_member_id) : undefined;
      if (members.error && r.group_member_id) stop = false;
      else if (!member) stop = true;
      else {
        const trip = member.group_trips;
        stop = !trip || trip.cancelled || (trip.status !== 'approved' && trip.status !== 'pending') || member.status === 'declined' || payeeStopped(r);
      }
    } else if (r.kind === 'offer_deposit') {
      const offer = r.trip_offer_id ? offerRows.get(r.trip_offer_id) : undefined;
      if (offers.error && r.trip_offer_id) stop = false;
      else if (!offer) stop = true;
      else stop = offer.status !== 'accepted' || payeeStopped(r);
    } else {
      stop = true;
    }
    if (stop) stopped.add(r.id);
  }
  return stopped;
}

async function Payments({ t, locale, searchParams }: { t: Dictionary; locale: Locale; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireAdmin(locale);
  if (user.role !== 'admin') return null;
  const { payout, row, why } = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase
    .from('payments')
    // '*' keeps this list working before and after the payout_by / payout_at columns exist.
    .select('*')
    .neq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(50)
    .returns<PaymentRow[]>();
  const rows = data ?? [];
  const ids = [...new Set(rows.flatMap((r) => [r.user_id, r.payee_user_id, r.payout_by ?? null, r.payout_override_by ?? null]).filter(Boolean) as string[])];
  const { data: people } = ids.length
    ? await supabase.from('profiles').select('id, full_name, phone').in('id', ids).returns<{ id: string; full_name: string | null; phone: string | null }[]>()
    : { data: [] };
  const who = (id: string | null) => {
    const person = people?.find((p) => p.id === id);
    return person ? [person.full_name, maskPhone(person.phone)].filter(Boolean).join(' · ') : 'unknown';
  };
  const stopped = await stoppedDeposits(supabase, rows);
  // Provider fee and settled amount: admin-only table (payers and payees cannot read it).
  const { data: details } = rows.length
    ? await supabase
        .from('payment_provider_details')
        .select('payment_id, provider_fee, provider_fee_currency, provider_settled_amount, provider_settled_currency')
        .in('payment_id', rows.map((r) => r.id))
        .returns<{ payment_id: string; provider_fee: string | null; provider_fee_currency: string | null; provider_settled_amount: string | null; provider_settled_currency: string | null }[]>()
    : { data: [] };
  const detailOf = (id: string) => details?.find((d) => d.payment_id === id);
  const a = t.admin;
  const payoutNote =
    payout === 'refused'
      ? a.payoutRefused
      : payout === 'error'
        ? a.payoutError
        : payout === 'reason'
          ? a.overrideReasonError
          : payout === 'not_admin'
            ? a.overrideNotAdmin
            : payout === 'override_refused'
              ? a.overrideRefused
              : null;
  // Which checks refused the last tick (from the database's error details), in plain words.
  const refusalText: Record<string, string> = { trip: a.refusedTrip, member_declined: a.refusedMemberDeclined, payee_not_approved: a.refusedPayee };
  const refusalReasons =
    payout === 'refused' && typeof why === 'string'
      ? [...new Set(why.split(','))].flatMap((code) => (refusalText[code.trim()] ? [refusalText[code.trim()]] : []))
      : [];
  // The reason box is offered only on rows shown as blocked, or the row the database just refused
  // (or whose override just failed, so the admin can correct the reason).
  const failedRow = payoutNote && payout !== 'error' && typeof row === 'string' ? row : null;
  const offerOverride = (p: PaymentRow) => p.status === 'paid' && !p.payout_done && (stopped.has(p.id) || p.id === failedRow);

  return (
    <section id="payments" className="mt-12 scroll-mt-24">
      <h2 className="text-2xl font-bold">{a.paymentsTitle} ({rows.length})</h2>
      {payoutNote && (
        <div role="alert" className="mt-3 rounded-[5px] bg-red-50 p-4 text-red-800">
          <p>{payoutNote}</p>
          {refusalReasons.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 font-semibold">
              {refusalReasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {payout === 'overridden' && <SavedNote className="mt-3 rounded-[5px] bg-mint p-4 font-semibold text-forest">{a.overrideDone}</SavedNote>}
      {rows.length === 0 && <p className="mt-3 text-muted">{a.noPayments}</p>}
      <ul className="mt-4 space-y-3">
        {rows.map((p) => (
          <li key={p.id} className="card grid gap-3 p-5 sm:grid-cols-[1fr_auto] sm:items-center">
            <div className="text-sm">
              <p className="font-bold">
                {p.description} · TZS {p.amount_tzs.toLocaleString('en')} (${p.amount_usd})
                <span
                  className={`ml-2 rounded-[5px] px-2 py-0.5 text-xs font-semibold ${
                    p.status === 'paid' ? 'bg-mint text-forest' : p.status === 'review' ? 'bg-gold/25 text-charcoal' : 'bg-red-50 text-red-800'
                  }`}
                >
                  {p.status === 'review' ? `review: check in the ${paymentConsoleName(p.provider)}` : p.status}
                </span>
              </p>
              {p.provider_amount != null && Number(p.provider_amount) !== p.amount_tzs && (
                <p className="font-semibold">Provider reported TZS {Number(p.provider_amount).toLocaleString('en')}</p>
              )}
              {p.status_reason && p.status !== 'paid' && <p className="font-semibold">Reason: {p.status_reason.replace(/_/g, ' ')}</p>}
              {detailOf(p.id)?.provider_fee != null && (
                <p className="text-muted">
                  Provider fee (paid by Kwetuly): {detailOf(p.id)?.provider_fee_currency ?? ''} {detailOf(p.id)?.provider_fee}
                  {detailOf(p.id)?.provider_settled_amount != null &&
                    ` · settled ${detailOf(p.id)?.provider_settled_currency ?? ''} ${detailOf(p.id)?.provider_settled_amount}`}
                </p>
              )}
              <p className="text-muted">
                {new Date(p.created_at).toLocaleString('en-GB', { timeZone: 'Africa/Dar_es_Salaam' })} · {p.provider ?? ''} {p.provider_channel ?? ''} {p.provider_reference ?? ''} · {p.order_id}
              </p>
              <p>From: {who(p.user_id)}</p>
              <p className="font-semibold">{a.payee}: {who(p.payee_user_id)}</p>
              {p.payout_done && p.payout_at && (
                <p className="text-muted">
                  {a.paidOut}: {new Date(p.payout_at).toLocaleString('en-GB', { timeZone: 'Africa/Dar_es_Salaam' })} · {who(p.payout_by ?? null)}
                </p>
              )}
              {p.payout_done && p.payout_override_reason && (
                <div className="mt-2 rounded-[5px] bg-gold/25 p-3">
                  <p className="font-semibold">
                    {a.overrideBy}
                    {p.payout_override_at ? `: ${new Date(p.payout_override_at).toLocaleString('en-GB', { timeZone: 'Africa/Dar_es_Salaam' })}` : ''} · {who(p.payout_override_by ?? null)}
                  </p>
                  <p className="mt-1 whitespace-pre-line break-words">{p.payout_override_reason}</p>
                </div>
              )}
            </div>
            {offerOverride(p) && (
              <form action={setPaidOutWithReason} className="w-full space-y-2 sm:w-72">
                {stopped.has(p.id) && <p className="rounded-[5px] bg-gold/25 p-3 text-sm font-semibold text-charcoal">{a.payoutBlocked}</p>}
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="payment_id" value={p.id} />
                <label className="block">
                  <span className="label">{a.overrideLabel}</span>
                  <textarea name="reason" required maxLength={500} aria-describedby={`override-hint-${p.id}`} className="field min-h-20 text-sm" />
                </label>
                <p id={`override-hint-${p.id}`} className="text-xs text-muted">{a.overrideHint}</p>
                <SubmitButton className="btn-outline w-full px-4 py-2 text-sm">{a.overrideCta}</SubmitButton>
              </form>
            )}
            {p.status === 'paid' && !offerOverride(p) && (
              <form action={setPaidOut}>
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="payment_id" value={p.id} />
                <input type="hidden" name="done" value={p.payout_done ? 'false' : 'true'} />
                <button className={p.payout_done ? 'btn-outline px-4 py-2 text-sm' : 'btn px-4 py-2 text-sm'}>
                  {p.payout_done ? `✓ ${a.paidOut}` : a.markPaidOut}
                </button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

async function LatestRequests({ t, locale }: { t: Dictionary; locale: Locale }) {
  const user = await requireAdmin(locale);
  if (user.role !== 'admin') return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from('trip_requests')
    .select('id, title, traveler_name, status, offers_count, created_at')
    .order('created_at', { ascending: false })
    .limit(15)
    .returns<{ id: string; title: string; traveler_name: string; status: string; offers_count: number; created_at: string }[]>();
  const rows = data ?? [];

  return (
    <section id="requests" className="mt-12 scroll-mt-24">
      <h2 className="text-2xl font-bold">{t.admin.requestsTitle} ({rows.length})</h2>
      {rows.length === 0 && <p className="mt-3 text-muted">No trip requests yet.</p>}
      <ul className="mt-4 divide-y divide-line rounded-[5px] border border-line bg-white">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/${locale}/requests/${r.id}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm hover:bg-surface">
              <span className="font-semibold">{r.title} · {r.traveler_name}</span>
              <span className="text-muted">{r.status} · {r.offers_count} offers · {new Date(r.created_at).toLocaleDateString('en-GB')}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
