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

create function pg_temp.expect_error(p_sql text, p_label text, p_message text) returns void language plpgsql as $$
declare
  v_message text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_message = message_text;
  end;
  if v_message is null or v_message <> p_message then
    raise exception 'FAIL: % (got: %)', p_label, coalesce(v_message, 'no error');
  end if;
end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated;
grant execute on function pg_temp.expect_error(text, text, text) to authenticated;

-- Market and rentals switches on for the test (rolled back).
insert into public.site_settings (key, value) values ('feature.marketplace', '{"on": true}'), ('feature.marketplace_rentals', '{"on": true}')
on conflict (key) do update set value = excluded.value;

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

-- Marketplace switches (S13): reports and enquiries about items follow feature.marketplace and, for
-- rentals, feature.marketplace_rentals. Item 2 is a shown sell item, item 4 a shown rental, both of the
-- business f1.
insert into public.listings (id, guide_id, provider_id, category, title, listing_type, status, is_published)
values ('f3f3f3f3-0000-4000-8000-000000000004', null, 'f1f1f1f1-0000-4000-8000-0000000000f1', 'camping', 'RP rental tent', 'rent', 'approved', true);

-- Both on: sell and rental items allowed.
select pg_temp.check(private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000002'), 'both on: a sell item can be reported');
select pg_temp.check(private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000004'), 'both on: a rental can be reported');
select pg_temp.check(private.lead_target_ok(null, 'f1f1f1f1-0000-4000-8000-0000000000f1', 'f3f3f3f3-0000-4000-8000-000000000002'), 'both on: enquiry about a sell item allowed');
select pg_temp.check(private.lead_target_ok(null, 'f1f1f1f1-0000-4000-8000-0000000000f1', 'f3f3f3f3-0000-4000-8000-000000000004'), 'both on: enquiry about a rental allowed');

-- Market on, rentals off: rental refused, sell item allowed.
update public.site_settings set value = '{"on": false}' where key = 'feature.marketplace_rentals';
select pg_temp.check(private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000002'), 'rentals off: a sell item can still be reported');
select pg_temp.check(not private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000004'), 'rentals off: a rental cannot be reported');
select pg_temp.check(private.lead_target_ok(null, 'f1f1f1f1-0000-4000-8000-0000000000f1', 'f3f3f3f3-0000-4000-8000-000000000002'), 'rentals off: enquiry about a sell item allowed');
select pg_temp.check(not private.lead_target_ok(null, 'f1f1f1f1-0000-4000-8000-0000000000f1', 'f3f3f3f3-0000-4000-8000-000000000004'), 'rentals off: enquiry about a rental refused');
select set_config('request.jwt.claims', '{"sub":"e3e3e3e3-0000-4000-8000-0000000000e3","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.check(public.report_content('listing', 'f3f3f3f3-0000-4000-8000-000000000002', 'misleading', null) is not null, 'rentals off: traveller reports a sell item');
select pg_temp.expect_error($q$select public.report_content('listing', 'f3f3f3f3-0000-4000-8000-000000000004', 'misleading', null)$q$,
  'rentals off: report_content refuses a rental', 'report:unknown_subject');
reset role;

-- Market off (rentals on): sell item refused.
update public.site_settings set value = '{"on": true}' where key = 'feature.marketplace_rentals';
update public.site_settings set value = '{"on": false}' where key = 'feature.marketplace';
select pg_temp.check(not private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000002'), 'market off: a sell item cannot be reported');
select pg_temp.check(not private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000004'), 'market off: a rental cannot be reported');
select pg_temp.check(not private.lead_target_ok(null, 'f1f1f1f1-0000-4000-8000-0000000000f1', 'f3f3f3f3-0000-4000-8000-000000000002'), 'market off: enquiry about a sell item refused');
select pg_temp.check(private.lead_target_ok(null, 'f1f1f1f1-0000-4000-8000-0000000000f1', null), 'market off: enquiry to the business without an item still allowed');
set local role authenticated;
select pg_temp.expect_error($q$select public.report_content('listing', 'f3f3f3f3-0000-4000-8000-000000000002', 'spam', null)$q$,
  'market off: report_content refuses a sell item', 'report:unknown_subject');
reset role;

-- Missing switch rows: refused (fail closed). Switches are never deleted in real use, so the guard
-- trigger is turned off just around the deletes (inside this transaction, rolled back with it).
update public.site_settings set value = '{"on": true}' where key = 'feature.marketplace';
alter table public.site_settings disable trigger site_settings_feature_guard;
delete from public.site_settings where key = 'feature.marketplace_rentals';
alter table public.site_settings enable trigger site_settings_feature_guard;
select pg_temp.check(not private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000004'), 'no rentals row: a rental cannot be reported');
select pg_temp.check(not private.lead_target_ok(null, 'f1f1f1f1-0000-4000-8000-0000000000f1', 'f3f3f3f3-0000-4000-8000-000000000004'), 'no rentals row: enquiry about a rental refused');
select pg_temp.check(private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000002'), 'no rentals row: a sell item can still be reported');
alter table public.site_settings disable trigger site_settings_feature_guard;
delete from public.site_settings where key = 'feature.marketplace';
alter table public.site_settings enable trigger site_settings_feature_guard;
select pg_temp.check(not private.report_subject_ok('listing', 'f3f3f3f3-0000-4000-8000-000000000002'), 'no market row: a sell item cannot be reported');
select pg_temp.check(not private.lead_target_ok(null, 'f1f1f1f1-0000-4000-8000-0000000000f1', 'f3f3f3f3-0000-4000-8000-000000000002'), 'no market row: enquiry about a sell item refused');

select 'all passed';
rollback;
