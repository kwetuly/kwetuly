import 'server-only';
import type { createClient } from '@/lib/supabase/server';

// Old sign-up documents (guide_private.*_document_path) next to the new system (slice S9).
// - A path the copy script copied into person_documents is reviewed only in /admin/documents, so the
//   old admin screens show it read-only (security review M3).
// - A kind with any person_document_checks row for the person is checked in /admin/documents; its old
//   tick box is read-only too. The database refuses such a change as well (guides_guard_check_sync in
//   20261203010000), so a tick can never contradict the synced guides.*_checked_at (badge sync).
// Every lookup FAILS CLOSED (security review N2): when it cannot be read, the answer is null and the
// callers treat every box as locked and refuse the save.
// Admin sessions read every row (row level security); for anyone else the answers are empty.

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type LegacyKind = 'identity' | 'guide_licence' | 'first_aid';
export const LEGACY_DOCS = [
  { path: 'id_document_path', check: 'identity_checked_at', field: 'identity', kind: 'identity', label: 'ID document' },
  { path: 'license_document_path', check: 'licence_checked_at', field: 'licence', kind: 'guide_licence', label: 'Guide licence' },
  { path: 'first_aid_document_path', check: 'first_aid_checked_at', field: 'first_aid', kind: 'first_aid', label: 'First-aid certificate' },
] as const;

const plain = (path: string) => path.replace(/^verification\//, '');

/** Which of these old paths already have a person_documents row (as given). Null when it could not be read. */
export async function copiedLegacyPaths(supabase: Supabase, paths: readonly (string | null | undefined)[]): Promise<Set<string> | null> {
  const given = [...new Set(paths.filter((p): p is string => !!p))];
  if (!given.length) return new Set();
  const { data, error } = await supabase.from('person_documents').select('path').in('path', [...new Set(given.map(plain))]).returns<{ path: string }[]>();
  if (error) return null;
  const found = new Set((data ?? []).map((r) => r.path));
  return new Set(given.filter((p) => found.has(plain(p))));
}

/** Per person and kind: whether any check row exists (locks the old tick) and the current one's date. */
export type KindChecks = Partial<Record<LegacyKind, { current: string | null }>>;

/** Check rows of the three old kinds, per person. Null when they could not be read. */
export async function legacyKindChecks(supabase: Supabase, userIds: readonly string[]): Promise<Map<string, KindChecks> | null> {
  const ids = [...new Set(userIds.filter(Boolean))];
  const result = new Map<string, KindChecks>();
  if (!ids.length) return result;
  const { data, error } = await supabase
    .from('person_document_checks')
    .select('user_id, kind, checked_at, ended_at')
    .in('user_id', ids)
    .is('provider_id', null)
    .in('kind', ['identity', 'guide_licence', 'first_aid'])
    .returns<{ user_id: string; kind: LegacyKind; checked_at: string; ended_at: string | null }[]>();
  if (error) return null;
  for (const row of data ?? []) {
    const person = result.get(row.user_id) ?? {};
    const current = row.ended_at ? (person[row.kind]?.current ?? null) : row.checked_at;
    result.set(row.user_id, { ...person, [row.kind]: { current } });
  }
  return result;
}

/** Waiting person_documents of the three kinds, per person (for "check it in Documents"). Empty on error. */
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
