-- Tests for migration 20261203020000_marketplace_listings.sql (slice S12, marketplace data, with the
-- QA and security review fixes of 2026-11-28).
-- Run ONLY on a local or test project, after the migration, in the SQL editor or psql as postgres.
-- Everything runs in one transaction that ends with ROLLBACK: the made-up users, sellers, items,
-- photos and enquiries below never stay. Any failure stops the script with "FAIL: ...".
-- The last line prints "all passed". Inside one transaction now() does not move, so "changed since"
-- is tested with a time before now().

begin;

create function pg_temp.expect_error(p_sql text, p_label text, p_state text default null, p_message text default null)
returns void language plpgsql as $$
declare
  v_ran boolean := false;
  v_state text;
  v_message text;
begin
  begin
    execute p_sql;
    v_ran := true;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
  end;
  if v_ran then
    raise exception 'FAIL: % (should have been refused)', p_label;
  end if;
  if p_state is not null and v_state is distinct from p_state then
    raise exception 'FAIL: % (wrong error %: %)', p_label, v_state, v_message;
  end if;
  if p_message is not null and position(lower(p_message) in lower(v_message)) = 0 then
    raise exception 'FAIL: % (wrong message: %)', p_label, v_message;
  end if;
end $$;

create function pg_temp.check(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then
    raise exception 'FAIL: %', p_label;
  end if;
end $$;

create function pg_temp.put(p_bucket text, p_name text, p_size bigint, p_type text, p_cache text default 'max-age=3600',
                            p_created timestamptz default now()) returns void
language sql as $$
  insert into storage.objects (bucket_id, name, owner_id, metadata, created_at)
  values (p_bucket, p_name, null, jsonb_build_object('size', p_size, 'mimetype', p_type, 'cacheControl', p_cache), p_created);
$$;

grant execute on function pg_temp.expect_error(text, text, text, text) to anon, authenticated, service_role;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;

create temp table t_ids (k text primary key, id uuid, path text, thumb text) on commit drop;
grant all on t_ids to anon, authenticated, service_role;
create temp table t_claim (k text primary key, claim_id uuid) on commit drop;
grant all on t_claim to service_role;

-- Shape (as postgres) ------------------------------------------------------------------------
select pg_temp.check((select is_nullable = 'YES' from information_schema.columns
                      where table_schema = 'public' and table_name = 'listings' and column_name = 'provider_id'), 'provider_id nullable');
select pg_temp.check((select relrowsecurity from pg_class where oid = 'public.listing_variants'::regclass), 'variants have row level security');
select pg_temp.check(not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'listings'
                                 and policyname in ('Anyone reads published listings of approved providers', 'Owners manage own listings')),
                     'F1 policies gone');
select pg_temp.check(not has_column_privilege('anon', 'public.listings', 'review_note', 'select')
                     and not has_column_privilege('authenticated', 'public.listings', 'reviewed_by', 'select')
                     and has_column_privilege('anon', 'public.listings', 'title', 'select'),
                     'review note and reviewer are not readable by clients');
select pg_temp.check(not has_function_privilege('anon', 'public.admin_review_listing(uuid, text, text, timestamptz, uuid[])', 'execute'), 'anon cannot review');
select pg_temp.check(not has_function_privilege('authenticated', 'private.media_published_problem(uuid)', 'execute'), 'published check is internal');
select pg_temp.check(not has_function_privilege('authenticated', 'private.media_sweep_hits()', 'execute'), 'sweep list is internal');
select pg_temp.check((select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc
                      where oid in ('private.listing_seller(uuid, uuid)'::regprocedure, 'private.listing_public(uuid)'::regprocedure,
                                    'public.admin_review_listing(uuid, text, text, timestamptz, uuid[])'::regprocedure,
                                    'public.admin_publish_product_media(uuid)'::regprocedure,
                                    'public.admin_listing_queue(int, uuid)'::regprocedure, 'public.listing_review(uuid)'::regprocedure,
                                    'private.lead_target_ok(uuid, uuid, uuid)'::regprocedure)),
                     'security definer functions have an empty search_path');

-- Backfill (QA M3, security L8): the mapping functions step 2 used, and what it left.
select pg_temp.check(private.listing_legacy_category('curio_shop') = 'curios'
                     and private.listing_legacy_category('gem_shop') = 'jewellery'
                     and private.listing_legacy_category('gear_rental') = 'outdoor_gear'
                     and private.listing_legacy_category('rental') = 'other'
                     and private.listing_legacy_category('lodge') = 'other'
                     and private.listing_legacy_category('village_visit') = 'other'
                     and private.listing_legacy_category('camping') = 'camping', 'old categories mapped');
select pg_temp.check(private.listing_legacy_status('curio_shop', true, false, false) = 'pending'
                     and private.listing_legacy_status('rental', true, false, false) = 'draft'
                     and private.listing_legacy_status('transfer', true, false, false) = 'draft'
                     and private.listing_legacy_status('gem_shop', false, true, false) = 'draft'
                     and private.listing_legacy_status('gem_shop', true, true, false) = 'approved'
                     and private.listing_legacy_status('other', true, false, true) = 'approved',
                     'only published sample and shop items approved; unknown old categories are drafts');
select pg_temp.check(not exists (select 1 from public.listings
                                 where category not in ('outdoor_gear', 'camping', 'clothing', 'curios', 'art', 'jewellery', 'books_maps', 'other')),
                     'no old category left');
select pg_temp.check(not exists (select 1 from public.listings l join public.providers p on p.id = l.provider_id
                                 where p.is_sample and l.is_published and (l.status <> 'approved' or not l.is_sample)),
                     'published sample items stay shown and keep the sample label');

-- Switches on for the test (rolled back).
insert into public.site_settings (key, value) values ('feature.marketplace', '{"on": true}'), ('feature.marketplace_rentals', '{"on": true}')
on conflict (key) do update set value = excluded.value;

-- Made-up accounts: business owner (d1), guide (d2), unapproved guide (d3), admin (d4), traveller (d5)
insert into auth.users (id, email, aud, role, raw_user_meta_data)
values ('d1d1d1d1-0000-4000-8000-0000000000d1', 'mk-shop@example.test', 'authenticated', 'authenticated', '{}'),
       ('d2d2d2d2-0000-4000-8000-0000000000d2', 'mk-guide@example.test', 'authenticated', 'authenticated', '{}'),
       ('d3d3d3d3-0000-4000-8000-0000000000d3', 'mk-pending@example.test', 'authenticated', 'authenticated', '{}'),
       ('d4d4d4d4-0000-4000-8000-0000000000d4', 'mk-admin@example.test', 'authenticated', 'authenticated', '{}'),
       ('d5d5d5d5-0000-4000-8000-0000000000d5', 'mk-traveller@example.test', 'authenticated', 'authenticated', '{}');
update public.profiles set onboarded_at = now()
where id in ('d1d1d1d1-0000-4000-8000-0000000000d1', 'd2d2d2d2-0000-4000-8000-0000000000d2', 'd3d3d3d3-0000-4000-8000-0000000000d3',
             'd4d4d4d4-0000-4000-8000-0000000000d4', 'd5d5d5d5-0000-4000-8000-0000000000d5');
update public.profiles set role = 'admin' where id = 'd4d4d4d4-0000-4000-8000-0000000000d4';

-- Columns as in business_chat_tests.sql (whatsapp_number moved to provider_private in 20261016000300).
insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status)
values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'd1d1d1d1-0000-4000-8000-0000000000d1', 'MK Test Gear', 'Moshi', 'gear_rental', 'approved'),
       ('a0a0a0a0-0000-4000-8000-0000000000a4', 'd4d4d4d4-0000-4000-8000-0000000000d4', 'MK Test Shop', 'Arusha', 'merch', 'approved');
insert into public.guides (id, owner_id, slug, display_name, base_region, verification_status)
values ('b0b0b0b0-0000-4000-8000-0000000000b2', 'd2d2d2d2-0000-4000-8000-0000000000d2', 'mk-test-guide', 'MK Test Guide', 'Arusha', 'approved'),
       ('b0b0b0b0-0000-4000-8000-0000000000b3', 'd3d3d3d3-0000-4000-8000-0000000000d3', 'mk-pending-guide', 'MK Pending Guide', 'Moshi', 'pending');

-- The Shop is the shop_provider setting or a 'merch' business of an admin, not any 'merch' business
-- (security Low 3). a5: a 'merch' business of a non-admin, made by postgres.
insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status)
values ('a0a0a0a0-0000-4000-8000-0000000000a5', 'd1d1d1d1-0000-4000-8000-0000000000d1', 'MK Test Prints', 'Moshi', 'merch', 'approved');
select pg_temp.check(private.provider_is_shop('a0a0a0a0-0000-4000-8000-0000000000a4'), 'admin''s merch business is the Shop');
select pg_temp.check(not private.provider_is_shop('a0a0a0a0-0000-4000-8000-0000000000a5'), 'a non-admin''s merch business is not the Shop');
select pg_temp.check(not private.provider_is_shop('a0a0a0a0-0000-4000-8000-0000000000a1'), 'a gear shop is not the Shop');

-- 1. Business seller ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;

insert into public.listings (id, provider_id, category, title, listing_type, condition, specs, price_tzs, status, is_published,
                             is_sample, review_note, reviewed_by, photos, created_at, updated_at)
values ('c0c0c0c0-0000-4000-8000-000000000001', 'a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', 'MK test tent', 'sell', 'used',
        '[{"key": "Weight", "value": "2.1 kg"}]', 250000, 'approved', true, true, 'self approved', 'd1d1d1d1-0000-4000-8000-0000000000d1',
        array['https://example.test/x.jpg'], '2000-01-01', '2000-01-01');
reset role;
select pg_temp.check((select status = 'pending' and not is_sample and review_note is null and reviewed_by is null and photos = '{}'
                             and reviewed_at is null and created_at = now() and updated_at = now()
                      from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'),
                     'seller cannot approve, label, review, add legacy photos or set dates');
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;

select pg_temp.expect_error($q$insert into public.listings (provider_id, guide_id, category, title)
  values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'b0b0b0b0-0000-4000-8000-0000000000b2', 'camping', 'Two sellers')$q$,
  'two sellers refused', '23514', 'listings_one_seller');
select pg_temp.expect_error($q$insert into public.listings (category, title) values ('camping', 'No seller')$q$,
  'no seller refused', '42501', 'marketplace:not_yours');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title) values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'curio_shop', 'Old category')$q$,
  'category outside the list', '23514', 'listings_category_check');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title, specs) values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', 'Bad specs', '[{"key": "k"}]')$q$,
  'specs without value', '23514');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title, specs) values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', 'Tab specs', jsonb_build_array(jsonb_build_object('key', E'\t\n', 'value', 'x')))$q$,
  'spec key of only tab and line break refused (QA Low 3)', '23514', 'listings_specs_check');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title) values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', E' a\t ')$q$,
  'title of one letter and white space refused', '23514', 'marketplace:text_length');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title) values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', repeat('t', 121))$q$,
  'title over 120 refused', '23514', 'marketplace:text_length');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title, price_per_day_tzs) values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', 'Per day on sale', 1000)$q$,
  'per-day price only for rentals', '23514', 'listings_rent_fields');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title) values ('a0a0a0a0-0000-4000-8000-0000000000a4', 'clothing', 'Shop item')$q$,
  'item on someone else''s seller (the shop) refused', '42501', 'marketplace:not_yours');
select pg_temp.expect_error($q$update public.listings set guide_id = 'b0b0b0b0-0000-4000-8000-0000000000b2', provider_id = null
  where id = 'c0c0c0c0-0000-4000-8000-000000000001'$q$, 'seller cannot be changed', '42501', 'marketplace:not_yours');
select pg_temp.expect_error($q$select review_note from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'$q$,
  'seller cannot read review_note directly', '42501');
reset role;

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check(not exists (select 1 from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'pending item hidden');
reset role;

-- 2. Review ---------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select * from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000001', 'rejected', '', now())$q$,
  'reject needs a note', '22023', 'marketplace:note_needed');
select pg_temp.expect_error($q$select * from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000001', 'approved', null, now() - interval '1 second')$q$,
  'item changed after the admin opened it', '40001', 'marketplace:changed');
select pg_temp.expect_error($q$select * from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000001', 'approved', null, null)$q$,
  'seen time required', '40001', 'marketplace:changed');
select pg_temp.check((select count(*) = 0 from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000001', 'approved', 'Looks fine', now())),
                     'approve without photos returns none');
reset role;
select pg_temp.check((select status = 'approved' and reviewed_at = now() and reviewed_by = 'd4d4d4d4-0000-4000-8000-0000000000d4'
                      from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'approved, with time and reviewer');

-- Only admin_review_listing approves or rejects: a direct update by a two-step admin is refused (security Medium).
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.expect_error($q$update public.listings set status = 'rejected' where id = 'c0c0c0c0-0000-4000-8000-000000000001'$q$,
  'admin cannot reject by a direct update', '42501', 'marketplace:review_only');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title, status) values ('a0a0a0a0-0000-4000-8000-0000000000a4', 'clothing', 'MK shop cap', 'approved')$q$,
  'admin cannot insert an approved item directly', '42501', 'marketplace:review_only');
update public.listings set stock = 7 where id = 'c0c0c0c0-0000-4000-8000-000000000001';
reset role;
select pg_temp.check((select status = 'approved' and stock = 7 from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'),
                     'admin may still edit other fields');
update public.listings set status = 'pending' where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.expect_error($q$update public.listings set status = 'approved' where id = 'c0c0c0c0-0000-4000-8000-000000000001'$q$,
  'admin cannot approve by a direct update', '42501', 'marketplace:review_only');
select count(*) from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000001', 'approved', 'Looks fine', now());
reset role;

-- A one-step admin session is not trusted: the Kwetuly Shop is refused.
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title) values ('a0a0a0a0-0000-4000-8000-0000000000a4', 'clothing', 'Shop item')$q$,
  'Kwetuly Shop refused without two-step admin', '42501', 'marketplace:shop_reserved');
reset role;

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check(exists (select 1 from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'approved item public');
select pg_temp.expect_error($q$select * from public.listing_review('c0c0c0c0-0000-4000-8000-000000000001')$q$, 'anon cannot read the review', '42501');
reset role;

select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.check((select review_status = 'approved' and review_note = 'Looks fine' from public.listing_review('c0c0c0c0-0000-4000-8000-000000000001')),
                     'seller reads the review');
update public.listings set stock = 3 where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select pg_temp.check((select status = 'approved' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'stock change keeps approval');
update public.listings set is_published = false where id = 'c0c0c0c0-0000-4000-8000-000000000001';
update public.listings set is_published = true where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select pg_temp.check((select status = 'approved' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'hiding and showing keep approval');
update public.listings set delivery = true where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select pg_temp.check((select status = 'pending' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'),
                     'delivery is a key field (back to review)');
update public.listings set status = 'approved' where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select pg_temp.check((select status = 'pending' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'seller cannot re-approve');
reset role;

-- Rejected stays rejected until the seller asks again (QA L1).
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select count(*) from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000001', 'rejected', 'Please say what size it is.', now());
reset role;
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
update public.listings set title = 'MK test tent, 2 people' where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select pg_temp.check((select status = 'rejected' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'edit keeps a rejected item rejected');
update public.listings set status = 'pending' where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select pg_temp.check((select status = 'pending' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'seller asks for review again');
reset role;
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select count(*) from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000001', 'approved', null, now());
reset role;

-- 3. Variants ---------------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.listing_variants (listing_id, label, options) values ('c0c0c0c0-0000-4000-8000-000000000001', 'Bad', '{"weight": "1"}')$q$,
  'unknown variant option', '23514', 'listing_variants_options_check');
select pg_temp.check((select status = 'approved' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'refused variant changed nothing');
insert into public.listing_variants (id, listing_id, label, options, created_at)
values ('e0e0e0e0-0000-4000-8000-000000000001', 'c0c0c0c0-0000-4000-8000-000000000001', 'Size 1', '{"size": "1"}', '2000-01-01');
select pg_temp.check((select status = 'pending' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'a new variant sends the item to review');
select pg_temp.check((select created_at = now() from public.listing_variants where id = 'e0e0e0e0-0000-4000-8000-000000000001'), 'variant date set by the server');
reset role;
update public.listings set status = 'approved' where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
update public.listing_variants set stock = 4 where id = 'e0e0e0e0-0000-4000-8000-000000000001';
select pg_temp.check((select status = 'approved' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'variant stock keeps approval');
insert into public.listing_variants (listing_id, label, options)
select 'c0c0c0c0-0000-4000-8000-000000000001', 'Size ' || g, jsonb_build_object('size', g::text) from generate_series(2, 30) g;
select pg_temp.expect_error($q$insert into public.listing_variants (listing_id, label) values ('c0c0c0c0-0000-4000-8000-000000000001', 'One too many')$q$,
  '31st variant refused', '23514', 'marketplace:too_many_variants');
reset role;
select set_config('request.jwt.claims', '{"sub":"d2d2d2d2-0000-4000-8000-0000000000d2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.listing_variants (listing_id, label) values ('c0c0c0c0-0000-4000-8000-000000000001', 'Not mine')$q$,
  'variant on someone else''s item', '42501', 'marketplace:not_yours');
reset role;
-- Kwetuly Shop item (made by postgres): no variants from a one-step admin session either (security L3).
insert into public.listings (id, provider_id, category, title, status, is_published)
values ('c0c0c0c0-0000-4000-8000-000000000005', 'a0a0a0a0-0000-4000-8000-0000000000a4', 'clothing', 'MK shop shirt', 'approved', true);
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.listing_variants (listing_id, label) values ('c0c0c0c0-0000-4000-8000-000000000005', 'Size M')$q$,
  'variant on the Kwetuly Shop refused', '42501', 'marketplace:shop_reserved');
reset role;

-- The Shop's items, variants and photos are deleted only by trusted callers (QA Medium 2).
insert into public.listing_variants (id, listing_id, label) values ('e0e0e0e0-0000-4000-8000-000000000005', 'c0c0c0c0-0000-4000-8000-000000000005', 'Size M');
-- Made by postgres, so consented_at is given here (guard_media fills it only for clients). f05 is still
-- uploading; f06 is a finished photo waiting for review.
insert into public.media (id, owner_id, subject_kind, subject_id, field, path, thumb_path, consent_version, consented_at,
                          state, mime, bytes, width, height, finished_at)
values ('f0f0f0f0-0000-4000-8000-000000000005', 'd4d4d4d4-0000-4000-8000-0000000000d4', 'listing', 'c0c0c0c0-0000-4000-8000-000000000005', 'product',
        'd4d4d4d4-0000-4000-8000-0000000000d4/f0f0f0f0-0000-4000-8000-000000000005.webp',
        'd4d4d4d4-0000-4000-8000-0000000000d4/f0f0f0f0-0000-4000-8000-000000000005-thumb.webp', 'photo-consent-2026-11', now(),
        'uploading', null, null, null, null, null),
       ('f0f0f0f0-0000-4000-8000-000000000006', 'd4d4d4d4-0000-4000-8000-0000000000d4', 'listing', 'c0c0c0c0-0000-4000-8000-000000000005', 'product',
        'd4d4d4d4-0000-4000-8000-0000000000d4/f0f0f0f0-0000-4000-8000-000000000006.webp',
        'd4d4d4d4-0000-4000-8000-0000000000d4/f0f0f0f0-0000-4000-8000-000000000006-thumb.webp', 'photo-consent-2026-11', now(),
        'pending', 'image/webp', 50000, 1600, 1200, now());
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$delete from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000005'$q$,
  'Shop item delete refused', '42501', 'marketplace:shop_reserved');
select pg_temp.expect_error($q$delete from public.listing_variants where id = 'e0e0e0e0-0000-4000-8000-000000000005'$q$,
  'Shop variant delete refused', '42501', 'marketplace:shop_reserved');
select pg_temp.expect_error($q$select * from public.remove_my_media('f0f0f0f0-0000-4000-8000-000000000005')$q$,
  'Shop photo removal refused', '42501', 'marketplace:shop_reserved');
select pg_temp.expect_error($q$select * from public.start_media_upload('product', 'listing', 'c0c0c0c0-0000-4000-8000-000000000005', 'webp', 'photo-consent-2026-11')$q$,
  'Shop photo upload refused (QA re-check 3)', '42501', 'marketplace:shop_reserved');
select pg_temp.expect_error($q$select public.reorder_media('listing', 'c0c0c0c0-0000-4000-8000-000000000005', 'product', array['f0f0f0f0-0000-4000-8000-000000000006']::uuid[])$q$,
  'Shop photo reorder refused (QA re-check 3)', '42501', 'marketplace:shop_reserved');
reset role;
select pg_temp.check(exists (select 1 from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000005')
                     and exists (select 1 from public.listing_variants where id = 'e0e0e0e0-0000-4000-8000-000000000005'),
                     'Shop item and variant kept');

-- An ordinary item with variants is deleted together with them (QA re-check 3).
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
insert into public.listings (id, provider_id, category, title) values ('c0c0c0c0-0000-4000-8000-000000000007', 'a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', 'MK test stove');
insert into public.listing_variants (listing_id, label) values ('c0c0c0c0-0000-4000-8000-000000000007', 'Small'), ('c0c0c0c0-0000-4000-8000-000000000007', 'Large');
delete from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000007';
reset role;
select pg_temp.check(not exists (select 1 from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000007')
                     and not exists (select 1 from public.listing_variants where listing_id = 'c0c0c0c0-0000-4000-8000-000000000007'),
                     'seller deleted an item with its variants');

-- Deleting a variant moves the item's updated_at, not its status (security Low 1).
alter table public.listings disable trigger listings_updated_at;
update public.listings set updated_at = now() - interval '1 day' where id = 'c0c0c0c0-0000-4000-8000-000000000001';
alter table public.listings enable trigger listings_updated_at;
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
delete from public.listing_variants where id = 'e0e0e0e0-0000-4000-8000-000000000001';
reset role;
select pg_temp.check((select updated_at = now() and status = 'pending' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'),
                     'variant delete moved updated_at and kept the status');
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select * from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000001', 'approved', null, now() - interval '12 hours')$q$,
  'review of a version from before the variant delete refused', '40001', 'marketplace:changed');
reset role;
update public.listings set status = 'approved' where id = 'c0c0c0c0-0000-4000-8000-000000000001';

-- Old rows outside the length rules never block hiding or the sample label (QA Low 4). Made as an old row
-- would be: with the item guard switched off for this one insert.
alter table public.listings disable trigger listings_guard;
insert into public.listings (id, provider_id, category, title, status, is_published)
values ('c0c0c0c0-0000-4000-8000-000000000006', 'a0a0a0a0-0000-4000-8000-0000000000a1', 'curios', repeat('o', 130), 'approved', true);
alter table public.listings enable trigger listings_guard;
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
update public.listings set is_published = false where id = 'c0c0c0c0-0000-4000-8000-000000000006';
select pg_temp.expect_error($q$update public.listings set title = repeat('o', 131) where id = 'c0c0c0c0-0000-4000-8000-000000000006'$q$,
  'a new too-long title is still refused', '23514', 'marketplace:text_length');
reset role;
update public.providers set is_sample = true where id = 'a0a0a0a0-0000-4000-8000-0000000000a1';
select pg_temp.check((select is_sample and not is_published and status = 'approved' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000006'),
                     'old long-title row hidden and labelled without errors');
-- Unticking "Sample" sends the business's approved items back to review and clears publish marks
-- (Walter approved 2026-11-28). f01: a pending photo of c01 already marked for publishing (made by postgres).
insert into public.media (id, owner_id, subject_kind, subject_id, field, path, thumb_path, consent_version, consented_at,
                          state, mime, bytes, width, height, finished_at, publish_ok_at)
values ('f0f0f0f0-0000-4000-8000-000000000001', 'd1d1d1d1-0000-4000-8000-0000000000d1', 'listing', 'c0c0c0c0-0000-4000-8000-000000000001', 'product',
        'd1d1d1d1-0000-4000-8000-0000000000d1/f0f0f0f0-0000-4000-8000-000000000001.webp',
        'd1d1d1d1-0000-4000-8000-0000000000d1/f0f0f0f0-0000-4000-8000-000000000001-thumb.webp', 'photo-consent-2026-11', now(),
        'pending', 'image/webp', 50000, 1600, 1200, now(), now());
select pg_temp.check((select status = 'approved' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'c01 approved before unticking');
update public.providers set is_sample = false where id = 'a0a0a0a0-0000-4000-8000-0000000000a1';
select pg_temp.check((select bool_and(status = 'pending' and not is_sample) from public.listings
                      where id in ('c0c0c0c0-0000-4000-8000-000000000001', 'c0c0c0c0-0000-4000-8000-000000000006')),
                     'unticking Sample sends approved items back to pending');
select pg_temp.check((select publish_ok_at is null from public.media where id = 'f0f0f0f0-0000-4000-8000-000000000001'),
                     'unticking Sample clears the publish marks');
-- Going the other way (real to sample) only labels: an approved item stays approved.
update public.listings set status = 'approved' where id = 'c0c0c0c0-0000-4000-8000-000000000001';
update public.providers set is_sample = true where id = 'a0a0a0a0-0000-4000-8000-0000000000a1';
select pg_temp.check((select status = 'approved' and is_sample from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'),
                     'ticking Sample keeps an approved item approved');
-- An owner who is not an admin cannot untick their own Sample box: nothing changes, items stay approved.
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
update public.providers set is_sample = false where id = 'a0a0a0a0-0000-4000-8000-0000000000a1';
reset role;
select pg_temp.check((select is_sample from public.providers where id = 'a0a0a0a0-0000-4000-8000-0000000000a1')
                     and (select status = 'approved' and is_sample from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'),
                     'owner cannot untick Sample; items stay approved');
-- Back to the state the later sections expect (a real business, c01 approved).
update public.providers set is_sample = false where id = 'a0a0a0a0-0000-4000-8000-0000000000a1';
update public.listings set status = 'approved' where id = 'c0c0c0c0-0000-4000-8000-000000000001';
delete from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000006';

-- 4. Guide seller, limits and unapproved sellers --------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d2d2d2d2-0000-4000-8000-0000000000d2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
insert into public.listings (id, guide_id, category, title, listing_type, price_per_day_usd, deposit_note, status, is_published)
values ('c0c0c0c0-0000-4000-8000-000000000002', 'b0b0b0b0-0000-4000-8000-0000000000b2', 'outdoor_gear', 'MK test sleeping bag', 'rent', 12, 'Ask me about a deposit', 'pending', true);
insert into public.listings (guide_id, category, title)
select 'b0b0b0b0-0000-4000-8000-0000000000b2', 'other', 'MK filler ' || g from generate_series(2, 100) g;
select pg_temp.expect_error($q$insert into public.listings (guide_id, category, title) values ('b0b0b0b0-0000-4000-8000-0000000000b2', 'other', 'MK filler 101')$q$,
  '101st item refused', '23514', 'marketplace:too_many');
reset role;

select set_config('request.jwt.claims', '{"sub":"d3d3d3d3-0000-4000-8000-0000000000d3","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.listings (guide_id, category, title) values ('b0b0b0b0-0000-4000-8000-0000000000b3', 'other', 'Unapproved seller')$q$,
  'unapproved seller refused', '42501', 'marketplace:seller_not_approved');
reset role;
-- An approved item, and its variant, of a seller who is not approved are hidden.
insert into public.listings (id, guide_id, category, title, status, is_published)
values ('c0c0c0c0-0000-4000-8000-000000000003', 'b0b0b0b0-0000-4000-8000-0000000000b3', 'books_maps', 'MK test map', 'approved', true);
insert into public.listing_variants (listing_id, label) values ('c0c0c0c0-0000-4000-8000-000000000003', 'MK folded');
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check(not exists (select 1 from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000003'), 'unapproved seller''s item hidden');
select pg_temp.check(not exists (select 1 from public.listing_variants where listing_id = 'c0c0c0c0-0000-4000-8000-000000000003'), 'unapproved seller''s variants hidden');
select pg_temp.check(exists (select 1 from public.listing_variants where listing_id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'variants of a shown item public');
reset role;

-- Rentals switch off: no new rentals.
update public.site_settings set value = '{"on": false}' where key = 'feature.marketplace_rentals';
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title, listing_type) values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', 'MK rent', 'rent')$q$,
  'rentals off', '42501', 'marketplace:rentals_off');
reset role;
update public.site_settings set value = '{"on": true}' where key = 'feature.marketplace_rentals';

-- Marketplace off: only hiding.
update public.site_settings set value = '{"on": false}' where key = 'feature.marketplace';
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$update public.listings set title = 'MK new title' where id = 'c0c0c0c0-0000-4000-8000-000000000001'$q$,
  'edit while switched off', '42501', 'marketplace:switched_off');
update public.listings set is_published = false where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select pg_temp.check((select not is_published from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'hiding works while off');
select pg_temp.expect_error($q$update public.listings set is_published = true where id = 'c0c0c0c0-0000-4000-8000-000000000001'$q$,
  'showing again while off', '42501', 'marketplace:switched_off');
select pg_temp.expect_error($q$select * from public.start_media_upload('product', 'listing', 'c0c0c0c0-0000-4000-8000-000000000001', 'webp', 'photo-consent-2026-11')$q$,
  'no product photo while off', '42501', 'media:switched_off');
reset role;
update public.site_settings set value = '{"on": true}' where key = 'feature.marketplace';
update public.listings set is_published = true where id = 'c0c0c0c0-0000-4000-8000-000000000001';

-- 5. Sample label follows the seller -------------------------------------------------------------------
update public.guides set is_sample = true where id = 'b0b0b0b0-0000-4000-8000-0000000000b2';
select pg_temp.check((select bool_and(is_sample) from public.listings where guide_id = 'b0b0b0b0-0000-4000-8000-0000000000b2'), 'sample label set on all items');
select set_config('request.jwt.claims', '{"sub":"d2d2d2d2-0000-4000-8000-0000000000d2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
update public.listings set is_sample = false, title = 'MK test sleeping bag, warm' where id = 'c0c0c0c0-0000-4000-8000-000000000002';
reset role;
select pg_temp.check((select is_sample from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000002'), 'seller cannot remove the sample label');
-- Unticking a guide's Sample keeps the guide's approved items approved (the review rule is for businesses).
update public.listings set status = 'approved' where id = 'c0c0c0c0-0000-4000-8000-000000000002';
update public.guides set is_sample = false where id = 'b0b0b0b0-0000-4000-8000-0000000000b2';
select pg_temp.check((select status = 'approved' and not is_sample from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000002'),
                     'unticking a guide''s Sample keeps approved items approved');
-- Back to pending: section 6 reviews c02.
update public.listings set status = 'pending' where id = 'c0c0c0c0-0000-4000-8000-000000000002';

-- 6. Product photos and approval of what the admin saw ------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d2d2d2d2-0000-4000-8000-0000000000d2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
insert into t_ids (k, id, path, thumb)
select 'p1', s.id, s.path, s.thumb_path
from public.start_media_upload('product', 'listing', 'c0c0c0c0-0000-4000-8000-000000000002', 'webp', 'photo-consent-2026-11') s;
insert into t_ids (k, id, path, thumb)
select 'p2', s.id, s.path, s.thumb_path
from public.start_media_upload('product', 'listing', 'c0c0c0c0-0000-4000-8000-000000000002', 'webp', 'photo-consent-2026-11') s;
reset role;
select pg_temp.put('media-pending', t.path, 50000, 'image/webp') from t_ids t where t.k in ('p1', 'p2');
select pg_temp.put('media-pending', t.thumb, 9000, 'image/webp') from t_ids t where t.k in ('p1', 'p2');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
insert into t_claim (k, claim_id)
select t.k, (select c.claim_id from public.svc_claim_media(t.id, 'd2d2d2d2-0000-4000-8000-0000000000d2') c) from t_ids t where t.k in ('p1', 'p2');
select pg_temp.check((select bool_and(f.state = 'pending') from t_ids t join t_claim c on c.k = t.k
                      cross join lateral public.svc_finish_media(t.id, 'd2d2d2d2-0000-4000-8000-0000000000d2', c.claim_id, 1600, 1200, '#336699') f),
                     'product photos wait for review');
reset role;
select pg_temp.check((select count(*) = 1 from public.media m join t_ids t on t.id = m.id where t.k in ('p1', 'p2') and m.is_main),
                     'one main photo while pending');

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check(not exists (select 1 from public.media m join t_ids t on t.id = m.id), 'anon cannot read pending product photos');
reset role;

select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.check((select q.pending_photos = 2 and q.seen_updated_at = now() from public.admin_listing_queue(1, 'c0c0c0c0-0000-4000-8000-000000000002') q
                      where q.listing_id = 'c0c0c0c0-0000-4000-8000-000000000002'), 'queue lists the item with its photos');
select pg_temp.expect_error($q$select * from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000002', 'approved', null, now(),
  array['c0c0c0c0-0000-4000-8000-000000000001']::uuid[])$q$, 'photo of another item refused', '23514', 'marketplace:photo_not_pending');
-- Only p2 was seen and approved.
select pg_temp.check((select count(*) = 1 and bool_and(r.media_id = (select id from t_ids where k = 'p2'))
                      from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000002', 'approved', null, now(),
                                                       array[(select id from t_ids where k = 'p2')]) r),
                     'approval returns only the photos the admin saw');
select pg_temp.expect_error($q$select * from public.admin_publish_product_media((select id from t_ids where k = 'p1'))$q$,
  'photo not approved cannot be published', '23514', 'marketplace:photo_not_approved');
select pg_temp.expect_error($q$select * from public.admin_publish_product_media((select id from t_ids where k = 'p2'))$q$,
  'publish refused before the copy', '23514', 'media:file_missing');
reset role;
select pg_temp.check(not private.media_publish_slot((select path from t_ids where k = 'p1')), 'no copy slot for the photo not approved');
select pg_temp.check(private.media_publish_slot((select path from t_ids where k = 'p2')), 'copy slot for the approved photo');
-- A copy that differs from the pending file is refused (security L5), then the right copy.
select pg_temp.put('media', (select path from t_ids where k = 'p2'), 50001, 'image/webp');
select pg_temp.put('media', (select thumb from t_ids where k = 'p2'), 9000, 'image/webp');
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select * from public.admin_publish_product_media((select id from t_ids where k = 'p2'))$q$,
  'copy of another size refused', '23514', 'media:file_changed');
reset role;
update storage.objects set metadata = metadata || '{"size": 50000}' where bucket_id = 'media' and name = (select path from t_ids where k = 'p2');
-- eTag (security Low 2 and L-a): with an MD5 eTag on the pending copy, the public copy must carry the same.
update storage.objects set metadata = metadata || '{"eTag": "\"0123456789abcdef0123456789abcdef\""}'
where bucket_id = 'media-pending' and name = (select path from t_ids where k = 'p2');
update storage.objects set metadata = metadata || '{"eTag": "\"fedcba9876543210fedcba9876543210\""}'
where bucket_id = 'media' and name = (select path from t_ids where k = 'p2');
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select * from public.admin_publish_product_media((select id from t_ids where k = 'p2'))$q$,
  'copy with another MD5 refused', '23514', 'media:file_changed');
reset role;
update storage.objects set metadata = metadata || '{"eTag": "\"fedcba9876543210-2\""}'
where bucket_id = 'media' and name = (select path from t_ids where k = 'p2');
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select * from public.admin_publish_product_media((select id from t_ids where k = 'p2'))$q$,
  'public copy without the MD5 of the pending copy refused (L-a)', '23514', 'media:file_changed');
reset role;
update storage.objects set metadata = metadata || '{"eTag": "\"0123456789ABCDEF0123456789ABCDEF\""}'
where bucket_id = 'media' and name = (select path from t_ids where k = 'p2');
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.check((select bucket = 'media-pending' from public.admin_publish_product_media((select id from t_ids where k = 'p2'))), 'published');
reset role;
select pg_temp.check((select state = 'checked' and is_main from public.media where id = (select id from t_ids where k = 'p2')),
                     'published photo checked and now the main photo');
select pg_temp.check((select state = 'pending' and not is_main from public.media where id = (select id from t_ids where k = 'p1')),
                     'photo not approved stays pending and is not main');

-- The seller cannot make the pending photo main while the item is approved (QA M4).
select set_config('request.jwt.claims', '{"sub":"d2d2d2d2-0000-4000-8000-0000000000d2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select public.reorder_media('listing', 'c0c0c0c0-0000-4000-8000-000000000002', 'product',
                            array[(select id from t_ids where k = 'p1'), (select id from t_ids where k = 'p2')]);
reset role;
select pg_temp.check((select is_main from public.media where id = (select id from t_ids where k = 'p2')), 'main stays the checked photo');
select pg_temp.check((select sort = 0 from public.media where id = (select id from t_ids where k = 'p1')), 'order saved');
select set_config('request.jwt.claims', '{"sub":"d2d2d2d2-0000-4000-8000-0000000000d2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$update public.media set is_main = true where id = (select id from t_ids where k = 'p1')$q$,
  'a pending photo cannot be made main directly (security Low 4)', '23514', 'media:main_not_checked');
reset role;

-- Publish marks: only the photos the admin saw; cleared when the item leaves approved (security Low 5).
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select count(*) from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000002', 'approved', null, now(),
                                                 array[(select id from t_ids where k = 'p1')]);
reset role;
select pg_temp.check((select publish_ok_at is not null from public.media where id = (select id from t_ids where k = 'p1')), 'p1 marked');
select set_config('request.jwt.claims', '{"sub":"d2d2d2d2-0000-4000-8000-0000000000d2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
update public.listings set price_per_day_usd = 13 where id = 'c0c0c0c0-0000-4000-8000-000000000002';
reset role;
select pg_temp.check((select status = 'pending' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000002')
                     and (select publish_ok_at is null from public.media where id = (select id from t_ids where k = 'p1')),
                     'edit sends the item back and clears the publish mark');
-- While the item waits, the seller may choose the pending photo as main (QA re-check Medium 1) ...
select set_config('request.jwt.claims', '{"sub":"d2d2d2d2-0000-4000-8000-0000000000d2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select public.reorder_media('listing', 'c0c0c0c0-0000-4000-8000-000000000002', 'product',
                            array[(select id from t_ids where k = 'p1'), (select id from t_ids where k = 'p2')]);
reset role;
select pg_temp.check((select is_main from public.media where id = (select id from t_ids where k = 'p1')), 'pending photo main while the item waits');
-- ... and approval brings back a checked main photo; p1 was not seen this time, so it gets no mark.
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.check((select count(*) = 0 from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000002', 'approved', null, now())),
                     'approval with no photos seen');
reset role;
select pg_temp.check((select is_main from public.media where id = (select id from t_ids where k = 'p2'))
                     and (select not is_main and publish_ok_at is null from public.media where id = (select id from t_ids where k = 'p1')),
                     'approval makes the checked photo main again');
select pg_temp.check(private.media_path_deletable('media-pending', (select path from t_ids where k = 'p2')), 'pending copy may be deleted');
select pg_temp.check(not private.media_path_deletable('media', (select path from t_ids where k = 'p2')), 'public copy kept');
select pg_temp.check(exists (select 1 from private.media_sweep_hits() s where s.bucket_id = 'media-pending'
                             and s.name = (select path from t_ids where k = 'p2') and s.reason = 'published'), 'sweep lists the pending copy');
-- A copy whose publish step never ran is swept after 24 hours (QA L8).
select pg_temp.put('media', (select path from t_ids where k = 'p1'), 50000, 'image/webp', 'max-age=3600', now() - interval '2 days');
select pg_temp.check(exists (select 1 from private.media_sweep_hits() s where s.bucket_id = 'media'
                             and s.name = (select path from t_ids where k = 'p1') and s.reason = 'unpublished'), 'sweep lists the stray copy');
select pg_temp.check(not exists (select 1 from private.media_sweep_hits() s where s.bucket_id = 'media'
                                 and s.name = (select path from t_ids where k = 'p2')), 'sweep keeps the public copy');
-- With S6 applied (final commit a81b342), its avatar parts stay in the sweep (second file, section E):
-- 'blocked' originals; 'copied_original' once every copy line is over 7 days old, nothing links to the
-- object and the storage address is set; 'blocked' wins; copied originals come last in the list.
-- Without S6 (or with an older S6) the sweep still runs.
do $$
declare
  v_last_other bigint;
  v_first_copied bigint;
begin
  perform 1 from private.media_sweep_hits();
  perform 1 from public.svc_media_sweep_list(10);
  if to_regclass('private.blocked_avatar_objects') is not null then
    insert into storage.objects (bucket_id, name, owner_id, metadata)
    values ('avatars', 'mk-test/blocked-original.webp', null, '{"size": 1000, "mimetype": "image/webp"}');
    execute $x$insert into private.blocked_avatar_objects (name, reason) values ('mk-test/blocked-original.webp', 'removed')$x$;
    if not exists (select 1 from private.media_sweep_hits() s
                   where s.bucket_id = 'avatars' and s.name = 'mk-test/blocked-original.webp' and s.reason = 'blocked') then
      raise exception 'FAIL: the sweep keeps S6''s blocked avatar originals';
    end if;
  end if;
  if to_regclass('private.provider_photo_copies') is not null
     and to_regprocedure('private.avatars_object_linked(text)') is not null
     and to_regprocedure('public.storage_public_url()') is not null
     and exists (select 1 from pg_catalog.pg_attribute a
                 where a.attrelid = to_regclass('private.provider_photo_copies') and a.attname = 'copied_at' and not a.attisdropped) then
    -- Names nothing links to. copied-old: one line, 8 days old. copied-mixed: one old line (a1) and one
    -- 1 day old (a5), so not every copy is over 7 days old. blocked-original: also copied 8 days ago.
    insert into storage.objects (bucket_id, name, owner_id, metadata)
    values ('avatars', 'mk-test/copied-old.webp', null, '{"size": 1000, "mimetype": "image/webp"}'),
           ('avatars', 'mk-test/copied-mixed.webp', null, '{"size": 1000, "mimetype": "image/webp"}');
    execute $x$insert into private.provider_photo_copies (provider_id, position, source_url, object_name, state, copied_at)
      values ('a0a0a0a0-0000-4000-8000-0000000000a1', 1, 'https://example.test/old.webp', 'mk-test/copied-old.webp', 'copied', now() - interval '8 days'),
             ('a0a0a0a0-0000-4000-8000-0000000000a1', 2, 'https://example.test/mixed.webp', 'mk-test/copied-mixed.webp', 'copied', now() - interval '8 days'),
             ('a0a0a0a0-0000-4000-8000-0000000000a5', 1, 'https://example.test/mixed.webp', 'mk-test/copied-mixed.webp', 'copied', now() - interval '1 day')$x$;
    if to_regclass('private.blocked_avatar_objects') is not null then
      execute $x$insert into private.provider_photo_copies (provider_id, position, source_url, object_name, state, copied_at)
        values ('a0a0a0a0-0000-4000-8000-0000000000a1', 3, 'https://example.test/blocked.webp', 'mk-test/blocked-original.webp', 'copied', now() - interval '8 days')$x$;
    end if;
    if public.storage_public_url() is null then
      if exists (select 1 from private.media_sweep_hits() s where s.reason = 'copied_original') then
        raise exception 'FAIL: no copied originals while the storage address is not set';
      end if;
    else
      if not exists (select 1 from private.media_sweep_hits() s
                     where s.bucket_id = 'avatars' and s.name = 'mk-test/copied-old.webp' and s.reason = 'copied_original') then
        raise exception 'FAIL: the sweep keeps S6''s copied originals after 7 days';
      end if;
      if exists (select 1 from private.media_sweep_hits() s where s.bucket_id = 'avatars' and s.name = 'mk-test/copied-mixed.webp') then
        raise exception 'FAIL: an original with a copy younger than 7 days is kept';
      end if;
      if to_regclass('private.blocked_avatar_objects') is not null
         and ((select count(*) from private.media_sweep_hits() s where s.bucket_id = 'avatars' and s.name = 'mk-test/blocked-original.webp') <> 1
              or not exists (select 1 from private.media_sweep_hits() s
                             where s.bucket_id = 'avatars' and s.name = 'mk-test/blocked-original.webp' and s.reason = 'blocked')) then
        raise exception 'FAIL: blocked wins when an original is both blocked and copied';
      end if;
      -- S6's order: copied originals come after every other reason in the list.
      select max(l.n) filter (where l.reason <> 'copied_original'), min(l.n) filter (where l.reason = 'copied_original')
        into v_last_other, v_first_copied
      from public.svc_media_sweep_list(1000) with ordinality as l(bucket_id, name, reason, n);
      if v_last_other > v_first_copied then
        raise exception 'FAIL: copied originals are listed last';
      end if;
    end if;
  end if;
end $$;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check(exists (select 1 from public.media where id = (select id from t_ids where k = 'p2')), 'approved product photo public');
select pg_temp.check(not exists (select 1 from public.media where id = (select id from t_ids where k = 'p1')), 'pending product photo still hidden');
reset role;

-- Hidden sellers (QA L3): guide with a link-only profile, business not available.
update public.guides set visibility = 'link_only' where id = 'b0b0b0b0-0000-4000-8000-0000000000b2';
update public.providers set is_available = false where id = 'a0a0a0a0-0000-4000-8000-0000000000a1';
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check(not exists (select 1 from public.listings where id in ('c0c0c0c0-0000-4000-8000-000000000002', 'c0c0c0c0-0000-4000-8000-000000000001')),
                     'items of hidden sellers not in the market');
select pg_temp.check(not exists (select 1 from public.media where id = (select id from t_ids where k = 'p2')), 'their photos hidden too');
reset role;
update public.guides set visibility = 'public' where id = 'b0b0b0b0-0000-4000-8000-0000000000b2';
update public.providers set is_available = true where id = 'a0a0a0a0-0000-4000-8000-0000000000a1';

-- 7. Enquiries about an item ------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d5d5d5d5-0000-4000-8000-0000000000d5","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
insert into public.leads (guide_id, listing_id, traveler_id, source, traveler_name, message, listing_snapshot)
values ('b0b0b0b0-0000-4000-8000-0000000000b2', 'c0c0c0c0-0000-4000-8000-000000000002', 'd5d5d5d5-0000-4000-8000-0000000000d5',
        'contact_form', 'MK Traveller', 'Is it free in March?', '{"title": "forged"}');
select pg_temp.expect_error($q$insert into public.leads (provider_id, listing_id, traveler_id, source, traveler_name)
  values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'c0c0c0c0-0000-4000-8000-000000000002', 'd5d5d5d5-0000-4000-8000-0000000000d5', 'contact_form', 'MK')$q$,
  'item of another seller refused', '42501');
reset role;
-- Clients have no update policy on leads. To reach the trigger as a signed-in caller, this test adds one
-- for the transaction only (rolled back) (QA re-check Low 1).
create policy "MK test: update own leads" on public.leads for update to authenticated
  using (traveler_id = (select auth.uid())) with check (traveler_id = (select auth.uid()));
select set_config('request.jwt.claims', '{"sub":"d5d5d5d5-0000-4000-8000-0000000000d5","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
update public.leads set listing_snapshot = '{"title": "changed"}', message = 'Is it free in April?'
where traveler_id = 'd5d5d5d5-0000-4000-8000-0000000000d5';
reset role;
select pg_temp.check((select message = 'Is it free in April?' from public.leads where traveler_id = 'd5d5d5d5-0000-4000-8000-0000000000d5'),
                     'the test update reached the row');
drop policy "MK test: update own leads" on public.leads;
select pg_temp.check((select listing_snapshot ->> 'title' = 'MK test sleeping bag, warm' and (listing_snapshot ->> 'price_per_day_usd')::numeric = 13
                      from public.leads where traveler_id = 'd5d5d5d5-0000-4000-8000-0000000000d5'),
                     'title and price recorded by the server; the traveller cannot change them');

update public.listings set is_published = false where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select set_config('request.jwt.claims', '{"sub":"d5d5d5d5-0000-4000-8000-0000000000d5","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.leads (provider_id, listing_id, traveler_id, source, traveler_name)
  values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'c0c0c0c0-0000-4000-8000-000000000001', 'd5d5d5d5-0000-4000-8000-0000000000d5', 'contact_form', 'MK')$q$,
  'hidden item refused', '42501');
reset role;
update public.listings set is_published = true where id = 'c0c0c0c0-0000-4000-8000-000000000001';
update public.site_settings set value = '{"on": false}' where key = 'feature.marketplace';
select set_config('request.jwt.claims', '{"sub":"d5d5d5d5-0000-4000-8000-0000000000d5","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.leads (provider_id, listing_id, traveler_id, source, traveler_name)
  values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'c0c0c0c0-0000-4000-8000-000000000001', 'd5d5d5d5-0000-4000-8000-0000000000d5', 'contact_form', 'MK')$q$,
  'item enquiry refused while the marketplace is off', '42501');
reset role;
update public.site_settings set value = '{"on": true}' where key = 'feature.marketplace';

-- 8. Rejecting returns the public photos for the admin to take down (security L6) -------------------------
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.check((select count(*) = 1 and bool_and(r.media_id = (select id from t_ids where k = 'p2') and r.media_state = 'checked')
                      from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000002', 'rejected', 'Sleeping bags must be washed.', now()) r),
                     'rejection lists the checked photos');
reset role;
select pg_temp.check((select status = 'rejected' and reviewed_by = 'd4d4d4d4-0000-4000-8000-0000000000d4'
                      from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000002'), 'rejected, with reviewer');

select 'all passed' as result;

rollback;
