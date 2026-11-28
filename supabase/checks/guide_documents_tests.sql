-- Tests for migration 20261203010000_guide_documents_public.sql (slice S9, guide documents).
-- Run ONLY on a local or test project, after the migration, in the SQL editor or psql as postgres.
-- Everything runs in one transaction that ends with ROLLBACK: the made-up users, files and rows
-- below never stay. Any failure stops the script with "FAIL: ...". The last line prints "all passed".
-- No real document, name or number is used; every id here is invented. Counts only look at the
-- made-up rows, so the script also works on a project that already has data.
-- Role notes: postgres sets things up; the checks run as anon and authenticated with the rights those
-- roles really have. service_role is not used (it cannot read the private schema).

begin;

-- Helpers -------------------------------------------------------------------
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
       ('59d00000-0000-4000-8000-00000000000d', 's9-pending@example.test', 'authenticated', 'authenticated', '{}');
update public.profiles set onboarded_at = now()
where id in ('59a00000-0000-4000-8000-00000000000a', '59b00000-0000-4000-8000-00000000000b',
             '59c00000-0000-4000-8000-00000000000c', '59d00000-0000-4000-8000-00000000000d');
update public.profiles set role = 'admin' where id = '59c00000-0000-4000-8000-00000000000c';

-- Only columns that exist today (owner_id, slug, display_name, base_region, verification_status).
insert into public.guides (id, owner_id, slug, display_name, base_region, verification_status)
values ('59a10000-0000-4000-8000-00000000000a', '59a00000-0000-4000-8000-00000000000a', 's9-check-guide-a', 'S9 test guide A', 'Arusha', 'approved'),
       ('59d10000-0000-4000-8000-00000000000d', '59d00000-0000-4000-8000-00000000000d', 's9-check-guide-d', 'S9 test guide D', 'Kilimanjaro', 'pending');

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

-- Nothing is checked yet, so nothing is public.
select pg_temp.check((select count(*) = 0 from public.guide_public_checks('59a10000-0000-4000-8000-00000000000a')),
                     'no public checks before review');

-- The old guide_private paths are read-only for the guide: a new path is not kept.
insert into public.guide_private (guide_id, phone)
values ('59a10000-0000-4000-8000-00000000000a', null)
on conflict (guide_id) do nothing;
update public.guide_private set id_document_path = '59a00000-0000-4000-8000-00000000000a/guide-id-1791234567890.jpg'
where guide_id = '59a10000-0000-4000-8000-00000000000a';
select pg_temp.check((select id_document_path is null from public.guide_private where guide_id = '59a10000-0000-4000-8000-00000000000a'),
                     'guide cannot write an old document path');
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

select 'all passed' as result;

rollback;
