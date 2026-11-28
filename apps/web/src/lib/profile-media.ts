import 'server-only';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { cacheLife, cacheTag } from 'next/cache';
import { MEDIA_COLUMNS, mediaPublicUrl, type MediaItem } from '@kwetuly/shared';

// Cover and gallery photos on public guide and business pages (slice S6). Public data, no session:
// row level security returns only shown photos ('live' or 'checked') of approved guides and
// businesses, never removed ones. Cached for everyone under the 'media' tag; the admin photo
// actions refresh it, so a removed photo leaves the page at once.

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

const old = (url: string): ShownPhoto => ({ id: null, url, thumbUrl: url, width: null, height: null, placeholder: null });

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
  // Throwing keeps a failed read out of the cache; the caller shows the page without photos.
  if (error) throw new Error('photos could not be read');
  const rows = (data ?? []) as MediaItem[];
  const cover = rows.find((m) => m.field === 'cover');
  const gallery = rows.filter((m) => m.field === 'gallery').map(shown);
  return { cover: cover ? shown(cover) : null, gallery };
}

/** Old business photos (providers.photos) not copied into `media` yet. Before the copy migration
 *  runs the function does not exist, and every old photo is shown. */
async function loadOldPhotos(providerId: string, fallback: string[]): Promise<string[]> {
  'use cache';
  cacheTag(MEDIA_CACHE_TAG, `media:provider:${providerId}`);
  cacheLife('minutes');
  const { data, error } = await publicClient().rpc('provider_photos_not_copied', { p_provider: providerId });
  if (error || !Array.isArray(data)) return fallback;
  return data as string[];
}

export async function getGuideMedia(guideId: string): Promise<ProfileMedia> {
  try {
    return await loadMedia('guide', guideId);
  } catch {
    return { cover: null, gallery: [] };
  }
}

/** A business: its media photos first, then old photos not copied yet (at most 12 in all). */
export async function getBusinessMedia(providerId: string, oldPhotos: string[]): Promise<ProfileMedia> {
  let media: ProfileMedia = { cover: null, gallery: [] };
  try {
    media = await loadMedia('provider', providerId);
  } catch {
    // shown without media photos
  }
  const rest = oldPhotos.length ? await loadOldPhotos(providerId, oldPhotos) : [];
  return { cover: media.cover, gallery: [...media.gallery, ...rest.map(old)].slice(0, 12) };
}
