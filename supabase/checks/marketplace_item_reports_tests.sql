-- Tests for migration 20261203080000_marketplace_item_reports.sql (slice S13, "Report this item").
-- Run ONLY on a local or test project, after the migration, in the SQL editor or psql as postgres.
-- Everything runs in one transaction that ends with ROLLBACK: the made-up users, sellers and items
-- below never stay. Any failure stops the script with "FAIL: ...". The last line prints "all passed".

begin;

create function pg_temp.check(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'FAIL: %', p_label;
  end if;
end $$;

-- Made-up accounts: business owner (e1), guide (e2), traveller (e3).
insert into auth.users (id, email, aud, role, raw_user_meta_data)
values ('e1e1e1e1-0000-4000-8000-0000000000e1', 'rp-shop@example.test', 'authenticated', 'authenticated', '{}'),
       ('e2e2e2e2-0000-4000-8000-0000000000e2', 'rp-guide@example.test', 'authenticated', 'authenticated', '{}'),
       ('e3e3e3e3-0000-4000-8000-0000000000e3', 'rp-traveller@example.test', 'authenticated', 'authenticated', '{}');
update public.profiles set onboarded_at = now()
where id in ('e1e1e1e1-0000-4000-8000-0000000000e1', 'e2e2e2e2-0000-4000-8000-0000000000e2', 'e3e3e3e3-0000-4000-8000-0000000000e3');

insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status, is_available)
values ('f1f1f1f1-0000-4000-8000-0000000000f1', 'e1e1e1e1-0000-4000-8000-0000000000e1', 'RP Test Gear', 'Moshi', 'gear_rental', 'approved', true);
insert into public.guides (id, owner_id, slug, display_name, base_region, verification_status, visibility)
values ('f2f2f2f2-0000-4000-8000-0000000000f2', 'e2e2e2e2-0000-4000-8000-0000000000e2', 'rp-test-guide', 'RP Test Guide', 'Arusha', 'approved', 'public');

-- As postgres (trusted): one shown guide item, one shown business item, one published but pending item.
insert into public.listings (id, guide_id, provider_id, category, title, status, is_published)
values ('f3f3f3f3-0000-4000-8000-000000000001', 'f2f2f2f2-0000-4000-8000-0000000000f2', null, 'camping', 'RP guide tent', 'approved', true),
       ('f3f3f3f3-0000-4000-8000-000000000002', null, 'f1f1f1f1-0000-4000-8000-0000000000f1', 'camping', 'RP shop stove', 'approved', true),
       ('f3f3f3f3-0000-4000-8000-000000000003', null, 'f1f1f1f1-0000-4000-8000-0000000000f1', 'camping', 'RP pending mat', 'pending', true);

select pg_temp.check(private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000001'), 'a guide''s shown item can be reported');
select pg_temp.check(private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000002'), 'a business''s shown item can be reported');
select pg_temp.check(not private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000003'), 'a pending item cannot be reported');
select pg_temp.check(not private.report_subject_ok('listing', gen_random_uuid()), 'an unknown item cannot be reported');
select pg_temp.check(not has_function_privilege('authenticated', 'private.report_subject_ok(text, uuid)', 'execute'), 'the check stays internal');

-- Through report_content, as the traveller.
select set_config('request.jwt.claims', '{"sub":"e3e3e3e3-0000-4000-8000-0000000000e3","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.check(public.report_content('listing', 'f3f3f3f3-0000-4000-8000-000000000001', 'misleading', null) is not null, 'traveller reports a guide''s item');
reset role;

-- Hidden by the seller: no longer reportable.
update public.listings set is_published = false where id = 'f3f3f3f3-0000-4000-8000-000000000001';
select pg_temp.check(not private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000001'), 'a hidden item cannot be reported');

select 'all passed';
rollback;
