import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { avatarsPublicUrl, mediaPublicUrl, type MediaState } from '@kwetuly/shared';
import { getLocale } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { requireAdmin } from '@/lib/auth';
import { createClient } from '@/lib/supabase/server';
import { SubmitButton } from '@/components/submit-button';
import { AdminMenu } from '../admin-menu';
import { ConfirmSubmitButton } from '@/components/confirm-submit-button';
import { copyOldBusinessPhotos, decidePhoto, hideOldPhoto, resolveReport, retryOldPhoto } from './actions';

export const metadata: Metadata = { title: 'Admin: photos', robots: { index: false } };

type Report = {
  id: string; subject_kind: string; subject_id: string; reason: string; note: string | null; created_at: string;
  photo_path: string | null; photo_thumb_path: string | null; photo_state: MediaState | null;
  photo_subject_kind: 'guide' | 'provider' | 'listing' | null; photo_subject_id: string | null; open_reports_on_subject: number;
};
type OldLine = { id: string; provider_id: string; business_name: string; object_name: string | null; state: string; reason: string | null; tries: number };
type Photo = { id: string; subject_kind: 'guide' | 'provider' | 'listing'; subject_id: string; field: string; path: string; thumb_path: string; created_at: string; consent_version: string | null };

const REASONS: Record<string, string> = {
  privacy: 'Shows someone without agreement, or private details',
  offensive: 'Offensive or hurtful',
  misleading: 'False or misleading',
  not_theirs: 'Not their photo',
  unsafe: 'Dangerous or against the law',
  spam: 'Advertising or spam',
  other: 'Something else',
};

const SKIP_REASONS: Record<string, string> = {
  not_our_storage: 'not a photo uploaded here (link elsewhere)',
  download_failed: 'could not be downloaded',
  file_type: 'not a JPEG or WebP photo; the owner should upload it again as JPEG or WebP',
  too_big: 'over 2 MB',
  bad_size: 'over 4000 pixels',
  thumb_too_big: 'over 300 KB, the owner should upload it again',
  too_many: 'the gallery already has 12 photos',
  owner_gone: 'the owner account is gone',
  write_failed: 'could not be saved',
  blocked: 'removed before',
};

// Cover and gallery photos are shown at once and checked here afterwards (slice S6): open reports
// first, then every shown photo not checked yet, oldest first. "Remove" keeps the row and deletes
// the files.
export default async function AdminPhotosPage({ searchParams }: PageProps<'/[lang]/admin/photos'>) {
  const locale = await getLocale();
  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 lg:grid-cols-[1fr_260px]">
      <div>
        <h1 className="text-3xl font-bold">Photos</h1>
        <p className="mt-2 text-muted">Cover photos and galleries show at once. Please look at reports first, then the photos not checked yet, oldest first.</p>
        <Suspense fallback={<div className="mt-6 h-64 animate-pulse rounded-[5px] bg-surface" />}>
          <Queue locale={locale} searchParams={searchParams} />
        </Suspense>
      </div>
      <aside className="hidden lg:block">
        <AdminMenu locale={locale} current={`/${locale}/admin/photos`} />
      </aside>
    </div>
  );
}

async function Queue({ locale, searchParams }: { locale: Locale; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireAdmin(locale);
  if (user.role !== 'admin') redirect(`/${locale}`);
  const status = await searchParams;
  const supabase = await createClient();
  const [reports, photos, copy, oldLines, waitingLines, mainLines] = await Promise.all([
    supabase.rpc('admin_reports', { p_status: 'open', p_limit: 100 }),
    supabase.rpc('admin_media_list', { p_state: 'live', p_limit: 100 }),
    supabase.rpc('admin_provider_photo_copy_status').maybeSingle<{ waiting: number; copied: number; skipped: number; hidden: number }>(),
    supabase.rpc('admin_provider_photo_lines', { p_state: 'skipped', p_limit: 100 }),
    supabase.rpc('admin_provider_photo_lines', { p_state: 'waiting', p_limit: 100 }),
    supabase.rpc('admin_provider_photo_lines', { p_state: 'main', p_limit: 100 }),
  ]);
  const skipped = (oldLines.data ?? []) as unknown as OldLine[];
  // Old business photos shown now that nobody has checked (security N4, QA N5).
  const shownOld = [...((waitingLines.data ?? []) as unknown as OldLine[]), ...((mainLines.data ?? []) as unknown as OldLine[])];
  const reportRows = (reports.data ?? []) as unknown as Report[];
  const shownPhotos = ((photos.data ?? []) as unknown as Photo[]).filter((p) => p.subject_kind !== 'listing');
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!;

  // Names and links for the guides and businesses shown.
  const ids = (kind: string) => [...new Set([
    ...shownPhotos.filter((p) => p.subject_kind === kind).map((p) => p.subject_id),
    ...reportRows.filter((r) => r.photo_subject_kind === kind).map((r) => r.photo_subject_id!),
  ])];
  const [guides, providers] = await Promise.all([
    ids('guide').length ? supabase.from('guides').select('id, slug, display_name').in('id', ids('guide')).returns<{ id: string; slug: string; display_name: string }[]>() : { data: [] },
    ids('provider').length ? supabase.from('providers').select('id, business_name').in('id', ids('provider')).returns<{ id: string; business_name: string }[]>() : { data: [] },
  ]);
  const subject = (kind: string | null, sid: string | null) => {
    if (kind === 'guide') {
      const g = guides.data?.find((x) => x.id === sid);
      return g ? { name: g.display_name, href: `/${locale}/guides/${g.slug}` } : { name: 'Guide', href: null };
    }
    const p = providers.data?.find((x) => x.id === sid);
    return p ? { name: p.business_name, href: `/${locale}/businesses/${p.id}` } : { name: 'Business', href: null };
  };

  return (
    <>
      {status.error && (
        <p className="mt-4 rounded-[5px] bg-red-50 p-3 text-sm text-red-800">
          {status.error === 'report_after_remove'
            ? 'The photo was removed, but the report could not be closed. Please close it below.'
            : `That did not work (${String(status.error)}). Please try again.`}
        </p>
      )}
      {status.done && <p className="mt-4 rounded-[5px] bg-mint p-3 text-sm font-semibold text-forest">Done.</p>}

      <section className="mt-8">
        <h2 className="text-xl font-bold">Open reports ({reportRows.length})</h2>
        {reports.error && <p className="mt-2 text-sm text-red-800">Reports could not be read. Is the content reports migration applied?</p>}
        {reportRows.length === 0 && !reports.error && <p className="mt-2 text-muted">No open reports.</p>}
        <ul className="mt-4 space-y-3">
          {reportRows.map((r) => {
            const s = subject(r.photo_subject_kind, r.photo_subject_id);
            return (
              <li key={r.id} className="card flex flex-wrap gap-4 p-4">
                {r.photo_thumb_path && (r.photo_state === 'live' || r.photo_state === 'checked') && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={mediaPublicUrl(base, r.photo_thumb_path)} alt="Reported photo" className="h-28 w-40 rounded-[5px] object-cover" />
                )}
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-semibold">{REASONS[r.reason] ?? r.reason}</p>
                  {r.note && <p className="mt-1 whitespace-pre-line">{r.note}</p>}
                  <p className="mt-1 text-muted">
                    {r.subject_kind === 'photo' ? <>Photo of {s.href ? <Link href={s.href} className="underline">{s.name}</Link> : s.name}</> : r.subject_kind}
                    {' · '}{new Date(r.created_at).toLocaleString('en-GB')}{r.open_reports_on_subject > 1 && ` · ${r.open_reports_on_subject} open reports on it`}
                    {r.photo_state === 'removed' && ' · photo already removed'}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {r.subject_kind === 'photo' && (r.photo_state === 'live' || r.photo_state === 'checked') && (
                      <form action={decidePhoto}>
                        <input type="hidden" name="locale" value={locale} />
                        <input type="hidden" name="media_id" value={r.subject_id} />
                        <input type="hidden" name="report_id" value={r.id} />
                        <input type="hidden" name="decision" value="removed" />
                        <ConfirmSubmitButton className="btn px-3 py-1.5 text-sm" confirmText="Remove this photo for good? Its files are deleted and it cannot be brought back.">Remove photo</ConfirmSubmitButton>
                      </form>
                    )}
                    <form action={resolveReport}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="report_id" value={r.id} />
                      <input type="hidden" name="status" value={r.photo_state === 'removed' ? 'actioned' : 'dismissed'} />
                      <SubmitButton className="btn-outline px-3 py-1.5 text-sm">{r.photo_state === 'removed' ? 'Close report' : 'Nothing wrong, close'}</SubmitButton>
                    </form>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-bold">Not checked yet ({shownPhotos.length}{shownPhotos.length >= 100 ? ', first 100' : ''})</h2>
        {photos.error && <p className="mt-2 text-sm text-red-800">Photos could not be read.</p>}
        {shownPhotos.length === 0 && !photos.error && <p className="mt-2 text-muted">Every shown photo is checked.</p>}
        <ul className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {shownPhotos.map((p) => {
            const s = subject(p.subject_kind, p.subject_id);
            return (
              <li key={p.id} className="overflow-hidden rounded-[5px] border border-line bg-white">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={mediaPublicUrl(base, p.thumb_path)} alt={p.field === 'avatar' ? 'Profile photo' : p.field === 'cover' ? 'Cover photo' : 'Gallery photo'} className="h-44 w-full object-cover" loading="lazy" />
                <div className="p-3 text-sm">
                  <p className="font-semibold">{s.href ? <Link href={s.href} className="underline">{s.name}</Link> : s.name}</p>
                  <p className="text-muted">
                    {p.field === 'cover' ? 'Cover photo' : p.field === 'avatar' ? 'Profile photo' : 'Gallery'} · {new Date(p.created_at).toLocaleString('en-GB')}
                    {p.consent_version?.startsWith('import-') && ' · copied from the old business photos'}
                  </p>
                  <div className="mt-2 flex gap-2">
                    <form action={decidePhoto}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="media_id" value={p.id} />
                      <input type="hidden" name="decision" value="checked" />
                      <SubmitButton className="btn px-3 py-1.5 text-sm">Looks fine</SubmitButton>
                    </form>
                    <form action={decidePhoto}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="media_id" value={p.id} />
                      <input type="hidden" name="decision" value="removed" />
                      <ConfirmSubmitButton className="btn-outline px-3 py-1.5 text-sm" confirmText="Remove this photo for good? Its files are deleted and it cannot be brought back.">Remove</ConfirmSubmitButton>
                    </form>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
        {shownOld.length > 0 && (
          <>
            <h3 className="mt-8 font-semibold">Old business photos shown now ({shownOld.length})</h3>
            <p className="mt-1 text-sm text-muted">From the old business form. Hide any that break the rules; the rest are copied into the gallery below.</p>
            <OldPhotoList lines={shownOld} locale={locale} base={base} />
          </>
        )}
      </section>

      <section className="mt-10 rounded-[5px] border border-line p-4">
        <h2 className="text-lg font-bold">Old business photos</h2>
        {copy.error || !copy.data ? (
          <p className="mt-1 text-sm text-muted">The copy is not set up on this project (migration 20261203000100 waits for Walter&apos;s approval).</p>
        ) : (
          <>
            <p className="mt-1 text-sm text-muted">
              Waiting {copy.data.waiting} · copied {copy.data.copied} · skipped {copy.data.skipped} · hidden {copy.data.hidden}. Each run copies up
              to 10 photos from the old business photo list into the gallery. Skipped photos stay on the business page as old photos until
              you try again or hide them.
            </p>
            <form action={copyOldBusinessPhotos} className="mt-3">
              <input type="hidden" name="locale" value={locale} />
              <SubmitButton className="btn px-3 py-1.5 text-sm">Copy the next 10</SubmitButton>
            </form>
            {skipped.length > 0 && <OldPhotoList lines={skipped} locale={locale} base={base} />}
          </>
        )}
      </section>
    </>
  );
}

// Old business photo lines with Try again (skipped, when it can help) and Hide. The picture is built
// from the object name at this project's address, never from the stored link (security N2).
function OldPhotoList({ lines, locale, base }: { lines: OldLine[]; locale: Locale; base: string }) {
  return (
    <ul className="mt-4 grid gap-3 sm:grid-cols-2">
      {lines.map((line) => (
        <li key={line.id} className="rounded-[5px] border border-line p-3 text-sm">
          {line.object_name && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatarsPublicUrl(base, line.object_name)} alt={line.state === 'main' ? 'Main photo' : 'Old business photo'} className="mb-2 h-32 w-full rounded-[5px] object-cover" loading="lazy" />
          )}
          <p className="font-semibold"><Link href={`/${locale}/businesses/${line.provider_id}`} className="underline">{line.business_name}</Link></p>
          <p className="text-muted">
            {line.state === 'main' ? 'Main photo' : line.state === 'waiting' ? 'Waiting to be copied' : `Skipped: ${SKIP_REASONS[line.reason ?? ''] ?? line.reason}`}
            {line.tries > 0 && ` · ${line.tries} tries`}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {line.state === 'skipped' && line.object_name && !['blocked', 'not_our_storage', 'owner_gone', 'file_type'].includes(line.reason ?? '') && (
              <form action={retryOldPhoto}>
                <input type="hidden" name="locale" value={locale} />
                <input type="hidden" name="line_id" value={line.id} />
                <SubmitButton className="btn-outline px-3 py-1.5 text-sm">Try again</SubmitButton>
              </form>
            )}
            <form action={hideOldPhoto}>
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="line_id" value={line.id} />
              <ConfirmSubmitButton className="btn-outline px-3 py-1.5 text-sm" confirmText="Hide this photo for good? It leaves the business page and its file is deleted.">Hide</ConfirmSubmitButton>
            </form>
          </div>
        </li>
      ))}
    </ul>
  );
}
