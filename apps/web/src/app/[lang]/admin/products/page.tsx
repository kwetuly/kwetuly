import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { fillText, marketAdminText as a, marketErrorText, marketText, type ReportReason } from '@kwetuly/shared';
import { getLocale } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { requireAdmin } from '@/lib/auth';
import { readErrorParam } from '@/lib/my-products';
import { createClient } from '@/lib/supabase/server';
import { SubmitButton } from '@/components/submit-button';
import { AdminMenu } from '../admin-menu';
import { resolveItemReport } from './actions';

export const metadata: Metadata = { title: 'Admin: products', robots: { index: false } };

type QueueRow = { listing_id: string; title: string; status: string; provider_id: string | null; guide_id: string | null; is_sample: boolean; pending_photos: number; waiting_since: string | null };
type ReportRow = { id: string; subject_kind: string; subject_id: string; reason: string; note: string | null; created_at: string };

// Marketplace review queue (slice S13): items waiting for review and approved items with new photos,
// oldest first (admin_listing_queue), then open reports on items. Admin texts are English.
export default async function AdminProductsPage({ searchParams }: PageProps<'/[lang]/admin/products'>) {
  const locale = await getLocale();
  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 lg:grid-cols-[1fr_260px]">
      <div>
        <h1 className="text-3xl font-bold">{a.title}</h1>
        <p className="mt-2 text-muted">{a.intro}</p>
        <Suspense fallback={<div aria-busy="true" className="mt-6 h-64 animate-pulse rounded-[5px] bg-surface" />}>
          <Queue locale={locale} searchParams={searchParams} />
        </Suspense>
      </div>
      <aside className="hidden lg:block">
        <AdminMenu locale={locale} current={`/${locale}/admin/products`} />
      </aside>
    </div>
  );
}

async function Queue({ locale, searchParams }: { locale: Locale; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin(locale);
  const status = await searchParams;
  const supabase = await createClient();
  const [queue, reports] = await Promise.all([
    supabase.rpc('admin_listing_queue', { p_limit: 100 }),
    supabase.rpc('admin_reports', { p_status: 'open', p_limit: 100 }),
  ]);
  const rows = (queue.data ?? []) as QueueRow[];
  const itemReports = ((reports.data ?? []) as ReportRow[]).filter((r) => r.subject_kind === 'listing');
  const reportIds = [...new Set(itemReports.map((r) => r.subject_id))];
  const titles = new Map<string, string>();
  if (reportIds.length) {
    const named = await supabase.from('listings').select('id, title').in('id', reportIds);
    for (const row of (named.data ?? []) as { id: string; title: string }[]) titles.set(row.id, row.title);
  }
  const reasons = marketText('en').reasons as Record<string, string>;
  const error = readErrorParam(status.error);
  const n = typeof status.n === 'string' ? status.n : '0';

  return (
    <>
      {error && <p role="alert" className="mt-4 rounded-[5px] bg-red-50 p-3 text-sm text-red-800">{marketErrorText(error, 'en', 'admin')}</p>}
      {status.done === 'approved' && <p role="status" className="mt-4 rounded-[5px] bg-mint p-3 text-sm font-semibold text-forest">{fillText(a.done.approved, { n })}</p>}
      {status.done === 'rejected' && <p role="status" className="mt-4 rounded-[5px] bg-mint p-3 text-sm font-semibold text-forest">{a.done.rejected}</p>}
      {status.done === 'takendown' && <p role="status" className="mt-4 rounded-[5px] bg-mint p-3 text-sm font-semibold text-forest">{a.done.takendown}</p>}
      {status.done === 'report' && <p role="status" className="mt-4 rounded-[5px] bg-mint p-3 text-sm font-semibold text-forest">{a.reportClosed}</p>}

      <section className="mt-6">
        {queue.error ? (
          <p role="alert" className="card text-sm text-red-800">{a.loadError}</p>
        ) : rows.length === 0 ? (
          <p className="card">{a.empty}</p>
        ) : (
          <ul className="divide-y divide-line rounded-[5px] border border-line bg-white">
            {rows.map((row) => (
              <li key={row.listing_id} className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{row.title}</p>
                  <p className="mt-1 flex flex-wrap gap-2 text-xs text-muted">
                    <span className="rounded-[5px] bg-sand px-2 py-0.5 text-charcoal">{row.status}</span>
                    {row.pending_photos > 0 && <span>{fillText(a.pendingPhotos, { n: row.pending_photos })}</span>}
                    {row.waiting_since && <span>{fillText(a.waitingSince, { date: row.waiting_since.slice(0, 10) })}</span>}
                    {row.is_sample && <span className="font-semibold">{a.sample}</span>}
                  </p>
                </div>
                <Link href={`/${locale}/admin/products/${row.listing_id}`} className="btn-outline px-4 py-2 text-sm" aria-label={`${a.open}: ${row.title}`}>{a.open}</Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-10">
        <h2 className="text-xl font-bold">{a.reportsTitle}</h2>
        <p className="mt-1 text-sm text-muted">{a.reportsCap}</p>
        {reports.error ? (
          <p role="alert" className="mt-2 text-sm text-red-800">{a.reportsError}</p>
        ) : itemReports.length === 0 ? (
          <p className="mt-2 text-muted">{a.reportsEmpty}</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {itemReports.map((r) => (
              <li key={r.id} className="card space-y-2 text-sm">
                <p><span className="font-semibold">{a.item}:</span> {titles.get(r.subject_id) ?? r.subject_id}</p>
                <p><span className="font-semibold">{a.reasonLabel}:</span> {reasons[r.reason as ReportReason] ?? r.reason} · {r.created_at.slice(0, 10)}</p>
                {r.note && <p className="whitespace-pre-line">{r.note}</p>}
                <div className="flex flex-wrap gap-3">
                  <Link href={`/${locale}/admin/products/${r.subject_id}?report=${r.id}`} className="font-semibold text-forest underline">{a.open}</Link>
                  <form action={resolveItemReport}>
                    <input type="hidden" name="locale" value={locale} />
                    <input type="hidden" name="report_id" value={r.id} />
                    <input type="hidden" name="status" value="dismissed" />
                    <SubmitButton className="font-semibold underline">{a.dismiss}</SubmitButton>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
