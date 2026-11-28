-- WALTER APPROVES BEFORE THIS RUNS ON LIVE. Do not paste it on the live project without his yes.
-- STATUS: NOT APPLIED anywhere. Run it on a test project first and read the two counts below.
-- Needs: 20261203010000_guide_documents_public.sql (person_documents.copied_from and the path check
-- that allows the old file names), 20261122000000_person_documents_identifiers.sql.
--
-- Slice S9: copies the documents guides uploaded in the old sign-up step 3 (guide_private
-- id_document_path, license_document_path, first_aid_document_path) into person_documents, so guides
-- see them in the new step 3 and admins review them in /admin/documents like every new upload.
--
-- What it does, and what it does not do:
--   - Copies rows only. No file is moved, renamed or deleted, and guide_private is not changed by
--     this script (its paths stay read-only for guides).
--   - DELETION CLOCK (security review M2): a copied file is no longer only an old guide_private
--     path, it is a person_documents row, so the normal retention rules apply to it from the copy:
--       withdrawn by the guide -> the sweep deletes the file within the hour;
--       not reviewed within 60 days -> 'expired', file deleted within the hour;
--       rejected -> file deleted 30 days after the decision;
--       accepted -> file deleted 90 days after the decision (the check itself stays).
--     When a copied row is withdrawn, rejected or expired, or its file is removed, the trigger
--     person_documents_clear_copied_path (20261203010000, section 8) clears the matching
--     guide_private path, so no old admin screen points at a deleted file.
--   - FOR LEGAL (security review L6): the guides gave these files with the old form, before the
--     versioned privacy notice. The copied rows say so (notice_version 'legacy-guide-upload') and
--     consented_at is the old upload time. Legal and the advocate should confirm that this consent
--     covers keeping and reviewing them under the new retention rules, or whether guides must be
--     asked again (for example by a notice in step 3) before this runs on live.
--   - Only files that are really in the private `verification` bucket, in the guide's own folder, and
--     only documents Kwetuly has NOT checked yet (guides.identity_checked_at, licence_checked_at,
--     first_aid_checked_at empty). Those become 'waiting' rows.
--   - Documents that were already checked are NOT copied. Their check stays where it is
--     (guides.*_checked_at, shown on the public page as before). Copying them as accepted rows would
--     start the 90-day retention clock from the old check date, so the sweep would delete those ID
--     images within the hour. That is a deletion decision for Walter and legal (H3), not this script.
--   - uploaded_at is the time of the copy, not the old upload time, so the 60-day "not reviewed in
--     time" rule (svc_expire_stale_waiting) does not expire and delete old files at once. The old
--     upload time stays on the storage object (storage.objects.created_at) and in consented_at.
--   - notice_version 'legacy-guide-upload': these files were sent before the versioned privacy notice.
--   - Safe to run twice: a file that already has a row is skipped.
--
-- The copy is one function, private.copy_legacy_guide_documents(), called once at the end of this
-- file. It stays (no client can call it) so supabase/checks/guide_documents_tests.sql can run it on
-- made-up rows and check that a second run copies nothing.
--
-- Preview first (read only): run the select inside the function (the two CTEs) with the insert part
-- replaced by `select kind, count(*) from guide_rows group by kind;`.
--
-- Undo (only while no admin has reviewed a copied row; it deletes the copied rows, never a file; the
-- 'uploaded' lines in person_check_log stay as the audit record, their document_id becomes null):
--   delete from public.person_documents where copied_from = 'guide_private' and review_state = 'waiting';
--   drop function private.copy_legacy_guide_documents();

create or replace function private.copy_legacy_guide_documents()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin

with legacy as (
  select g.owner_id as user_id, v.kind, regexp_replace(v.path, '^verification/', '') as path, v.checked_at
  from public.guide_private gp
  join public.guides g on g.id = gp.guide_id
  cross join lateral (values
    ('identity'::public.person_document_kind, gp.id_document_path, g.identity_checked_at),
    ('guide_licence'::public.person_document_kind, gp.license_document_path, g.licence_checked_at),
    ('first_aid'::public.person_document_kind, gp.first_aid_document_path, g.first_aid_checked_at)
  ) as v(kind, path, checked_at)
  where g.owner_id is not null
    and not g.is_sample
    and v.path is not null
),
guide_rows as (
  select l.user_id, l.kind, l.path, o.created_at as file_created_at
  from legacy l
  join storage.objects o
    on o.bucket_id = 'verification' and o.name = l.path and o.owner_id = l.user_id::text
  where l.checked_at is null
    and l.path ~ ('^' || l.user_id::text || '/guide-(id|licence|first-aid)-[0-9]{10,16}\.(jpg|jpeg|png|webp|pdf)$')
    and not exists (select 1 from public.person_documents d where d.path = l.path)
)
insert into public.person_documents
  (user_id, kind, path, notice_version, consented_at, uploaded_at, review_state, copied_from)
select r.user_id, r.kind, r.path, 'legacy-guide-upload', coalesce(r.file_created_at, now()), now(), 'waiting', 'guide_private'
from guide_rows r;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function private.copy_legacy_guide_documents() from public, anon, authenticated;

select private.copy_legacy_guide_documents() as copied_now;

-- Counts to read after the run (on a test project first):
select count(*) as copied_waiting from public.person_documents where copied_from = 'guide_private';
select count(*) as old_paths_not_copied
from public.guide_private gp
cross join lateral unnest(array[gp.id_document_path, gp.license_document_path, gp.first_aid_document_path]) p
where p is not null
  and not exists (select 1 from public.person_documents d where d.path = regexp_replace(p, '^verification/', ''));
