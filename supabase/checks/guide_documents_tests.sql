-- Tests for migrations 20261203010000_guide_documents_public.sql and 20261203010100_guide_documents_copy.sql
-- (slice S9, guide documents). Run ONLY on a local or test project, after both migrations, in the SQL
-- editor or psql as postgres.
-- Everything runs in one transaction that ends with ROLLBACK: the made-up users, files and rows
-- below never stay. Any failure stops the script with "FAIL: ...". The last line prints "all passed".
-- No real document, name or number is used; every id here is invented. Counts only look at the
-- made-up rows, so the script also works on a project that already has data.
-- Role notes: postgres sets things up; the checks run as anon and authenticated with the rights those
-- roles really have. service_role is not used (it cannot read the private schema).

begin;

-- Helpers -------------------------------------------------------------------
-- expect_error passes on ANY error (a refused grant, a guard, a check constraint or even a typo in the
-- statement). Each call below is written to fail only for the reason in its label; when changing one,
-- run the statement once on its own to see the real message.
create function pg_temp.expect_error(p_sql text, p_label text) returns void language plpgsql as $$
declare v_ran boolean := false;
begin
  begin
    execute p_sql;
    v_ran := true;
  exception when others then
    null;
  end;
  if v_ran then
    raise exception 'FAIL: % (should have been refused)', p_label;
  end if;
end $$;

create function pg_temp.check(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'FAIL: %', p_label;
  end if;
end $$;

grant execute on function pg_temp.expect_error(text, text) to anon, authenticated;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;

-- Made-up accounts: guide (a), other member (b), admin (c), a guide still waiting for approval (d) --
insert into auth.users (id, email, aud, role, raw_user_meta_data)
values ('59a00000-0000-4000-8000-00000000000a', 's9-guide@example.test', 'authenticated', 'authenticated', '{}'),
       ('59b00000-0000-4000-8000-00000000000b', 's9-other@example.test', 'authenticated', 'authenticated', '{}'),
       ('59c00000-0000-4000-8000-00000000000c', 's9-admin@example.test', 'authenticated', 'authenticated', '{}'),
       ('59d00000-0000-4000-8000-00000000000d', 's9-pending@example.test', 'authenticated', 'authenticated', '{}'),
       -- a sample guide (e), a rejected guide (f), and two guides with old sign-up files (g, h)
       ('59f0000e-0000-4000-8000-00000000000e', 's9-sample@example.test', 'authenticated', 'authenticated', '{}'),
       ('59f0000f-0000-4000-8000-00000000000f', 's9-rejected@example.test', 'authenticated', 'authenticated', '{}'),
       ('59f00001-0000-4000-8000-000000000001', 's9-legacy-g@example.test', 'authenticated', 'authenticated', '{}'),
       ('59f00002-0000-4000-8000-000000000002', 's9-legacy-h@example.test', 'authenticated', 'authenticated', '{}');
update public.profiles set onboarded_at = now()
where id in ('59a00000-0000-4000-8000-00000000000a', '59b00000-0000-4000-8000-00000000000b',
             '59c00000-0000-4000-8000-00000000000c', '59d00000-0000-4000-8000-00000000000d',
             '59f0000e-0000-4000-8000-00000000000e', '59f0000f-0000-4000-8000-00000000000f',
             '59f00001-0000-4000-8000-000000000001', '59f00002-0000-4000-8000-000000000002');
update public.profiles set role = 'admin' where id = '59c00000-0000-4000-8000-00000000000c';

-- Only columns that exist today (owner_id, slug, display_name, base_region, verification_status).
insert into public.guides (id, owner_id, slug, display_name, base_region, verification_status)
values ('59a10000-0000-4000-8000-00000000000a', '59a00000-0000-4000-8000-00000000000a', 's9-check-guide-a', 'S9 test guide A', 'Arusha', 'approved'),
       ('59d10000-0000-4000-8000-00000000000d', '59d00000-0000-4000-8000-00000000000d', 's9-check-guide-d', 'S9 test guide D', 'Kilimanjaro', 'pending'),
       ('59f1000e-0000-4000-8000-00000000000e', '59f0000e-0000-4000-8000-00000000000e', 's9-check-guide-e', 'S9 test guide E', 'Arusha', 'approved'),
       ('59f1000f-0000-4000-8000-00000000000f', '59f0000f-0000-4000-8000-00000000000f', 's9-check-guide-f', 'S9 test guide F', 'Arusha', 'rejected'),
       ('59f10001-0000-4000-8000-000000000001', '59f00001-0000-4000-8000-000000000001', 's9-check-guide-g', 'S9 test guide G', 'Arusha', 'pending'),
       ('59f10002-0000-4000-8000-000000000002', '59f00002-0000-4000-8000-000000000002', 's9-check-guide-h', 'S9 test guide H', 'Arusha', 'pending');
update public.guides set is_sample = true where id = '59f1000e-0000-4000-8000-00000000000e';
-- The old system's identity check on guide A (the old ticks), before any new check exists.
update public.guides set identity_checked_at = now() - interval '200 days' where id = '59a10000-0000-4000-8000-00000000000a';

-- Files the guides "uploaded" to the private verification bucket (the database only checks they exist).
insert into storage.objects (bucket_id, name, owner_id)
select 'verification', format('59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-%s.%s', lpad(i::text, 12, '0'), case when i % 2 = 0 then 'pdf' else 'webp' end),
       '59a00000-0000-4000-8000-00000000000a'
from generate_series(1, 9) i;
insert into storage.objects (bucket_id, name, owner_id) values
  ('verification', '59d00000-0000-4000-8000-00000000000d/59e00000-0000-4000-8000-000000000101.webp', '59d00000-0000-4000-8000-00000000000d'),
  -- an old sign-up file name (for the copy script's path rule)
  ('verification', '59a00000-0000-4000-8000-00000000000a/guide-id-1791234567890.jpg', '59a00000-0000-4000-8000-00000000000a');

-- 1. The guide uploads many documents; driving classes and copied rows are refused --------------
select set_config('request.jwt.claims', '{"sub":"59a00000-0000-4000-8000-00000000000a","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;

insert into public.person_documents (id, user_id, kind, title, path, stated_valid_until, notice_version) values
  ('59e00000-0000-4000-8000-000000000001', '59a00000-0000-4000-8000-00000000000a', 'identity', null,
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000001.webp', null, 'privacy-2026-11-b'),
  ('59e00000-0000-4000-8000-000000000002', '59a00000-0000-4000-8000-00000000000a', 'guide_licence', null,
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000002.pdf', current_date + 300, 'privacy-2026-11-b'),
  ('59e00000-0000-4000-8000-000000000003', '59a00000-0000-4000-8000-00000000000a', 'first_aid', null,
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000003.webp', current_date + 20, 'privacy-2026-11-b'),
  ('59e00000-0000-4000-8000-000000000004', '59a00000-0000-4000-8000-00000000000a', 'wfr', null,
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000004.pdf', current_date + 300, 'privacy-2026-11-b'),
  ('59e00000-0000-4000-8000-000000000005', '59a00000-0000-4000-8000-00000000000a', 'driving_licence', null,
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000005.webp', current_date + 300, 'privacy-2026-11-b'),
  -- a course: kind other with a title
  ('59e00000-0000-4000-8000-000000000006', '59a00000-0000-4000-8000-00000000000a', 'other', 'Mountain rescue course',
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000006.pdf', null, 'privacy-2026-11-b'),
  ('59e00000-0000-4000-8000-000000000007', '59a00000-0000-4000-8000-00000000000a', 'other', 'Food hygiene course',
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000007.webp', null, 'privacy-2026-11-b');

select pg_temp.check((select count(*) = 7 from public.person_documents
                      where user_id = '59a00000-0000-4000-8000-00000000000a' and review_state = 'waiting' and driving_classes is null),
                     'many uploads per guide, all waiting');

select pg_temp.expect_error($q$insert into public.person_documents (id, user_id, kind, path, notice_version, driving_classes)
  values ('59e00000-0000-4000-8000-000000000008', '59a00000-0000-4000-8000-00000000000a', 'driving_licence',
  '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000008.pdf', 'privacy-2026-11-b', '{B,C1}')$q$,
  'owner sets driving_classes on insert');
select pg_temp.expect_error($q$update public.person_documents set driving_classes = '{B}'
  where id = '59e00000-0000-4000-8000-000000000005'$q$, 'owner sets driving_classes on update');
select pg_temp.check((select driving_classes is null from public.person_documents where id = '59e00000-0000-4000-8000-000000000005'),
                     'driving_classes still empty after the owner tried');
select pg_temp.expect_error($q$select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000005', '{B}')$q$,
  'owner calls admin_set_driving_classes');
select pg_temp.expect_error($q$insert into public.person_documents (id, user_id, kind, path, notice_version, copied_from)
  values ('59e00000-0000-4000-8000-000000000009', '59a00000-0000-4000-8000-00000000000a', 'identity',
  '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000009.webp', 'privacy-2026-11-b', 'guide_private')$q$,
  'owner marks a row as copied');
select pg_temp.expect_error($q$insert into public.person_documents (user_id, kind, path, notice_version)
  values ('59a00000-0000-4000-8000-00000000000a', 'identity',
  '59a00000-0000-4000-8000-00000000000a/guide-id-1791234567890.jpg', 'privacy-2026-11-b')$q$,
  'owner uses an old sign-up file name');
select pg_temp.expect_error($q$insert into public.person_documents (id, user_id, kind, title, path, notice_version)
  values ('59e00000-0000-4000-8000-000000000008', '59a00000-0000-4000-8000-00000000000a', 'other', 'Recommended by Kwetuly',
  '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000008.pdf', 'privacy-2026-11-b')$q$,
  'a course title that reads like an endorsement');

-- Nothing is checked yet, so nothing is public.
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a')),
                     'no public checks before review');

-- The old guide_private paths are read-only for the guide: setting one raises a clear error.
insert into public.guide_private (guide_id, phone)
values ('59a10000-0000-4000-8000-00000000000a', null)
on conflict (guide_id) do nothing;
select pg_temp.expect_error($q$update public.guide_private set id_document_path = '59a00000-0000-4000-8000-00000000000a/guide-id-1791234567890.jpg'
  where guide_id = '59a10000-0000-4000-8000-00000000000a'$q$, 'guide writes an old document path');
select pg_temp.check((select id_document_path is null from public.guide_private where guide_id = '59a10000-0000-4000-8000-00000000000a'),
                     'guide cannot write an old document path');
reset role;

-- An old path that is already there (set by Kwetuly): the guide cannot change it, only clear it.
update public.guide_private set license_document_path = '59a00000-0000-4000-8000-00000000000a/guide-licence-1791234567890.jpg'
where guide_id = '59a10000-0000-4000-8000-00000000000a';
select set_config('request.jwt.claims', '{"sub":"59a00000-0000-4000-8000-00000000000a","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$update public.guide_private set license_document_path = '59a00000-0000-4000-8000-00000000000a/guide-licence-1791234567891.jpg'
  where guide_id = '59a10000-0000-4000-8000-00000000000a'$q$, 'guide changes an existing old path');
update public.guide_private set license_document_path = null where guide_id = '59a10000-0000-4000-8000-00000000000a';
select pg_temp.check((select license_document_path is null from public.guide_private where guide_id = '59a10000-0000-4000-8000-00000000000a'),
                     'guide can clear an old path');
-- Other columns still save (the step-3 phone and numbers).
update public.guide_private set registration_number = 'TEST-REG' where guide_id = '59a10000-0000-4000-8000-00000000000a';
select pg_temp.check((select registration_number = 'TEST-REG' from public.guide_private where guide_id = '59a10000-0000-4000-8000-00000000000a'),
                     'guide still saves the other step-3 fields');
reset role;

-- The insert branch: a new guide_private row with a path is refused, without one it works.
select set_config('request.jwt.claims', '{"sub":"59d00000-0000-4000-8000-00000000000d","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.guide_private (guide_id, id_document_path)
  values ('59d10000-0000-4000-8000-00000000000d', '59d00000-0000-4000-8000-00000000000d/guide-id-1791234567890.jpg')$q$,
  'guide inserts guide_private with an old path');
insert into public.guide_private (guide_id, phone) values ('59d10000-0000-4000-8000-00000000000d', null);
select pg_temp.check((select count(*) = 1 from public.guide_private where guide_id = '59d10000-0000-4000-8000-00000000000d' and id_document_path is null),
                     'guide inserts guide_private without a path');
reset role;

-- The pending guide uploads an ID too.
select set_config('request.jwt.claims', '{"sub":"59d00000-0000-4000-8000-00000000000d","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
insert into public.person_documents (id, user_id, kind, path, notice_version)
values ('59e00000-0000-4000-8000-000000000101', '59d00000-0000-4000-8000-00000000000d', 'identity',
        '59d00000-0000-4000-8000-00000000000d/59e00000-0000-4000-8000-000000000101.webp', 'privacy-2026-11-b');
reset role;

-- 2. Admin review (two-step session) --------------------------------------------
select set_config('request.jwt.claims', '{"sub":"59c00000-0000-4000-8000-00000000000c","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

select public.admin_review_document('59e00000-0000-4000-8000-000000000001', 'accept', null, 'nida_card');
select public.admin_review_document('59e00000-0000-4000-8000-000000000002', 'accept', current_date + 300);
select public.admin_review_document('59e00000-0000-4000-8000-000000000003', 'accept', current_date + 20);
select public.admin_review_document('59e00000-0000-4000-8000-000000000004', 'accept', current_date + 300);
select public.admin_review_document('59e00000-0000-4000-8000-000000000005', 'accept', current_date + 300);
select public.admin_review_document('59e00000-0000-4000-8000-000000000006', 'accept');
select public.admin_review_document('59e00000-0000-4000-8000-000000000007', 'reject', null, null, 'unreadable');
select public.admin_review_document('59e00000-0000-4000-8000-000000000101', 'accept', null, 'nida_card');

-- Driving classes: admin only, upper case, no repeats, sorted; only on a driving licence.
select pg_temp.check((select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000005', '{c1,B, b}') = '{B,C1}'::text[]),
                     'admin sets driving classes (cleaned)');
select pg_temp.check((select driving_classes = '{B,C1}'::text[] from public.person_documents where id = '59e00000-0000-4000-8000-000000000005'),
                     'driving classes stored');
select pg_temp.expect_error($q$select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000001', '{B}')$q$,
  'driving classes on an ID card');
select pg_temp.expect_error($q$select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000005', '{BX}')$q$,
  'a driving class that is not a class');
select pg_temp.check((select count(*) = 1 from public.person_check_log
                      where document_id = '59e00000-0000-4000-8000-000000000005' and action = 'driving_classes_set'),
                     'driving classes logged');
-- An empty list clears the classes and logs "cleared"; then they are set again for the tests below.
select pg_temp.check((select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000005', '{}') is null),
                     'empty list clears driving classes');
reset role;
select pg_temp.check((select driving_classes is null from public.person_documents where id = '59e00000-0000-4000-8000-000000000005'),
                     'driving classes cleared');
select pg_temp.check((select count(*) = 1 from public.person_check_log
                      where document_id = '59e00000-0000-4000-8000-000000000005' and action = 'driving_classes_set' and reason = 'cleared'),
                     'clearing is logged as cleared');
-- Driving licences in other states, and one of the admin's own (made as postgres, no file needed).
insert into public.person_documents (id, user_id, kind, path, notice_version, review_state, review_reason, reviewed_at) values
  ('59e00000-0000-4000-8000-000000000011', '59a00000-0000-4000-8000-00000000000a', 'driving_licence',
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000011.webp', 'privacy-2026-11-b', 'rejected', 'unreadable', now()),
  ('59e00000-0000-4000-8000-000000000012', '59a00000-0000-4000-8000-00000000000a', 'driving_licence',
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000012.webp', 'privacy-2026-11-b', 'withdrawn', null, null),
  ('59e00000-0000-4000-8000-000000000013', '59a00000-0000-4000-8000-00000000000a', 'driving_licence',
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000013.webp', 'privacy-2026-11-b', 'expired', null, null),
  ('59e00000-0000-4000-8000-000000000014', '59c00000-0000-4000-8000-00000000000c', 'driving_licence',
   '59c00000-0000-4000-8000-00000000000c/59e00000-0000-4000-8000-000000000014.webp', 'privacy-2026-11-b', 'waiting', null, null);
select set_config('request.jwt.claims', '{"sub":"59c00000-0000-4000-8000-00000000000c","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000014', '{B}')$q$,
  'admin sets driving classes on their own licence');
select pg_temp.expect_error($q$select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000011', '{B}')$q$,
  'driving classes on a rejected licence');
select pg_temp.expect_error($q$select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000012', '{B}')$q$,
  'driving classes on a withdrawn licence');
select pg_temp.expect_error($q$select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000013', '{B}')$q$,
  'driving classes on an expired licence');
select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000005', '{B,C1}');

-- Badge sync: accepting ID, licence and first aid filled the guide's fields from the new checks
-- (the old identity date was replaced by the new one).
reset role;
select pg_temp.check((select g.identity_checked_at = c.checked_at
                      from public.guides g join public.person_document_checks c on c.user_id = g.owner_id
                      where g.id = '59a10000-0000-4000-8000-00000000000a' and c.kind = 'identity' and c.ended_at is null),
                     'accepting an ID sets identity_checked_at');
select pg_temp.check((select licence_checked_at is not null and licence_valid_until = current_date + 300
                      from public.guides where id = '59a10000-0000-4000-8000-00000000000a'),
                     'accepting a guide licence sets licence_checked_at and licence_valid_until');
select pg_temp.check((select first_aid_checked_at is not null and first_aid_valid_until = current_date + 20
                      from public.guides where id = '59a10000-0000-4000-8000-00000000000a'),
                     'accepting first aid sets first_aid_checked_at and its date');
select pg_temp.check((select identity_checked_at is not null from public.guides where id = '59d10000-0000-4000-8000-00000000000d'),
                     'the pending guide''s ID is synced too (so the admin can approve)');
-- Once a check row exists, clients (the guide, and admins on the website) cannot change that field.
select set_config('request.jwt.claims', '{"sub":"59a00000-0000-4000-8000-00000000000a","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$update public.guides set identity_checked_at = null where id = '59a10000-0000-4000-8000-00000000000a'$q$,
  'guide clears a check recorded in Documents');
select pg_temp.expect_error($q$update public.guides set licence_valid_until = current_date + 900 where id = '59a10000-0000-4000-8000-00000000000a'$q$,
  'guide sets licence_valid_until');
reset role;
select set_config('request.jwt.claims', '{"sub":"59c00000-0000-4000-8000-00000000000c","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.expect_error($q$update public.guides set licence_checked_at = now() - interval '1 day' where id = '59a10000-0000-4000-8000-00000000000a'$q$,
  'admin tick on the website changes a check recorded in Documents');
reset role;
select pg_temp.check((select identity_checked_at is not null and licence_valid_until = current_date + 300
                      from public.guides where id = '59a10000-0000-4000-8000-00000000000a'),
                     'the synced fields are unchanged');
select set_config('request.jwt.claims', '{"sub":"59c00000-0000-4000-8000-00000000000c","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;

-- The WFR check is removed by an admin (for example the certificate was withdrawn).
select public.admin_end_check(
  (select id from public.person_document_checks where document_id = '59e00000-0000-4000-8000-000000000004' and ended_at is null),
  'Test: certificate withdrawn by the issuer');
reset role;

-- The first-aid check expires: its valid-until date passes (moved back by hand inside this test only).
alter table public.person_document_checks disable trigger person_checks_guard;
update public.person_document_checks set valid_until = current_date - 1
where document_id = '59e00000-0000-4000-8000-000000000003';
alter table public.person_document_checks enable trigger person_checks_guard;

-- Accepted checks for the sample guide (e) and the rejected guide (f), and a passport and a business
-- paper for guide A: none of them may ever show publicly.
insert into public.providers (id, owner_id, business_name, base_region)
values ('59f2000a-0000-4000-8000-00000000000a', '59a00000-0000-4000-8000-00000000000a', 'S9 test lodge', 'Arusha');
-- (A passport has no document image (person_documents_no_passport_image): its check has no document.)
insert into public.person_documents (id, user_id, provider_id, kind, path, notice_version, review_state, reviewed_at) values
  ('59e00000-0000-4000-8000-000000000021', '59f0000e-0000-4000-8000-00000000000e', null, 'identity',
   '59f0000e-0000-4000-8000-00000000000e/59e00000-0000-4000-8000-000000000021.webp', 'privacy-2026-11-b', 'accepted', now()),
  ('59e00000-0000-4000-8000-000000000022', '59f0000f-0000-4000-8000-00000000000f', null, 'identity',
   '59f0000f-0000-4000-8000-00000000000f/59e00000-0000-4000-8000-000000000022.webp', 'privacy-2026-11-b', 'accepted', now()),
  ('59e00000-0000-4000-8000-000000000024', '59a00000-0000-4000-8000-00000000000a', '59f2000a-0000-4000-8000-00000000000a', 'business_licence',
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000024.pdf', 'privacy-2026-11-b', 'accepted', now());
insert into public.person_document_checks (user_id, provider_id, kind, document_id, method, valid_until) values
  ('59f0000e-0000-4000-8000-00000000000e', null, 'identity', '59e00000-0000-4000-8000-000000000021', 'nida_card', null),
  ('59f0000f-0000-4000-8000-00000000000f', null, 'identity', '59e00000-0000-4000-8000-000000000022', 'nida_card', null),
  ('59a00000-0000-4000-8000-00000000000a', null, 'passport', null, 'passport_page', current_date + 300),
  ('59a00000-0000-4000-8000-00000000000a', '59f2000a-0000-4000-8000-00000000000a', 'business_licence', '59e00000-0000-4000-8000-000000000024', null, current_date + 300);

-- person_checks_method is null-safe now (fix of 20261122000000 in section 9 of the migration).
select pg_temp.expect_error($q$insert into public.person_document_checks (user_id, kind, method)
  values ('59b00000-0000-4000-8000-00000000000b', 'identity', null)$q$, 'identity check without the nida_card method');
select pg_temp.expect_error($q$insert into public.person_document_checks (user_id, kind, method, valid_until)
  values ('59b00000-0000-4000-8000-00000000000b', 'passport', null, current_date + 300)$q$, 'passport check without the passport_page method');
select pg_temp.expect_error($q$insert into public.person_document_checks (user_id, kind, method, valid_until)
  values ('59b00000-0000-4000-8000-00000000000b', 'first_aid', 'nida_card', current_date + 300)$q$, 'a method on a kind that has none');

-- 3. What the public sees -------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

select pg_temp.check((select count(*) = 4 from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a')),
                     'four current checks: ID, licence, driving licence, course');
select pg_temp.check((select array_agg(kind::text order by kind::text) = '{driving_licence,guide_licence,identity,other}'
                      from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a')),
                     'expired first aid, removed WFR and rejected course are hidden');
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a') where kind = 'first_aid'),
                     'expired check hidden');
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a') where kind = 'wfr'),
                     'removed check hidden');
select pg_temp.check((select title = 'Mountain rescue course' from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a') where kind = 'other'),
                     'course title shown');
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a') where kind <> 'other' and title is not null),
                     'title only for other');
select pg_temp.check((select bool_and(reviewed_on = (now() at time zone 'Africa/Dar_es_Salaam')::date)
                      from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a')),
                     'reviewed date is the day of the check');
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59d10000-0000-4000-8000-00000000000d')),
                     'a guide not approved yet shows nothing');
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59ffffff-0000-4000-8000-000000000000')),
                     'unknown guide shows nothing');
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59f1000e-0000-4000-8000-00000000000e')),
                     'a sample guide shows nothing');
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59f1000f-0000-4000-8000-00000000000f')),
                     'a rejected guide shows nothing');
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a')
                      where kind in ('passport', 'business_licence')),
                     'passport and business checks are never public');
select pg_temp.expect_error($q$select * from public.person_documents limit 1$q$, 'anon reads person_documents');
select pg_temp.expect_error($q$select * from public.person_document_checks limit 1$q$, 'anon reads person_document_checks');
select pg_temp.check((select count(*) = 0 from storage.objects where bucket_id = 'verification' and name like '59a00000-%'),
                     'anon cannot see the files');
reset role;

-- The function returns only kind, title and the date: nothing else from the document row.
select pg_temp.check((select proargnames = '{p_guide_id,kind,title,reviewed_on}'::text[]
                      from pg_proc where oid = 'public.guide_public_checks(uuid)'::regprocedure),
                     'guide_public_checks returns kind, title and date only');
select pg_temp.check((select prosecdef and proconfig @> array['search_path=""']
                      from pg_proc where oid = 'public.guide_public_checks(uuid)'::regprocedure),
                     'guide_public_checks is security definer with an empty search_path');

-- The owner of the pending guide sees their own check (preview of their page).
select set_config('request.jwt.claims', '{"sub":"59d00000-0000-4000-8000-00000000000d","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.check((select count(*) = 1 from public.guide_public_checks('59d10000-0000-4000-8000-00000000000d')),
                     'owner previews their own check');
reset role;

-- 4. Other members cannot read the files or the rows ---------------------------------
select set_config('request.jwt.claims', '{"sub":"59b00000-0000-4000-8000-00000000000b","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.check((select count(*) = 0 from storage.objects where bucket_id = 'verification' and name like '59a00000-%'),
                     'other member cannot see the guide''s files');
select pg_temp.check((select count(*) = 0 from public.person_documents where user_id = '59a00000-0000-4000-8000-00000000000a'),
                     'other member cannot read the guide''s documents');
select pg_temp.check((select count(*) = 0 from public.person_document_checks where user_id = '59a00000-0000-4000-8000-00000000000a'),
                     'other member cannot read the guide''s checks');
select pg_temp.check((select count(*) = 0 from public.guide_private where guide_id = '59a10000-0000-4000-8000-00000000000a'),
                     'other member cannot read guide_private');
select pg_temp.expect_error($q$insert into storage.objects (bucket_id, name, owner_id)
  values ('verification', '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000099.pdf', '59b00000-0000-4000-8000-00000000000b')$q$,
  'other member uploads into the guide''s folder');
select pg_temp.expect_error($q$select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000005', '{D}')$q$,
  'other member sets driving classes');
select pg_temp.check((select count(*) = 4 from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a')),
                     'other member sees the same public checks');
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59d10000-0000-4000-8000-00000000000d')),
                     'another signed-in member gets nothing for a pending guide');
reset role;

-- An admin with a one-step session is refused too.
select set_config('request.jwt.claims', '{"sub":"59c00000-0000-4000-8000-00000000000c","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select public.admin_set_driving_classes('59e00000-0000-4000-8000-000000000005', '{D}')$q$,
  'admin without two-step sign-in sets driving classes');
reset role;

-- 5. The copy script's path rule (postgres, as the script runs) ---------------------------
insert into public.person_documents (user_id, kind, path, notice_version, review_state, copied_from)
values ('59a00000-0000-4000-8000-00000000000a', 'identity', '59a00000-0000-4000-8000-00000000000a/guide-id-1791234567890.jpg',
        'legacy-guide-upload', 'waiting', 'guide_private');
select pg_temp.check((select count(*) = 1 from public.person_documents
                      where user_id = '59a00000-0000-4000-8000-00000000000a' and copied_from = 'guide_private'),
                     'a copied row keeps its old file name');
select pg_temp.expect_error($q$insert into public.person_documents (user_id, kind, path, notice_version, copied_from)
  values ('59a00000-0000-4000-8000-00000000000a', 'identity', '59a00000-0000-4000-8000-00000000000a/anything.jpg',
  'legacy-guide-upload', 'guide_private')$q$, 'a copied row with a name the old sign-up never made');
select pg_temp.expect_error($q$update public.person_documents set copied_from = null
  where user_id = '59a00000-0000-4000-8000-00000000000a' and copied_from = 'guide_private'$q$, 'copied_from cannot change');

-- 6. Badge sync when a check ends: the new check ends and the old field must not bring the badge back.
select set_config('request.jwt.claims', '{"sub":"59c00000-0000-4000-8000-00000000000c","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select public.admin_end_check(
  (select id from public.person_document_checks where document_id = '59e00000-0000-4000-8000-000000000001' and ended_at is null),
  'Test: ID card reported stolen');
reset role;
select pg_temp.check((select identity_checked_at is null and licence_checked_at is not null
                      from public.guides where id = '59a10000-0000-4000-8000-00000000000a'),
                     'ending the ID check clears identity_checked_at (no "ID and licence checked" badge)');
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a') where kind = 'identity'),
                     'ended ID check is not public');
-- A renewal: a newer accepted ID ends the old check and the field follows the new one.
insert into public.person_documents (id, user_id, kind, path, notice_version, review_state, reviewed_at) values
  ('59e00000-0000-4000-8000-000000000031', '59a00000-0000-4000-8000-00000000000a', 'identity',
   '59a00000-0000-4000-8000-00000000000a/59e00000-0000-4000-8000-000000000031.webp', 'privacy-2026-11-b', 'accepted', now());
insert into public.person_document_checks (user_id, kind, document_id, method)
values ('59a00000-0000-4000-8000-00000000000a', 'identity', '59e00000-0000-4000-8000-000000000031', 'nida_card');
select pg_temp.check((select identity_checked_at is not null from public.guides where id = '59a10000-0000-4000-8000-00000000000a'),
                     'a new ID check sets the field again');

-- 7. The copy script, on made-up old sign-up files ---------------------------------------
-- Guide G: an unchecked ID in G's own folder (copied), a licence already checked (not copied), and a
-- first-aid path that points into guide A's folder (not copied). Guide H: an ID path in H's folder
-- whose file belongs to another account (wrong owner, not copied).
insert into storage.objects (bucket_id, name, owner_id) values
  ('verification', '59f00001-0000-4000-8000-000000000001/guide-id-1791234567001.jpg', '59f00001-0000-4000-8000-000000000001'),
  ('verification', '59f00001-0000-4000-8000-000000000001/guide-licence-1791234567002.jpg', '59f00001-0000-4000-8000-000000000001'),
  ('verification', '59a00000-0000-4000-8000-00000000000a/guide-first-aid-1791234567003.jpg', '59a00000-0000-4000-8000-00000000000a'),
  ('verification', '59f00002-0000-4000-8000-000000000002/guide-id-1791234567004.jpg', '59a00000-0000-4000-8000-00000000000a');
insert into public.guide_private (guide_id, id_document_path, license_document_path, first_aid_document_path) values
  ('59f10001-0000-4000-8000-000000000001', 'verification/59f00001-0000-4000-8000-000000000001/guide-id-1791234567001.jpg',
   '59f00001-0000-4000-8000-000000000001/guide-licence-1791234567002.jpg', '59a00000-0000-4000-8000-00000000000a/guide-first-aid-1791234567003.jpg'),
  ('59f10002-0000-4000-8000-000000000002', '59f00002-0000-4000-8000-000000000002/guide-id-1791234567004.jpg', null, null);
update public.guides set licence_checked_at = now() - interval '100 days' where id = '59f10001-0000-4000-8000-000000000001';

select pg_temp.check((select private.copy_legacy_guide_documents() >= 1), 'copy script copies the unchecked file');
select pg_temp.check((select count(*) = 1 from public.person_documents
                      where user_id = '59f00001-0000-4000-8000-000000000001' and copied_from = 'guide_private'),
                     'only the unchecked file in the guide''s own folder is copied');
select pg_temp.check((select kind = 'identity' and review_state = 'waiting' and uploaded_at between now() - interval '1 minute' and now() + interval '1 minute'
                      from public.person_documents where user_id = '59f00001-0000-4000-8000-000000000001' and copied_from = 'guide_private'),
                     'the copy is a waiting ID with uploaded_at = the copy time');
select pg_temp.check((select count(*) = 0 from public.person_documents where path like '%guide-licence-1791234567002%'),
                     'an already-checked document is not copied');
select pg_temp.check((select count(*) = 0 from public.person_documents where path like '%guide-first-aid-1791234567003%'),
                     'a path in another person''s folder is not copied');
select pg_temp.check((select count(*) = 0 from public.person_documents where user_id = '59f00002-0000-4000-8000-000000000002'),
                     'a file with the wrong owner is not copied');
select pg_temp.check((select private.copy_legacy_guide_documents() = 0), 'a second run copies nothing');
set local role anon;
select pg_temp.expect_error($q$select private.copy_legacy_guide_documents()$q$, 'anon runs the copy script');
reset role;

-- The guide withdraws the copied ID: its old guide_private path is cleared (the sweep deletes the file).
select set_config('request.jwt.claims', '{"sub":"59f00001-0000-4000-8000-000000000001","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select public.withdraw_my_document((select id from public.person_documents
                                    where user_id = '59f00001-0000-4000-8000-000000000001' and copied_from = 'guide_private'));
reset role;
select pg_temp.check((select id_document_path is null and license_document_path is not null
                      from public.guide_private where guide_id = '59f10001-0000-4000-8000-000000000001'),
                     'withdrawing a copied row clears its old path only');

select 'all passed' as result;

rollback;
