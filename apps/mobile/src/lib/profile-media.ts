import { useQuery } from '@tanstack/react-query';
import { MEDIA_COLUMNS, isRateLimited, mediaPublicUrl, reportErrorCode, shownOldPhotos, type MediaItem, type ReportErrorCode, type ReportReason } from '@kwetuly/shared';
import { useFeatureOn } from './features';
import { supabase } from './supabase';

// Cover and gallery on public guide and business screens (slice S6), the same data as the website's
// apps/web/src/lib/profile-media.ts: row level security gives only shown photos ('live' or
// 'checked') of approved guides and businesses, never removed ones. Old business photos
// (providers.photos) come after the media photos; the database keeps that list clean (a copied photo
// leaves it, a removed or hidden one leaves it and is blocked). Old photo links are rebuilt from the
// `avatars` object name at this project's address, never taken as stored (security N2).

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

/** Old photo links a screen may show (see shownOldPhotos in packages/shared/src/reports.ts). */
export const oldPhotoLinks = (urls: (string | null | undefined)[], isSample: boolean) => shownOldPhotos(urls, SUPABASE_URL, isSample);

async function loadProfileMedia(kind: 'guide' | 'provider', id: string): Promise<ProfileMedia> {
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
  return { cover: cover ? shown(cover) : null, gallery: rows.filter((m) => m.field === 'gallery').map(shown) };
}

/**
 * `on`: feature.cover_gallery (the new header, tabs and grid). Business photos are read with either
 * look, so a photo copied into `media` still shows when the switch is off. If the media photos cannot
 * be read, the old photos still show (QA M7).
 */
export function useProfileMedia(kind: 'guide' | 'provider', id: string | undefined, oldPhotos: string[] = [], isSample = false): { on: boolean; media: ProfileMedia } {
  const on = useFeatureOn('cover_gallery');
  const query = useQuery({
    queryKey: ['profile-media', kind, id],
    queryFn: () => loadProfileMedia(kind, id!),
    enabled: !!id && (on || kind === 'provider'),
    staleTime: 60_000,
  });
  const loaded = query.data ?? { cover: null, gallery: [] };
  if (kind === 'guide' && !on) return { on, media: { cover: null, gallery: [] } };
  return { on, media: { cover: loaded.cover, gallery: [...loaded.gallery, ...oldPhotoLinks(oldPhotos, isSample).map(oldPhoto)].slice(0, 12) } };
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
