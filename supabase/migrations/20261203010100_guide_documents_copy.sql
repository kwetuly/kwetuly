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
--   - Copies rows only. No file is moved, renamed or deleted, and guide_private is not changed (its
--     paths stay read-only; the verification sweep keeps protecting them, MA3).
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
-- Preview first (read only): run the statement below with its insert part (from `insert into` to
-- `from guide_rows r;`) replaced by `select kind, count(*) from guide_rows group by kind;`.
--
-- Undo (only while no admin has reviewed a copied row; it deletes the copied rows, never a file; the
-- 'uploaded' lines in person_check_log stay as the audit record, their document_id becomes null):
--   delete from public.person_documents where copied_from = 'guide_private' and review_state = 'waiting';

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

-- Counts to read after the run (on a test project first):
select count(*) as copied_waiting from public.person_documents where copied_from = 'guide_private';
select count(*) as old_paths_not_copied
from public.guide_private gp
cross join lateral unnest(array[gp.id_document_path, gp.license_document_path, gp.first_aid_document_path]) p
where p is not null
  and not exists (select 1 from public.person_documents d where d.path = regexp_replace(p, '^verification/', ''));
