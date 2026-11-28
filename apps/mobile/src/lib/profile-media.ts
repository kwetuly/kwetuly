import { useQuery } from '@tanstack/react-query';
import { MEDIA_COLUMNS, isRateLimited, mediaPublicUrl, reportErrorCode, type MediaItem, type ReportErrorCode, type ReportReason } from '@kwetuly/shared';
import { useFeatureOn } from './features';
import { supabase } from './supabase';

// Cover and gallery on public guide and business pages (slice S6), the same data as the website's
// apps/web/src/lib/profile-media.ts: row level security gives only shown photos ('live' or
// 'checked') of approved guides and businesses, never removed ones.

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL!;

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

const shown = (m: MediaItem): ShownPhoto => ({
  id: m.id,
  url: mediaPublicUrl(SUPABASE_URL, m.path),
  thumbUrl: mediaPublicUrl(SUPABASE_URL, m.thumb_path ?? m.path),
  width: m.width,
  height: m.height,
  placeholder: m.placeholder,
});

export const oldPhoto = (url: string): ShownPhoto => ({ id: null, url, thumbUrl: url, width: null, height: null, placeholder: null });

async function loadProfileMedia(kind: 'guide' | 'provider', id: string, oldPhotos: string[]): Promise<ProfileMedia> {
  const { data, error } = await supabase
    .from('media')
    .select(MEDIA_COLUMNS)
    .eq('subject_kind', kind)
    .eq('subject_id', id)
    .in('field', ['cover', 'gallery'])
    .in('state', ['live', 'checked'])
    .order('sort')
    .limit(20);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as MediaItem[];
  const cover = rows.find((m) => m.field === 'cover');
  let gallery = rows.filter((m) => m.field === 'gallery').map(shown);
  if (kind === 'provider' && oldPhotos.length) {
    // Old business photos not copied into `media` yet; before the copy migration runs, all of them.
    const { data: rest, error: restError } = await supabase.rpc('provider_photos_not_copied', { p_provider: id });
    const left = !restError && Array.isArray(rest) ? (rest as string[]) : oldPhotos;
    gallery = [...gallery, ...left.map(oldPhoto)].slice(0, 12);
  }
  return { cover: cover ? shown(cover) : null, gallery };
}

/** Null while feature.cover_gallery is off (the screen then keeps its old look). */
export function useProfileMedia(kind: 'guide' | 'provider', id: string | undefined, oldPhotos: string[] = []) {
  const on = useFeatureOn('cover_gallery');
  const query = useQuery({
    queryKey: ['profile-media', kind, id],
    queryFn: () => loadProfileMedia(kind, id!, oldPhotos),
    enabled: on && !!id,
    staleTime: 60_000,
  });
  return on ? (query.data ?? { cover: null, gallery: [] }) : null;
}

/** "Report" on a photo. The database checks the photo is shown, the reason, the note and the limit. */
export async function reportPhoto(photoId: string, reason: ReportReason, note: string): Promise<ReportErrorCode | null> {
  const { error } = await supabase.rpc('report_content', {
    p_subject_kind: 'photo',
    p_subject_id: photoId,
    p_reason: reason,
    p_note: note.trim() || null,
  });
  if (!error) return null;
  if (isRateLimited(error)) return 'rate_limited';
  return reportErrorCode(error.message);
}
