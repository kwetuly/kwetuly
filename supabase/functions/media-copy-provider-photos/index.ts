// Copies the old business photos (providers.photos, objects in the `avatars` bucket) into `media`
// (slice S6, migration 20261203000100_copy_provider_photos.sql). Run only after Walter approved that
// migration on the project. Started by an admin from /admin/photos with the admin's own token.
//
//   POST { "limit": 1..20 }   copies up to `limit` waiting photos; answers the counts left.
//
// 1. Checks the caller: public.admin_provider_photo_copy_status() with the caller's own token only
//    answers for an admin with a two-step session.
// 2. public.svc_provider_photo_copy_list() leases waiting lines (5 minutes, skip locked). Each line
//    names an object in `avatars` inside the business owner's own folder, checked by the database;
//    no link is fetched, so nothing else can be reached. Blocked (removed) objects are never listed.
// 3. At most 2 MB; the same byte check as media-finish (still JPEG or WebP, metadata removed, real
//    width and height). There is no image library here to make a smaller thumbnail, so the photo is
//    its own thumbnail and must be within 300 KB (private.media_thumb_max_bytes); bigger photos are
//    skipped ('thumb_too_big') and stay old photos until the owner uploads them again.
// 4. Writes the photo to `media` (photo and thumbnail, cache 'max-age=3600'), then
//    public.svc_provider_photo_copy_done() checks the stored files, adds the media row and takes the
//    link out of providers.photos. Files of a line that was not copied are deleted again (the hourly
//    media sweep deletes any that are left, 'no_row').
// Download and write failures are tried again up to 3 times (svc_provider_photo_copy_fail).
// Logs only codes and counts, never names, ids or links.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { cleanImageBytes } from '../_shared/image-bytes.ts';

const env = (key: string) => Deno.env.get(key) ?? '';
const MAX_BYTES = 2097152;
const THUMB_MAX = 307200;
const NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/business(-extra)?-[0-9]{10,16}\.(jpg|png|webp)$/;
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type Status = { waiting: number; copied: number; skipped: number; hidden: number };
type Waiting = { copy_id: string; provider_id: string; owner_id: string; object_name: string };

Deno.serve(async (req) => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);

  const base = env('SUPABASE_URL');
  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) return json({ error: 'forbidden' }, 401);
  // The caller's own session decides (private.is_admin checks the two-step session).
  const asCaller = createClient(base, env('SUPABASE_ANON_KEY'), {
    auth: { persistSession: false },
    global: { headers: { Authorization: authHeader } },
  });
  const { error: adminError } = await asCaller.rpc('admin_provider_photo_copy_status').single<Status>();
  if (adminError) return json({ error: 'forbidden' }, 403);

  const body = (await req.json().catch(() => ({}))) as { limit?: unknown };
  const limit = typeof body.limit === 'number' && Number.isInteger(body.limit) ? Math.min(Math.max(body.limit, 1), 20) : 10;

  const db = createClient(base, env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  const { data: list, error: listError } = await db.rpc('svc_provider_photo_copy_list', { p_limit: limit });
  if (listError) {
    console.error('media-copy-provider-photos: list failed');
    return json({ error: 'generic' }, 500);
  }

  const results: Record<string, number> = {};
  const count = (code: string) => (results[code] = (results[code] ?? 0) + 1);
  const fail = async (row: Waiting, reason: string) => {
    const { data } = await db.rpc('svc_provider_photo_copy_fail', { p_copy_id: row.copy_id, p_reason: reason });
    count(`${reason}:${data ?? 'error'}`);
  };
  const media = db.storage.from('media');

  for (const row of (list ?? []) as Waiting[]) {
    // The database checked the name; this is a second safeguard.
    if (!NAME.test(row.object_name) || row.object_name.split('/')[0] !== row.owner_id) {
      await fail(row, 'file_type');
      continue;
    }
    const download = await db.storage.from('avatars').download(row.object_name);
    if (download.error || !download.data) {
      await fail(row, 'download_failed');
      continue;
    }
    if (download.data.size > MAX_BYTES) {
      await fail(row, 'too_big');
      continue;
    }
    const clean = cleanImageBytes(new Uint8Array(await download.data.arrayBuffer()));
    if (!clean.ok) {
      await fail(row, 'file_type');
      continue;
    }
    if (clean.width > 4000 || clean.height > 4000) {
      await fail(row, 'bad_size');
      continue;
    }
    if (clean.bytes.length > MAX_BYTES) {
      await fail(row, 'too_big');
      continue;
    }
    if (clean.bytes.length > THUMB_MAX) {
      await fail(row, 'thumb_too_big');
      continue;
    }
    const ext = clean.mime === 'image/webp' ? 'webp' : 'jpg';
    const id = crypto.randomUUID();
    const path = `${row.owner_id}/${id}.${ext}`;
    const thumb = `${row.owner_id}/${id}-thumb.${ext}`;
    const options = { contentType: clean.mime, cacheControl: '3600', upsert: false };
    const [a, b] = await Promise.all([media.upload(path, clean.bytes, options), media.upload(thumb, clean.bytes, options)]);
    if (a.error || b.error) {
      await media.remove([path, thumb]).catch(() => undefined);
      await fail(row, 'write_failed');
      continue;
    }
    const { data: done, error: doneError } = await db.rpc('svc_provider_photo_copy_done', {
      p_copy_id: row.copy_id,
      p_media_id: id,
      p_ext: ext,
      p_width: clean.width,
      p_height: clean.height,
    });
    if (doneError || done !== 'copied') {
      // Not shown: take the files out of the public bucket again.
      await media.remove([path, thumb]).catch(() => undefined);
      if (doneError) await fail(row, 'write_failed').catch(() => undefined);
      else count(String(done));
      continue;
    }
    count('copied');
  }

  const { data: left } = await asCaller.rpc('admin_provider_photo_copy_status').single<Status>();
  console.log('media-copy-provider-photos: done', JSON.stringify(results));
  return json({ ok: true, results, status: left ?? null });
});
