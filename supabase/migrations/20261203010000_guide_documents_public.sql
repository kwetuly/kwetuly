-- STATUS: NOT APPLIED anywhere. Walter pastes live SQL himself; run it on a test project first, then
-- supabase/checks/guide_documents_tests.sql, then the security advisors.
-- RELEASE ORDER: apply 20261203010000 (this file), 20261203010100 (only once Walter approves the copy)
-- and 20261203010200 BEFORE deploying the website or releasing the app built from this branch: their
-- screens read guides.licence_valid_until, person_documents.copied_from and guide_private.submitted_at.
-- Needs (in this order, all before this file): 20261012000200_guides.sql (guide_private and its guard),
-- 20261014000600_guide_checks.sql, 20261016001000_sample_guides_packages_groups.sql (guides.is_sample),
-- 20261122000000_person_documents_identifiers.sql (person_documents, person_document_checks,
-- person_check_log, private.tz_today, private.mask_digit_runs, private.verification_object_exists).
--
-- Slice S9, guide documents (design docs/team/design-2026-11-24.md, table row 5, section 4.3; brief
-- docs/team/wave2-briefs.md "S9 Guide documents"). One document system: person_documents. Sign-up step 3
-- uploads there (many files per guide; courses are kind 'other' with a title).
--
-- What this does:
--   1. person_documents.driving_classes text[]: the licence classes Kwetuly read on an accepted or
--      waiting driving licence. Admin-set only (no client grant, the guard refuses it, and only
--      public.admin_set_driving_classes() writes it). Never public.
--   2. person_documents.copied_from: marks rows made by the separate copy script
--      (20261203010100_guide_documents_copy.sql) from the old guide_private paths, whose file names
--      are not {user}/{id}.{ext}. The path check allows exactly those old names for those rows only.
--      Clients can never set it.
--   3. private.guard_person_document() again, with (1) and (2) added. Everything else is unchanged.
--   4. person_check_log may record 'driving_classes_set' (the classes, never a number).
--   5. public.guide_public_checks(guide_id): the only public view of a guide's documents. Returns
--      kind, title (only for kind 'other') and the date Kwetuly checked it. Nothing else: no file, path,
--      number, note, valid-until date or driving classes. Only current checks: not ended (an admin
--      removed it, or a newer document of the same kind replaced it) and not expired (valid_until in
--      the past), whose document was accepted. Only for approved, non-sample guides (owners and
--      admins see their own). A file removed after the retention period does NOT hide the check: the
--      check is the record of what Kwetuly saw (see the open question in the S9 report).
--   6. The old guide_private document paths become read-only for guides (design 4.3): a guide can no
--      longer write a new path there (clearing one stays possible; trying to set one raises a clear
--      error, so an old app version is told instead of losing the file silently); new uploads go to
--      person_documents. Admin notes stay admin-only, as before.
--   7. Badge sync (Walter, yes): guides.identity_checked_at, licence_checked_at, first_aid_checked_at,
--      first_aid_valid_until and the new guides.licence_valid_until follow the current
--      person_document_checks of kinds identity, guide_licence and first_aid: set when a check starts
--      (accept), cleared when the current check ends (admin_end_check) and no other current check of
--      that kind remains. Cards, the approve rule and the "ID and licence checked" badge keep reading
--      those fields, so they agree with the public lines; a licence past licence_valid_until (Dar es
--      Salaam day) no longer counts for the badge (hasIdAndLicenceCheck) or for approval.
--      Once a person has a check row of one of these kinds, only security definer functions and
--      service_role may change that kind's field on their guide row (the old admin ticks on the
--      website run as authenticated and are refused), so the field always follows the check.
--   8. A copied row (copied_from = 'guide_private') that is withdrawn, rejected or expired, or whose
--      file is removed, clears the matching old guide_private path, so no old screen points at a file
--      the sweep deletes (security review M2).
--   9. Fix of a bug from 20261122000000 found by the test run: person_checks_method used
--      `kind = 'identity' and method = 'nida_card'`, which is NULL (so the CHECK passes) when method
--      is NULL, so an identity or passport check could be recorded without its method. Re-made
--      null-safe. Added NOT VALID, so rows already there are not re-checked when this runs; new and
--      changed rows are. Before VALIDATE, look for old rows that break it (read only):
--        select id, kind from public.person_document_checks
--        where (kind = 'identity' and method is distinct from 'nida_card')
--           or (kind = 'passport' and method is distinct from 'passport_page');
--      With none: alter table public.person_document_checks validate constraint person_checks_method;
--
-- NULL rule used throughout (test run, 2026-11-29): a CHECK passes when its expression is NULL, so
-- every comparison with a nullable column in a CHECK uses `is [not] distinct from` or coalesce.
--
-- Retention: driving_classes stay on the person_documents row after its file is removed (like the
-- other review fields); they are deleted with the row when the account is deleted. For legal (H3).
--
-- Not here: copying the old guide_private files into person_documents (separate file, Walter approves
-- it before it runs on live); public screens (components/guide-checks.tsx on web and app).
--
-- Undo (no data is lost while no admin has set driving classes and the copy script has not run):
--   drop function public.guide_public_checks(uuid);
--   drop function public.admin_set_driving_classes(uuid, text[]);
--   re-create private.guard_person_document() as in 20261122000000_person_documents_identifiers.sql;
--   re-create public.guard_guide_private_admin_fields() as in 20261012000200_guides.sql;
--   alter table public.person_check_log drop constraint person_check_log_action_check, add constraint
--     person_check_log_action_check check (action in (... the list in 20261122000000 ...));
--   alter table public.person_documents drop constraint person_documents_path_shape, add constraint
--     person_documents_path_shape check (path ~ ('^' || user_id::text || '/' || id::text || '\.(jpg|jpeg|png|webp|pdf)$'));
--     (fails while copied rows exist: undo the copy script first)
--   alter table public.person_document_checks drop constraint person_checks_method, add constraint
--     person_checks_method check (... the expression in 20261122000000 ...);
--   drop trigger guides_guard_check_sync on public.guides;
--   drop function private.guard_guide_check_sync();
--   drop function private.guide_has_check_row(uuid, public.person_document_kind);
--   alter table public.guides drop column licence_valid_until;
--   drop trigger person_checks_sync_guide_insert on public.person_document_checks;
--   drop trigger person_checks_sync_guide_end on public.person_document_checks;
--   drop function private.sync_guide_check_fields();
--   drop trigger person_documents_clear_copied_path on public.person_documents;
--   drop function private.clear_copied_guide_path();
--   alter table public.person_documents drop column driving_classes, drop column copied_from;

-- ---------------------------------------------------------------------------
-- 1 and 2. New columns and checks
-- ---------------------------------------------------------------------------
alter table public.person_documents
  add column driving_classes text[],
  add column copied_from text;

alter table public.person_documents
  add constraint person_documents_driving_classes_kind
    check (driving_classes is null or kind = 'driving_licence'),
  -- 1 to 12 classes, each one capital letter and at most one digit (for example B, C1). The list is
  -- what the admin reads on the licence; no list of classes is kept here.
  add constraint person_documents_driving_classes_shape
    check (driving_classes is null or (
      cardinality(driving_classes) between 1 and 12
      and array_position(driving_classes, null) is null
      and array_to_string(driving_classes, ',') ~ '^[A-Z][0-9]?(,[A-Z][0-9]?)*$')),
  add constraint person_documents_copied_from
    check (copied_from is null or copied_from = 'guide_private');

-- The old sign-up step 3 named files {user}/guide-id-<ms>.<ext>, guide-licence-..., guide-first-aid-...
alter table public.person_documents drop constraint person_documents_path_shape;
alter table public.person_documents
  add constraint person_documents_path_shape check (
    path ~ ('^' || user_id::text || '/' || id::text || '\.(jpg|jpeg|png|webp|pdf)$')
    -- Null-safe: with copied_from NULL this part is false, never NULL (a NULL would pass the CHECK).
    or (copied_from is not distinct from 'guide_private'
        and path ~ ('^' || user_id::text || '/guide-(id|licence|first-aid)-[0-9]{10,16}\.(jpg|jpeg|png|webp|pdf)$')));

-- 9. person_checks_method, null-safe (see the header). NOT VALID: existing rows are not re-checked.
alter table public.person_document_checks drop constraint person_checks_method;
alter table public.person_document_checks
  add constraint person_checks_method check (
    (kind = 'identity' and method is not distinct from 'nida_card')
    or (kind = 'passport' and method is not distinct from 'passport_page')
    or (kind not in ('identity', 'passport') and method is null)) not valid;

comment on column public.person_documents.driving_classes is
  'Driving licence classes read by a Kwetuly admin (admin_set_driving_classes). Never public; never set by the owner.';
comment on column public.person_documents.copied_from is
  'guide_private: copied by 20261203010100_guide_documents_copy.sql from the old sign-up paths.';

-- ---------------------------------------------------------------------------
-- 3. Guard (unchanged from 20261122000000 apart from the S9 lines)
-- NOT security definer. MA1: it tests the database role, not private.is_trusted(), so an admin
-- writing from the website or app (role authenticated) gets every client check too.
-- ---------------------------------------------------------------------------
create or replace function private.guard_person_document()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_open int;
  v_client boolean := current_user in ('anon', 'authenticated');
begin
  if tg_op = 'INSERT' then
    if v_client then
      if new.user_id is distinct from (select auth.uid()) then
        raise exception 'Documents can only be added to your own account' using errcode = '42501';
      end if;
      -- S9: driving classes are read and set by Kwetuly only; copied rows come only from the copy script.
      if new.driving_classes is not null then
        raise exception 'Only Kwetuly sets driving classes' using errcode = '42501';
      end if;
      if new.copied_from is not null then
        raise exception 'Documents can only be uploaded' using errcode = '42501';
      end if;
      -- S9 (security review L2): a course title is shown publicly as "Certificate checked: [title]",
      -- so it may not read like an endorsement. Same pattern as TITLE_REFUSED in guide-documents.ts.
      if new.title ~* 'recommend|verif|kwetuly|pendekez|thibitish' then
        raise exception 'Please give only the name of the course' using errcode = '23514';
      end if;
      new.review_state := 'waiting';
      new.review_reason := null;
      new.review_note := null;
      new.reviewed_at := null;
      new.removed_at := null;
      new.uploaded_at := now();
      new.consented_at := now();
      new.title := private.mask_digit_runs(new.title);
      if new.provider_id is not null and not exists (
           select 1 from public.providers p
           where p.id = new.provider_id and p.owner_id = (select auth.uid())) then
        raise exception 'Business papers can only be added to your own business' using errcode = '42501';
      end if;
      if not private.verification_object_exists(new.path, new.user_id) then
        raise exception 'Upload the file first' using errcode = '23514';
      end if;
      -- L5: a cap on documents with a file still kept.
      select count(*) into v_open from public.person_documents d
      where d.user_id = new.user_id and d.removed_at is null;
      if v_open >= 30 then
        raise exception 'Too many documents waiting or kept. Withdraw some first' using errcode = '23514';
      end if;
    end if;
    new.review_note := private.mask_digit_runs(new.review_note);
    return new;
  end if;

  -- UPDATE: clients have no update grant or policy; this also binds the security definer functions.
  if v_client then
    raise exception 'Documents cannot be changed' using errcode = '42501';
  end if;
  if new.id <> old.id or new.user_id <> old.user_id or new.provider_id is distinct from old.provider_id
     or new.kind <> old.kind or new.title is distinct from old.title or new.path <> old.path
     or new.uploaded_at <> old.uploaded_at or new.notice_version <> old.notice_version
     or new.consented_at <> old.consented_at
     or new.stated_valid_until is distinct from old.stated_valid_until
     or new.copied_from is distinct from old.copied_from then
    raise exception 'Document details cannot be changed' using errcode = '42501';
  end if;
  if new.review_state <> old.review_state and old.review_state <> 'waiting' then
    raise exception 'This document has already been decided' using errcode = '23514';
  end if;
  if old.removed_at is not null and new.removed_at is distinct from old.removed_at then
    raise exception 'The file was already removed' using errcode = '23514';
  end if;
  -- S9: driving classes only on a document that is waiting or accepted.
  if new.driving_classes is distinct from old.driving_classes
     and new.review_state not in ('waiting', 'accepted') then
    raise exception 'Driving classes only on a waiting or accepted licence' using errcode = '23514';
  end if;
  new.review_note := private.mask_digit_runs(new.review_note);
  return new;
end;
$$;

revoke execute on function private.guard_person_document() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Audit: driving classes
-- ---------------------------------------------------------------------------
alter table public.person_check_log drop constraint person_check_log_action_check;
alter table public.person_check_log
  add constraint person_check_log_action_check check (action in (
    'uploaded', 'accepted', 'rejected', 'withdrawn', 'checked', 'check_ended', 'file_removed',
    'expired', 'document_opened', 'identifier_set', 'identifier_cleared', 'identifier_viewed',
    'identifier_read_refused', 'sample_set', 'sample_cleared', 'driving_classes_set'));

-- Sets (or, with an empty array or null, clears) the classes on a driving licence. Two-step admin
-- session; never on the admin's own document. Classes are made upper case, without repeats, sorted.
create or replace function public.admin_set_driving_classes(p_document uuid, p_classes text[])
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.person_documents;
  v_classes text[];
begin
  if not private.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  select * into d from public.person_documents where id = p_document for update;
  if not found then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;
  if d.user_id = (select auth.uid()) then
    raise exception 'Another admin must review your own documents' using errcode = '42501';
  end if;
  if d.kind <> 'driving_licence' then
    raise exception 'Driving classes only on a driving licence' using errcode = '23514';
  end if;
  if cardinality(p_classes) > 12 then
    raise exception 'At most 12 driving classes' using errcode = '23514';
  end if;
  select array_agg(c order by c) into v_classes
  from (select distinct upper(btrim(x)) as c from unnest(coalesce(p_classes, '{}'::text[])) x
        where btrim(coalesce(x, '')) <> '') s;
  -- An empty list clears; the column checks refuse anything that is not a class.
  update public.person_documents set driving_classes = v_classes where id = d.id;
  insert into public.person_check_log (user_id, document_id, action, actor, reason)
  values (d.user_id, d.id, 'driving_classes_set', (select auth.uid()),
          coalesce(array_to_string(v_classes, ', '), 'cleared'));
  return v_classes;
end;
$$;

revoke all on function public.admin_set_driving_classes(uuid, text[]) from public, anon;
grant execute on function public.admin_set_driving_classes(uuid, text[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. What the public sees: "Checked by Kwetuly on [date]" per current check
-- ---------------------------------------------------------------------------
-- Security definer because travellers have no read access to person_document_checks or
-- person_documents. It answers only for one guide, only with kind, title (kind 'other') and date.
create or replace function public.guide_public_checks(p_guide_id uuid)
returns table (kind public.person_document_kind, title text, reviewed_on date)
language sql
stable
security definer
set search_path = ''
as $$
  select c.kind,
         case when c.kind = 'other' then c.title end,
         (c.checked_at at time zone 'Africa/Dar_es_Salaam')::date
  from public.guides g
  join public.person_document_checks c on c.user_id = g.owner_id
  join public.person_documents d on d.id = c.document_id
  where g.id = p_guide_id
    and not g.is_sample
    and (g.verification_status = 'approved'
         or g.owner_id = (select auth.uid())
         or (select private.is_admin()))
    and c.provider_id is null
    and d.provider_id is null
    and d.user_id = g.owner_id
    and c.kind in ('identity', 'guide_licence', 'first_aid', 'wfr', 'driving_licence', 'other')
    and d.review_state = 'accepted'
    and c.ended_at is null
    and (c.valid_until is null or c.valid_until >= private.tz_today())
  order by array_position(array['identity', 'guide_licence', 'driving_licence', 'first_aid', 'wfr', 'other']::public.person_document_kind[], c.kind),
           lower(c.title) nulls first;
$$;

revoke all on function public.guide_public_checks(uuid) from public;
grant execute on function public.guide_public_checks(uuid) to anon, authenticated;

comment on function public.guide_public_checks(uuid) is
  'Public: current checks of an approved guide (kind, title for other, date checked). Never files, numbers or notes.';

-- ---------------------------------------------------------------------------
-- 6. The old guide_private document paths are read-only for guides (design 4.3)
-- ---------------------------------------------------------------------------
create or replace function public.guard_guide_private_admin_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not private.is_trusted() then
    new.admin_notes := case when tg_op = 'INSERT' then null else old.admin_notes end;
    -- S9: new documents go to person_documents. An old path can be cleared, never set or changed
    -- (security review L3: a clear error, so an old app version does not lose a file silently).
    if tg_op = 'INSERT' then
      if new.id_document_path is not null or new.license_document_path is not null
         or new.first_aid_document_path is not null then
        raise exception 'Documents now go to person_documents. Please update the app.' using errcode = '42501';
      end if;
    elsif (new.id_document_path is not null and new.id_document_path is distinct from old.id_document_path)
       or (new.license_document_path is not null and new.license_document_path is distinct from old.license_document_path)
       or (new.first_aid_document_path is not null and new.first_aid_document_path is distinct from old.first_aid_document_path) then
      raise exception 'Documents now go to person_documents. Please update the app.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Badge sync: guides.*_checked_at follow the current checks (Walter, yes)
-- ---------------------------------------------------------------------------
alter table public.guides add column licence_valid_until date;

comment on column public.guides.licence_valid_until is
  'Valid-until date of the current guide_licence check (badge sync). Null for an old tick without a date. Set only by private.sync_guide_check_fields().';

-- Clients (anon, authenticated: guides and admins on the website or app) never write
-- licence_valid_until, and never change a check field of a kind that has person_document_checks
-- rows for the guide's owner. Runs after guides_guard_admin_fields (name order), so it sees what that
-- older guard kept. Not security definer; the lookup goes through the definer helper below.
create or replace function private.guide_has_check_row(p_user uuid, p_kind public.person_document_kind)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.person_document_checks c
    where c.user_id = p_user and c.kind = p_kind and c.provider_id is null);
$$;

revoke execute on function private.guide_has_check_row(uuid, public.person_document_kind) from public, anon;
grant execute on function private.guide_has_check_row(uuid, public.person_document_kind) to authenticated;

create or replace function private.guard_guide_check_sync()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.licence_valid_until := null;
    return new;
  end if;
  if new.licence_valid_until is distinct from old.licence_valid_until then
    raise exception 'Checks are recorded in Documents' using errcode = '42501';
  end if;
  if (new.identity_checked_at is distinct from old.identity_checked_at
      and private.guide_has_check_row(old.owner_id, 'identity'))
     or (new.licence_checked_at is distinct from old.licence_checked_at
         and private.guide_has_check_row(old.owner_id, 'guide_licence'))
     or ((new.first_aid_checked_at is distinct from old.first_aid_checked_at
          or new.first_aid_valid_until is distinct from old.first_aid_valid_until)
         and private.guide_has_check_row(old.owner_id, 'first_aid')) then
    raise exception 'This check is recorded in Documents. Change it there.' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_guide_check_sync() from public, anon, authenticated;

create trigger guides_guard_check_sync
  before insert or update on public.guides
  for each row execute function private.guard_guide_check_sync();

-- Security definer (role postgres), so the guides guard lets it write the check fields. It writes
-- only the guide row of the check's person (owner_id = user_id) and only these four fields.
create or replace function private.sync_guide_check_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at timestamptz;
  v_until date;
begin
  if new.provider_id is not null or new.kind not in ('identity', 'guide_licence', 'first_aid') then
    return null;
  end if;
  select c.checked_at, c.valid_until into v_at, v_until
  from public.person_document_checks c
  where c.user_id = new.user_id and c.kind = new.kind and c.provider_id is null and c.ended_at is null
  order by c.checked_at desc
  limit 1;
  -- No current check left: v_at and v_until stay null, so the field is cleared.
  if new.kind = 'identity' then
    update public.guides set identity_checked_at = v_at where owner_id = new.user_id;
  elsif new.kind = 'guide_licence' then
    update public.guides set licence_checked_at = v_at, licence_valid_until = v_until where owner_id = new.user_id;
  else
    update public.guides set first_aid_checked_at = v_at, first_aid_valid_until = v_until where owner_id = new.user_id;
  end if;
  return null;
end;
$$;

revoke execute on function private.sync_guide_check_fields() from public, anon, authenticated;

create trigger person_checks_sync_guide_insert
  after insert on public.person_document_checks
  for each row execute function private.sync_guide_check_fields();

create trigger person_checks_sync_guide_end
  after update of ended_at on public.person_document_checks
  for each row
  when (old.ended_at is null and new.ended_at is not null)
  execute function private.sync_guide_check_fields();

-- ---------------------------------------------------------------------------
-- 8. A copied row that ends clears its old guide_private path (security review M2)
-- ---------------------------------------------------------------------------
create or replace function private.clear_copied_guide_path()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paths text[] := array[new.path, 'verification/' || new.path];
begin
  update public.guide_private gp
  set id_document_path = case when gp.id_document_path = any (v_paths) then null else gp.id_document_path end,
      license_document_path = case when gp.license_document_path = any (v_paths) then null else gp.license_document_path end,
      first_aid_document_path = case when gp.first_aid_document_path = any (v_paths) then null else gp.first_aid_document_path end
  from public.guides g
  where g.id = gp.guide_id
    and g.owner_id = new.user_id
    and (gp.id_document_path = any (v_paths) or gp.license_document_path = any (v_paths)
         or gp.first_aid_document_path = any (v_paths));
  return null;
end;
$$;

revoke execute on function private.clear_copied_guide_path() from public, anon, authenticated;

create trigger person_documents_clear_copied_path
  after update of review_state, removed_at on public.person_documents
  for each row
  when (new.copied_from = 'guide_private'
        and ((new.review_state in ('withdrawn', 'rejected', 'expired') and old.review_state = 'waiting')
             or (new.removed_at is not null and old.removed_at is null)))
  execute function private.clear_copied_guide_path();
