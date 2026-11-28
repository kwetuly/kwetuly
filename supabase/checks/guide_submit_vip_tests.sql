-- Tests for migration 20261203010200_guide_submit_and_vip.sql (S8 follow-ups: "Send for checking"
-- time, and VIP hosting closed while feature.service_concierge is off).
-- Run ONLY on a local or test project, after the S9 migrations and this one, as postgres. Everything
-- ends with ROLLBACK. Any failure stops the script with "FAIL: ...". The last line prints "all passed".
-- Every id, name and file here is invented.

begin;

-- expect_error passes on ANY error (refused grant, guard, constraint or a typo). Each statement below
-- is written to fail only for the reason in its label; run it on its own to see the real message.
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

-- A guide waiting for approval (a) and an approved guide (b).
insert into auth.users (id, email, aud, role, raw_user_meta_data)
values ('58a00000-0000-4000-8000-00000000000a', 's8-submit-a@example.test', 'authenticated', 'authenticated', '{}'),
       ('58b00000-0000-4000-8000-00000000000b', 's8-submit-b@example.test', 'authenticated', 'authenticated', '{}');
update public.profiles set onboarded_at = now()
where id in ('58a00000-0000-4000-8000-00000000000a', '58b00000-0000-4000-8000-00000000000b');
insert into public.guides (id, owner_id, slug, display_name, base_region, verification_status, headline, specialties, languages, photo_url)
values ('58a10000-0000-4000-8000-00000000000a', '58a00000-0000-4000-8000-00000000000a', 's8-submit-guide-a', 'S8 test guide A', 'Arusha', 'pending',
        'Kilimanjaro guide', '{mountain}', '{sw,en}', 'https://example.test/a.webp'),
       ('58b10000-0000-4000-8000-00000000000b', '58b00000-0000-4000-8000-00000000000b', 's8-submit-guide-b', 'S8 test guide B', 'Arusha', 'approved',
        'Safari guide', '{safari}', '{sw,en}', 'https://example.test/b.webp');

-- 1. submitted_at cannot be written by the guide ------------------------------------
select set_config('request.jwt.claims', '{"sub":"58a00000-0000-4000-8000-00000000000a","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
insert into public.guide_private (guide_id, phone) values ('58a10000-0000-4000-8000-00000000000a', null);
select pg_temp.expect_error($q$update public.guide_private set submitted_at = now() where guide_id = '58a10000-0000-4000-8000-00000000000a'$q$,
  'guide sets submitted_at directly');
-- Steps 1 to 4 not done yet (no ID, no licence, no trip): refused.
select pg_temp.expect_error($q$select public.submit_guide_for_checking()$q$, 'send for checking before steps 1 to 4');
-- Other fields still save.
update public.guides set headline = 'Kilimanjaro and Meru guide' where id = '58a10000-0000-4000-8000-00000000000a';
select pg_temp.check((select headline = 'Kilimanjaro and Meru guide' from public.guides where id = '58a10000-0000-4000-8000-00000000000a'),
                     'guide still saves other fields');
reset role;
-- Guide B makes their own guide_private row: with submitted_at it is refused.
select set_config('request.jwt.claims', '{"sub":"58b00000-0000-4000-8000-00000000000b","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.guide_private (guide_id, submitted_at) values ('58b10000-0000-4000-8000-00000000000b', now())$q$,
  'own guide_private row inserted with submitted_at');
reset role;

-- 2. Steps 1 to 4 done: ID and licence waiting, one trip sent for checking -------------------
insert into public.person_documents (id, user_id, kind, path, notice_version, stated_valid_until) values
  ('58e00000-0000-4000-8000-000000000001', '58a00000-0000-4000-8000-00000000000a', 'identity',
   '58a00000-0000-4000-8000-00000000000a/58e00000-0000-4000-8000-000000000001.webp', 'privacy-2026-11-b', null),
  ('58e00000-0000-4000-8000-000000000002', '58a00000-0000-4000-8000-00000000000a', 'guide_licence',
   '58a00000-0000-4000-8000-00000000000a/58e00000-0000-4000-8000-000000000002.webp', 'privacy-2026-11-b', current_date + 300);
insert into public.guide_packages (guide_id, kind, title, summary, status)
values ('58a10000-0000-4000-8000-00000000000a', 'day_trip', 'S8 test day trip', 'A made-up trip for this test.', 'pending');

select set_config('request.jwt.claims', '{"sub":"58a00000-0000-4000-8000-00000000000a","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.check((select public.submit_guide_for_checking() is not null), 'send for checking with steps 1 to 4 done');
select pg_temp.check((select submitted_at is not null from public.guide_private where guide_id = '58a10000-0000-4000-8000-00000000000a'),
                     'submitted_at recorded');
select pg_temp.expect_error($q$update public.guide_private set submitted_at = null where guide_id = '58a10000-0000-4000-8000-00000000000a'$q$,
  'guide clears submitted_at');
-- The guide still saves the other step-3 fields on the same row.
update public.guide_private set registration_number = 'TEST-REG' where guide_id = '58a10000-0000-4000-8000-00000000000a';
select pg_temp.check((select registration_number = 'TEST-REG' and submitted_at is not null from public.guide_private
                      where guide_id = '58a10000-0000-4000-8000-00000000000a'),
                     'other guide_private fields still save, submitted_at kept');
reset role;
-- submitted_at is not on guides (so never in a public select).
select pg_temp.check((select count(*) = 0 from information_schema.columns
                      where table_schema = 'public' and table_name = 'guides' and column_name = 'submitted_at'),
                     'submitted_at is not a public guides column');
select set_config('request.jwt.claims', '{"sub":"58a00000-0000-4000-8000-00000000000a","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
reset role;

-- A withdrawn ID no longer counts.
update public.person_documents set review_state = 'withdrawn' where id = '58e00000-0000-4000-8000-000000000001';
select set_config('request.jwt.claims', '{"sub":"58a00000-0000-4000-8000-00000000000a","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select public.submit_guide_for_checking()$q$, 'send for checking after the ID was withdrawn');
reset role;

-- An approved guide cannot send again; anon cannot call it at all.
select set_config('request.jwt.claims', '{"sub":"58b00000-0000-4000-8000-00000000000b","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select public.submit_guide_for_checking()$q$, 'approved guide sends for checking');
reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.expect_error($q$select public.submit_guide_for_checking()$q$, 'anon sends for checking');
reset role;

-- 3. VIP hosting (personal_host) while feature.service_concierge is off --------------------
-- The switch row is made by 20261126000000_feature_switch_admin.sql; switches are only ever updated.
select pg_temp.check((select count(*) = 1 from public.site_settings where key = 'feature.service_concierge'), 'switch row exists');
-- As the SQL editor (no API claims), like an admin changing the switch.
select set_config('request.jwt.claims', '', true);
update public.site_settings set value = '{"on": false}' where key = 'feature.service_concierge';

select set_config('request.jwt.claims', '{"sub":"58b00000-0000-4000-8000-00000000000b","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.guide_packages (guide_id, kind, title, summary, status)
  values ('58b10000-0000-4000-8000-00000000000b', 'personal_host', 'S8 VIP test', 'Made-up VIP test package.', 'pending')$q$,
  'VIP hosting sent for checking while switched off');
-- A draft is fine (nothing is offered yet) ...
insert into public.guide_packages (id, guide_id, kind, title, summary, status)
values ('58f00000-0000-4000-8000-000000000001', '58b10000-0000-4000-8000-00000000000b', 'personal_host', 'S8 VIP draft', 'Made-up VIP test package.', 'draft');
-- ... but moving it out of draft is refused.
select pg_temp.expect_error($q$update public.guide_packages set status = 'pending' where id = '58f00000-0000-4000-8000-000000000001'$q$,
  'VIP draft sent for checking while switched off');
-- Another kind changed to personal_host while pending is refused too.
insert into public.guide_packages (id, guide_id, kind, title, summary, status)
values ('58f00000-0000-4000-8000-000000000002', '58b10000-0000-4000-8000-00000000000b', 'day_trip', 'S8 day trip', 'Made-up VIP test package.', 'pending');
select pg_temp.expect_error($q$update public.guide_packages set kind = 'personal_host' where id = '58f00000-0000-4000-8000-000000000002'$q$,
  'a pending trip turned into VIP hosting while switched off');
reset role;

-- An approved VIP package (made by Kwetuly) can always be hidden by the guide.
insert into public.guide_packages (id, guide_id, kind, title, summary, status)
values ('58f00000-0000-4000-8000-000000000003', '58b10000-0000-4000-8000-00000000000b', 'personal_host', 'S8 VIP live', 'Made-up VIP test package.', 'approved');
select set_config('request.jwt.claims', '{"sub":"58b00000-0000-4000-8000-00000000000b","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
update public.guide_packages set status = 'draft' where id = '58f00000-0000-4000-8000-000000000003';
select pg_temp.check((select status = 'draft' from public.guide_packages where id = '58f00000-0000-4000-8000-000000000003'),
                     'hiding VIP hosting works while switched off');
reset role;

-- Switched on: the same steps work.
select set_config('request.jwt.claims', '', true);
update public.site_settings set value = '{"on": true}' where key = 'feature.service_concierge';
select set_config('request.jwt.claims', '{"sub":"58b00000-0000-4000-8000-00000000000b","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
update public.guide_packages set status = 'pending' where id = '58f00000-0000-4000-8000-000000000001';
select pg_temp.check((select status = 'pending' from public.guide_packages where id = '58f00000-0000-4000-8000-000000000001'),
                     'VIP hosting can be sent for checking while switched on');
reset role;

select 'all passed' as result;

rollback;
