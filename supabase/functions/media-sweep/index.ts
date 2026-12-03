// Deletes photo files from the `media`, `media-pending` and `media-staging` buckets (slice S4,
// migration 20261126000100_media_uploads.sql). Called every hour by pg_cron (private.media_sweep)
// with "Authorization: Bearer <MEDIA_SWEEP_SECRET>". verify_jwt is off for this function
// (supabase/config.toml): the secret, not a user token, is the check here. Same pattern as
// verification-sweep.
//
//   POST {}                  normal run
//   POST { "dry_run": true } counts only, deletes nothing. Use it for the first runs on a project.
//
// public.svc_media_sweep_list() lists files of removed photos ('removed'), staging copies of finished
// photos ('staged'), files no row names after 24 hours ('no_row') and files whose account is gone
// ('no_account'), and since S6 blocked originals in `avatars` ('blocked') and originals of copied photos
// 7 days after the copy ('copied_original', Walter 2026-11-28). Security review M3: 'removed', 'staged',
// 'blocked' and 'copied_original' are always deleted. The safety stop
// applies only to 'no_row' and 'no_account': if more than MAX_ORPHANS of them, or more than
// MAX_SHARE of all files (above MIN_BREAK), those are kept and every admin gets an email
// (public.svc_media_sweep_halted, at most once per 6 hours). Logs only counts, never file names.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';

const env = (key: string) => Deno.env.get(key) ?? '';
const BATCH = 100;
const MIN_SECRET_LENGTH = 32;
const MAX_ORPHANS = 100;
const MAX_SHARE = 0.2;
const MIN_BREAK = 50;
const BUCKETS = ['media', 'media-pending', 'media-staging'];
const ORPHAN = new Set(['no_row', 'no_account']);
// The only reasons for which anything in `avatars` is deleted.
const AVATAR_REASONS = new Set(['blocked', 'copied_original']);

function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  const secret = env('MEDIA_SWEEP_SECRET');
  if (secret.length < MIN_SECRET_LENGTH) return json({ error: 'not_configured' }, 503);
  const given = req.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '';
  if (!sameSecret(given, secret)) return json({ error: 'forbidden' }, 403);
  const body = (await req.json().catch(() => ({}))) as { dry_run?: unknown };
  const dryRun = body.dry_run === true;

  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });

  // S6: note and reporter of reports closed more than 12 months ago are cleared (Walter 2026-11-28 and
  // 2026-12-03). First, so a failing photo list never stops it (security review L4); not on a dry run.
  // Counts only.
  let report_notes_cleared = 0;
  if (!dryRun) {
    const { data: notesCleared, error: notesError } = await db.rpc('svc_content_reports_retention');
    if (notesError) console.error('media-sweep: report retention failed');
    else report_notes_cleared = Number(notesCleared ?? 0);
  }

  const [{ data, error }, { data: totalData, error: countError }] = await Promise.all([
    db.rpc('svc_media_sweep_list', { p_limit: 500 }),
    db.rpc('svc_media_bucket_count'),
  ]);
  if (error || countError) {
    console.error('media-sweep: list failed', JSON.stringify({ report_notes_cleared }));
    return json({ error: 'failed', report_notes_cleared }, 500);
  }
  const rows = (data ?? []) as { bucket_id: string; name: string; reason: string }[];
  const listed: Record<string, number> = {};
  for (const r of rows) listed[r.reason] = (listed[r.reason] ?? 0) + 1;
  const orphans = rows.filter((r) => ORPHAN.has(r.reason)).length;
  const total = Number(totalData ?? 0);
  const tripped = orphans > MAX_ORPHANS || (orphans > MIN_BREAK && orphans > total * MAX_SHARE);

  if (dryRun) {
    console.log('media-sweep: dry run', JSON.stringify({ listed, total }));
    return json({ dry_run: true, would_break: tripped, bucket_total: total, listed });
  }
  if (tripped) {
    await db.rpc('svc_media_sweep_halted');
    console.error('media-sweep: orphans kept by the safety stop', JSON.stringify({ listed, total }));
  }

  const todo = tripped ? rows.filter((r) => !ORPHAN.has(r.reason)) : rows;
  let removed = 0;
  let failed = 0;
  // S6 (N3): blocked originals of removed or hidden old business photos, and originals of copied
  // photos after 7 days, are deleted from `avatars`; nothing else in that bucket is ever touched here.
  for (const bucket of [...BUCKETS, 'avatars']) {
    const names = todo.filter((r) => r.bucket_id === bucket && (bucket !== 'avatars' || AVATAR_REASONS.has(r.reason))).map((r) => r.name);
    for (let i = 0; i < names.length; i += BATCH) {
      const batch = names.slice(i, i + BATCH);
      const { data: gone, error: rmError } = await db.storage.from(bucket).remove(batch);
      if (rmError) {
        failed += batch.length;
        continue;
      }
      removed += (gone ?? []).length;
      failed += batch.length - (gone ?? []).length;
    }
  }
  console.log('media-sweep', JSON.stringify({ listed, removed, failed, orphans_kept: tripped, report_notes_cleared }));
  return json({ dry_run: false, orphans_kept: tripped, listed, removed, failed, report_notes_cleared });
});
