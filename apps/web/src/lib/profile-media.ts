import 'server-only';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { cacheLife, cacheTag } from 'next/cache';
import { MEDIA_COLUMNS, mediaPublicUrl, shownOldPhotos, type MediaItem } from '@kwetuly/shared';

// Cover and gallery photos on public guide and business pages (slice S6). Public data, no session:
// row level security returns only shown photos ('live' or 'checked') of approved guides and
// businesses, never removed ones. Cached for everyone under the 'media' tag. The admin photo actions
// and an owner's "Remove" clear the tag (updateTag), so the page stops listing a removed photo at
// once; the file itself is deleted, and copies kept by browsers and the CDN expire within the hour
// (cache 'max-age=3600', next/image minimumCacheTTL 3600).
//
// Old business photos (providers.photos) are shown after the media photos. The database keeps that
// list clean: a copied photo leaves it, a removed or hidden one leaves it and is blocked, and owners
// can only add their own uploads (20261203000100_copy_provider_photos.sql). Their links are rebuilt
// from the `avatars` object name at this project's address, never taken as stored (security N2).

export const MEDIA_CACHE_TAG = 'media';

export type ShownPhoto = {
  /** The media row id, used for "Report"; null for an old business photo not copied yet. */
  id: string | null;
  url: string;
  thumbUrl: string;
  width: number | null;
  height: number | null;
  placeholder: string | null;
};

export type ProfileMedia = { cover: ShownPhoto | null; gallery: ShownPhoto[] };

function publicClient() {
  return createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false },
  });
}

const shown = (m: MediaItem): ShownPhoto => {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  return {
    id: m.id,
    url: mediaPublicUrl(base, m.path),
    thumbUrl: mediaPublicUrl(base, m.thumb_path ?? m.path),
    width: m.width,
    height: m.height,
    placeholder: m.placeholder,
  };
};

export const oldPhoto = (url: string): ShownPhoto => ({ id: null, url, thumbUrl: url, width: null, height: null, placeholder: null });

async function loadMedia(kind: 'guide' | 'provider', id: string): Promise<ProfileMedia> {
  'use cache';
  cacheTag(MEDIA_CACHE_TAG, `media:${kind}:${id}`);
  cacheLife('minutes');
  if (!/^[0-9a-f-]{36}$/.test(id)) return { cover: null, gallery: [] };
  const { data, error } = await publicClient()
    .from('media')
    .select(MEDIA_COLUMNS)
    .eq('subject_kind', kind)
    .eq('subject_id', id)
    .in('field', ['cover', 'gallery'])
    .in('state', ['live', 'checked'])
    .order('sort')
    .limit(20);
  // Throwing keeps a failed read out of the cache (fail closed); the caller shows no media photos.
  if (error) throw new Error('photos could not be read');
  const rows = (data ?? []) as MediaItem[];
  const cover = rows.find((m) => m.field === 'cover');
  const gallery = rows.filter((m) => m.field === 'gallery').map(shown);
  return { cover: cover ? shown(cover) : null, gallery };
}

async function safeLoad(kind: 'guide' | 'provider', id: string): Promise<ProfileMedia> {
  try {
    return await loadMedia(kind, id);
  } catch {
    return { cover: null, gallery: [] };
  }
}

export const getGuideMedia = (guideId: string) => safeLoad('guide', guideId);

/** Old photo links a page may show (see shownOldPhotos in packages/shared/src/reports.ts). */
export const oldPhotoLinks = (urls: (string | null | undefined)[], isSample: boolean) => shownOldPhotos(urls, process.env.NEXT_PUBLIC_SUPABASE_URL!, isSample);

/** A business: its media photos first, then its old photos (at most 12 in all). */
export async function getBusinessMedia(providerId: string, oldPhotos: string[], isSample: boolean): Promise<ProfileMedia> {
  const media = await safeLoad('provider', providerId);
  return { cover: media.cover, gallery: [...media.gallery, ...oldPhotoLinks(oldPhotos, isSample).map(oldPhoto)].slice(0, 12) };
}
