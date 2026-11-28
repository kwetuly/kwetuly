import 'server-only';
import type { createClient } from '@/lib/supabase/server';

// Old sign-up documents (guide_private.*_document_path) next to the new system (slice S9).
// - A path the copy script copied into person_documents is reviewed only in /admin/documents, so the
//   old admin screens show it read-only (security review M3).
// - A kind with a current person_document_checks row is checked in /admin/documents; its old tick box
//   is read-only too, so a tick can never contradict the synced guides.*_checked_at (badge sync).
// Admin sessions read every row (row level security); for anyone else the answers are empty.

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type LegacyKind = 'identity' | 'guide_licence' | 'first_aid';
export const LEGACY_DOCS = [
  { path: 'id_document_path', check: 'identity_checked_at', field: 'identity', kind: 'identity', label: 'ID document' },
  { path: 'license_document_path', check: 'licence_checked_at', field: 'licence', kind: 'guide_licence', label: 'Guide licence' },
  { path: 'first_aid_document_path', check: 'first_aid_checked_at', field: 'first_aid', kind: 'first_aid', label: 'First-aid certificate' },
] as const;

const plain = (path: string) => path.replace(/^verification\//, '');

/** Which of these old paths already have a person_documents row (as given, with or without the bucket prefix). */
export async function copiedLegacyPaths(supabase: Supabase, paths: readonly (string | null | undefined)[]): Promise<Set<string>> {
  const given = [...new Set(paths.filter((p): p is string => !!p))];
  if (!given.length) return new Set();
  const { data, error } = await supabase.from('person_documents').select('path').in('path', [...new Set(given.map(plain))]).returns<{ path: string }[]>();
  if (error) return new Set();
  const found = new Set((data ?? []).map((r) => r.path));
  return new Set(given.filter((p) => found.has(plain(p))));
}

/** Current (not ended) checks of the three old kinds, per person: kind -> date checked. */
export async function currentLegacyKindChecks(supabase: Supabase, userIds: readonly string[]): Promise<Map<string, Partial<Record<LegacyKind, string>>>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  const result = new Map<string, Partial<Record<LegacyKind, string>>>();
  if (!ids.length) return result;
  const { data, error } = await supabase
    .from('person_document_checks')
    .select('user_id, kind, checked_at')
    .in('user_id', ids)
    .is('ended_at', null)
    .is('provider_id', null)
    .in('kind', ['identity', 'guide_licence', 'first_aid'])
    .returns<{ user_id: string; kind: LegacyKind; checked_at: string }[]>();
  if (error) return result;
  for (const row of data ?? []) result.set(row.user_id, { ...result.get(row.user_id), [row.kind]: row.checked_at });
  return result;
}

/** Waiting person_documents of the three kinds, per person (for "check it in Documents"). */
export async function waitingLegacyKinds(supabase: Supabase, userIds: readonly string[]): Promise<Map<string, Set<LegacyKind>>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  const result = new Map<string, Set<LegacyKind>>();
  if (!ids.length) return result;
  const { data, error } = await supabase
    .from('person_documents')
    .select('user_id, kind')
    .in('user_id', ids)
    .is('provider_id', null)
    .eq('review_state', 'waiting')
    .in('kind', ['identity', 'guide_licence', 'first_aid'])
    .returns<{ user_id: string; kind: LegacyKind }[]>();
  if (error) return result;
  for (const row of data ?? []) result.set(row.user_id, new Set([...(result.get(row.user_id) ?? []), row.kind]));
  return result;
}
