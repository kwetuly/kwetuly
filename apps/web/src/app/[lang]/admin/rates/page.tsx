import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { BOT_RATES_URL, RATE_CURRENCIES, RATES_ADMIN_TEXT as T, fillText, isNotAppliedError, parseRateRows, tanzaniaToday, type CurrentRate } from '@kwetuly/shared';
import { getLocale } from '@/i18n/dictionaries';
import type { Locale } from '@/i18n/config';
import { requireAdmin } from '@/lib/auth';
import { featureOn } from '@/lib/features';
import { createClient } from '@/lib/supabase/server';
import { AdminMenu } from '../admin-menu';
import { endRateOverride, fetchRatesNow, reviewSuspectRate } from './actions';
import { OverrideForm } from './override-form';

export const metadata: Metadata = { title: 'Exchange rates', robots: { index: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// Exchange rates for the grey "about" estimate (slice S49, design 12.3; functions from migration
// 20261203030000_exchange_rates.sql). Shows only what the database holds: no rate or figure is typed in
// here. Display only: nobody is charged or paid in these rates. Admin texts are English only.

type RateRow = {
  id: string;
  currency: string;
  tzs_per_unit: number | string;
  buying: number | string | null;
  selling: number | string | null;
  source: 'bot' | 'admin';
  source_name: string;
  source_url: string | null;
  rate_date: string;
  valid_until: string | null;
  status: 'active' | 'suspect' | 'ended';
  created_at: string;
};
type FetchRow = {
  run_at: string;
  trigger: string;
  ok: boolean;
  rows_saved: number | null;
  rows_suspect: number | null;
  rows_skipped: number | null;
  rows_dropped: number | null;
  rows_refused: number | null;
  error_code: string | null;
};
type ActionRow = { at: string; action: string; rate_id: string; currency: string };

const rate = (v: number | string | null | undefined) => (v === null || v === undefined || v === '' ? '' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 6 }));
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Dar_es_Salaam', dateStyle: 'medium', timeStyle: 'short' });
const ownText = (table: Record<string, string>, key: string | string[] | undefined) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : '');

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default async function RatesPage({ searchParams }: { searchParams: SearchParams }) {
  const locale = await getLocale();
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:py-10">
      <div className="grid gap-10 lg:grid-cols-[240px_1fr]">
        <div className="min-w-0">
          <Link href={`/${locale}/admin`} className="text-sm font-semibold text-forest underline">{T.admin}</Link>
          <h1 className="mt-2 text-2xl font-bold sm:text-3xl">{T.title}</h1>
          <Suspense fallback={<div aria-busy="true" className="mt-6 h-96 animate-pulse rounded-[5px] bg-line" />}>
            <Content locale={locale} searchParams={searchParams} />
          </Suspense>
        </div>
        <div className="lg:order-first lg:border-r lg:border-line lg:pr-6">
          <AdminMenu locale={locale} current={`/${locale}/admin/rates`} />
        </div>
      </div>
    </div>
  );
}

async function Content({ locale, searchParams }: { locale: Locale; searchParams: SearchParams }) {
  await requireAdmin(locale);
  const params = await searchParams;
  // Own keys only, so "?ok=constructor" cannot reach Object.prototype.
  const ok = ownText(T.okText, params.ok);
  const error = ownText(T.errorText, params.e);

  const supabase = await createClient();
  const [rows, current, log, actions, switchOn] = await Promise.all([
    supabase.rpc('admin_exchange_rates', { p_currency: null, p_limit: 1000 }),
    supabase.rpc('current_rates'),
    supabase.rpc('admin_exchange_fetch_log', { p_limit: 20 }),
    supabase.rpc('admin_exchange_rate_actions', { p_limit: 50 }),
    featureOn('local_prices'),
  ]);

  if (rows.error || log.error) {
    const notApplied = isNotAppliedError(rows.error) || isNotAppliedError(log.error);
    return (
      <section role="alert" className="card mt-4 space-y-3">
        <p>{notApplied ? T.notApplied : T.loadError}</p>
        <Link href={`/${locale}/admin/rates`} className="btn-outline">{T.tryAgain}</Link>
      </section>
    );
  }

  const today = tanzaniaToday();
  const all = (rows.data ?? []) as RateRow[];
  const inUse = new Map<string, CurrentRate>(parseRateRows(current.data).map((r) => [r.currency, r]));
  const fetches = (log.data ?? []) as FetchRow[];
  const actionRows = (actions.data ?? []) as ActionRow[];
  const suspects = all.filter((r) => r.source === 'bot' && r.status === 'suspect');
  // Rows come newest first (rate_date, then created_at).
  const latestBot = (c: string) => all.find((r) => r.currency === c && r.source === 'bot');
  const activeOverride = (c: string) => all.find((r) => r.currency === c && r.source === 'admin' && r.status === 'active');
  const previousBot = (s: RateRow) => all.find((r) => r.currency === s.currency && r.source === 'bot' && r.status === 'active' && r.rate_date < s.rate_date);

  return (
    <div className="mt-4 space-y-10">
      {ok && <p role="status" className="rounded-[5px] bg-mint p-3 font-semibold text-forest">{ok}</p>}
      {error && <p role="alert" className="rounded-[5px] bg-red-50 p-3 font-semibold text-red-800">{error}</p>}
      <p className="text-sm text-muted">{T.intro}</p>
      {!switchOn && (
        <p className="rounded-[5px] bg-sand p-3 text-sm">
          {T.switchOff}{' '}
          <Link href={`/${locale}/admin/features`} className="font-semibold text-forest underline">{T.switchLink}</Link>
        </p>
      )}

      <section id="current" aria-labelledby="current-title" className="scroll-mt-24 space-y-3">
        <h2 id="current-title" className="text-xl font-bold">{T.currentTitle}</h2>
        <div className="overflow-x-auto rounded-[5px] border border-line bg-white">
          <table className="w-full min-w-[960px] text-left text-sm">
            <caption className="sr-only">{T.currentCaption}</caption>
            <thead className="bg-surface">
              <tr>
                {[T.colCurrency, T.colInUse, T.colBotMean, T.colBuying, T.colSelling, T.colBotDate, T.colStatus, T.colOverride].map((h) => (
                  <th key={h} scope="col" className="p-3 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {RATE_CURRENCIES.map((c) => {
                const used = inUse.get(c);
                const bot = latestBot(c);
                const override = activeOverride(c);
                return (
                  <tr key={c} className="border-t border-line align-top">
                    <th scope="row" className="p-3 font-semibold">{c}</th>
                    <td className="p-3">
                      {used ? (
                        <>
                          <strong>{rate(used.tzs_per_unit)}</strong>
                          <span className="block text-muted">
                            {used.source === 'admin'
                              ? fillText(T.inUseOverride, { date: used.rate_date, source: used.source_name ?? '' })
                              : fillText(T.inUseBot, { date: used.rate_date })}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted">{T.noRate}</span>
                      )}
                    </td>
                    {bot ? (
                      <>
                        <td className="p-3">{rate(bot.tzs_per_unit)}</td>
                        <td className="p-3">{rate(bot.buying)}</td>
                        <td className="p-3">{rate(bot.selling)}</td>
                        <td className="p-3">{bot.rate_date}</td>
                        <td className="p-3">{T.status[bot.status] ?? bot.status}</td>
                      </>
                    ) : (
                      <td colSpan={5} className="p-3 text-muted">{c === 'PLN' ? T.overrideOnly : T.noBotRow}</td>
                    )}
                    <td className="p-3">
                      {override ? (
                        <div className="space-y-2">
                          <span className="block">
                            {fillText(T.overrideUntil, { rate: rate(override.tzs_per_unit), source: override.source_name, until: override.valid_until ?? '' })}
                          </span>
                          <form action={endRateOverride} className="space-y-2">
                            <input type="hidden" name="locale" value={locale} />
                            <input type="hidden" name="rate_id" value={override.id} />
                            <label className="flex items-start gap-2">
                              <input type="checkbox" name="confirm" value="yes" required className="mt-1" />
                              <span>{T.endConfirm}</span>
                            </label>
                            <button type="submit" className="btn-outline">{T.endOverride}</button>
                          </form>
                        </div>
                      ) : (
                        <span className="text-muted">{T.noOverride}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section id="suspect" aria-labelledby="suspect-title" className="scroll-mt-24 space-y-3">
        <h2 id="suspect-title" className="text-xl font-bold">{T.suspectTitle}</h2>
        <p className="text-sm text-muted">
          {T.suspectIntro}{' '}
          <a href={BOT_RATES_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-forest underline">{T.openBot}</a>
        </p>
        {suspects.length === 0 ? (
          <p className="card text-muted">{T.suspectNone}</p>
        ) : (
          <ul className="space-y-3">
            {suspects.map((s) => {
              const prev = previousBot(s);
              return (
                <li key={s.id} className="card space-y-3">
                  <p className="font-semibold">
                    {fillText(T.suspectRow, { currency: s.currency, mean: rate(s.tzs_per_unit), date: s.rate_date, buying: rate(s.buying), selling: rate(s.selling) })}
                  </p>
                  <p className="text-sm text-muted">{prev ? fillText(T.previousRate, { rate: rate(prev.tzs_per_unit), date: prev.rate_date }) : T.noPrevious}</p>
                  <div className="flex flex-wrap gap-3">
                    <form action={reviewSuspectRate}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="rate_id" value={s.id} />
                      <input type="hidden" name="use" value="yes" />
                      <button type="submit" className="btn-outline">{T.useAnyway}</button>
                    </form>
                    <form action={reviewSuspectRate}>
                      <input type="hidden" name="locale" value={locale} />
                      <input type="hidden" name="rate_id" value={s.id} />
                      <input type="hidden" name="use" value="no" />
                      <button type="submit" className="btn-outline">{T.ignore}</button>
                    </form>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section id="override" aria-labelledby="override-title" className="scroll-mt-24 space-y-3">
        <h2 id="override-title" className="text-xl font-bold">{T.overrideTitle}</h2>
        <p className="text-sm text-muted">{T.overrideIntro}</p>
        <div className="card">
          <OverrideForm
            locale={locale}
            currencies={RATE_CURRENCIES}
            today={today}
            minRateDate={addDays(today, -30)}
            maxValidUntil={addDays(today, 30)}
          />
        </div>
      </section>

      <section id="fetch" aria-labelledby="fetch-title" className="scroll-mt-24 space-y-3">
        <h2 id="fetch-title" className="text-xl font-bold">{T.fetchTitle}</h2>
        <p className="text-sm text-muted">{T.fetchIntro}</p>
        <p>
          {fetches[0]
            ? fillText(T.lastFetch, {
                when: when(fetches[0].run_at),
                result: fetches[0].ok ? T.fetchOk : fillText(T.fetchFailed, { code: fetches[0].error_code ?? '' }),
              })
            : T.noFetch}
        </p>
        <form action={fetchRatesNow}>
          <input type="hidden" name="locale" value={locale} />
          <button type="submit" className="btn-outline">{T.fetchNow}</button>
        </form>
        <details className="card">
          <summary className="cursor-pointer font-semibold">{T.logTitle}</summary>
          <p className="mt-2 text-sm text-muted">{T.logCaption}</p>
          {fetches.length === 0 ? (
            <p className="mt-3 text-sm text-muted">{T.noFetch}</p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[720px] text-left text-sm">
                <caption className="sr-only">{T.logTitle}</caption>
                <thead>
                  <tr>
                    {[T.colRunAt, T.colTrigger, T.colResult, T.colSaved, T.colSuspect, T.colSkipped, T.colDropped, T.colRefused, T.colError].map((h) => (
                      <th key={h} scope="col" className="p-2 font-semibold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {fetches.map((f) => (
                    <tr key={`${f.run_at}-${f.trigger}`} className="border-t border-line">
                      <td className="p-2">{when(f.run_at)}</td>
                      <td className="p-2">{T.triggers[f.trigger] ?? f.trigger}</td>
                      <td className="p-2">{f.ok ? T.ok : T.failed}</td>
                      <td className="p-2">{f.rows_saved ?? ''}</td>
                      <td className="p-2">{f.rows_suspect ?? ''}</td>
                      <td className="p-2">{f.rows_skipped ?? ''}</td>
                      <td className="p-2">{f.rows_dropped ?? ''}</td>
                      <td className="p-2">{f.rows_refused ?? ''}</td>
                      <td className="p-2">{f.error_code ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </details>
      </section>

      <details className="card">
        <summary className="cursor-pointer font-semibold">{T.actionsTitle}</summary>
        {actions.error || actionRows.length === 0 ? (
          <p className="mt-3 text-sm text-muted">{actions.error ? T.loadError : T.actionsNone}</p>
        ) : (
          <ul className="mt-3 space-y-1 text-sm">
            {actionRows.map((a) => (
              <li key={`${a.at}-${a.rate_id}-${a.action}`}>
                {fillText(T.actionRow, { when: when(a.at), action: T.actions[a.action] ?? a.action, currency: a.currency })}
              </li>
            ))}
          </ul>
        )}
      </details>
    </div>
  );
}
