-- Tests for migration 20261203020000_marketplace_listings.sql (slice S12, marketplace data).
-- Run ONLY on a local or test project, after the migration, in the SQL editor or psql as postgres.
-- Everything runs in one transaction that ends with ROLLBACK: the made-up users, sellers, items,
-- photos and enquiries below never stay. Any failure stops the script with "FAIL: ...".
-- The last line prints "all passed".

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

create function pg_temp.put(p_bucket text, p_name text, p_size bigint, p_type text, p_cache text default 'max-age=3600') returns void
language sql as $$
  insert into storage.objects (bucket_id, name, owner_id, metadata)
  values (p_bucket, p_name, null, jsonb_build_object('size', p_size, 'mimetype', p_type, 'cacheControl', p_cache));
$$;

grant execute on function pg_temp.expect_error(text, text, text, text) to anon, authenticated, service_role;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;

create temp table t_ids (k text primary key, id uuid, path text, thumb text) on commit drop;
grant all on t_ids to anon, authenticated, service_role;
create temp table t_claim (claim_id uuid) on commit drop;
grant all on t_claim to service_role;

-- Shape (as postgres) ------------------------------------------------------------------------
select pg_temp.check((select is_nullable = 'YES' from information_schema.columns
                      where table_schema = 'public' and table_name = 'listings' and column_name = 'provider_id'), 'provider_id nullable');
select pg_temp.check((select relrowsecurity from pg_class where oid = 'public.listing_variants'::regclass), 'variants have row level security');
select pg_temp.check(not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'listings'
                                 and policyname in ('Anyone reads published listings of approved providers', 'Owners manage own listings')),
                     'F1 policies gone');
select pg_temp.check(not exists (select 1 from public.listings
                                 where category not in ('outdoor_gear', 'camping', 'clothing', 'curios', 'art', 'jewellery', 'books_maps', 'other')),
                     'existing categories mapped');
select pg_temp.check(not exists (select 1 from public.listings l join public.providers p on p.id = l.provider_id
                                 where p.is_sample and l.is_published and (l.status <> 'approved' or not l.is_sample)),
                     'published sample items stay shown and keep the sample label');
select pg_temp.check(not has_function_privilege('anon', 'public.admin_review_listing(uuid, text, text)', 'execute'), 'anon cannot review');
select pg_temp.check(not has_function_privilege('authenticated', 'private.media_published_problem(uuid)', 'execute'), 'published check is internal');
select pg_temp.check((select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc
                      where oid in ('private.listing_seller(uuid, uuid)'::regprocedure, 'private.listing_public(uuid)'::regprocedure,
                                    'public.admin_review_listing(uuid, text, text)'::regprocedure,
                                    'public.admin_publish_product_media(uuid)'::regprocedure,
                                    'private.lead_target_ok(uuid, uuid, uuid)'::regprocedure)),
                     'security definer functions have an empty search_path');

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

insert into public.providers (id, owner_id, business_name, base_region, whatsapp_number, business_type, verification_status)
values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'd1d1d1d1-0000-4000-8000-0000000000d1', 'MK Test Gear', 'Moshi', '+255700000001', 'gear_rental', 'approved'),
       ('a0a0a0a0-0000-4000-8000-0000000000a4', 'd4d4d4d4-0000-4000-8000-0000000000d4', 'MK Test Shop', 'Arusha', '+255700000004', 'merch', 'approved');
insert into public.guides (id, owner_id, slug, display_name, base_region, verification_status)
values ('b0b0b0b0-0000-4000-8000-0000000000b2', 'd2d2d2d2-0000-4000-8000-0000000000d2', 'mk-test-guide', 'MK Test Guide', 'Arusha', 'approved'),
       ('b0b0b0b0-0000-4000-8000-0000000000b3', 'd3d3d3d3-0000-4000-8000-0000000000d3', 'mk-pending-guide', 'MK Pending Guide', 'Moshi', 'pending');

-- 1. Business seller ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;

insert into public.listings (id, provider_id, category, title, listing_type, condition, specs, price_tzs, status, is_published, is_sample, review_note, photos)
values ('c0c0c0c0-0000-4000-8000-000000000001', 'a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', 'MK test tent', 'sell', 'used',
        '[{"key": "Weight", "value": "2.1 kg"}]', 250000, 'approved', true, true, 'self approved', array['https://example.test/x.jpg']);
select pg_temp.check((select status = 'pending' and not is_sample and review_note is null and photos = '{}' and reviewed_at is null
                      from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'),
                     'seller cannot approve, label, review or add legacy photos');

select pg_temp.expect_error($q$insert into public.listings (provider_id, guide_id, category, title)
  values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'b0b0b0b0-0000-4000-8000-0000000000b2', 'camping', 'Two sellers')$q$,
  'two sellers refused');
select pg_temp.expect_error($q$insert into public.listings (category, title) values ('camping', 'No seller')$q$, 'no seller refused');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title) values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'curio_shop', 'Old category')$q$,
  'category outside the list', '23514');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title, specs) values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', 'Bad specs', '[{"key": "k"}]')$q$,
  'specs without value', '23514');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title, price_per_day_tzs) values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', 'Per day on sale', 1000)$q$,
  'per-day price only for rentals', '23514');
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title) values ('a0a0a0a0-0000-4000-8000-0000000000a4', 'clothing', 'Shop item')$q$,
  'item on someone else''s seller (the shop) refused', '42501');
select pg_temp.expect_error($q$update public.listings set guide_id = 'b0b0b0b0-0000-4000-8000-0000000000b2', provider_id = null
  where id = 'c0c0c0c0-0000-4000-8000-000000000001'$q$, 'seller cannot be changed', '42501');
reset role;

-- Not public while pending.
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check(not exists (select 1 from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'pending item hidden');
reset role;

-- 2. Admin approves; edit sends it back -------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select * from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000001', 'rejected', '')$q$,
  'reject needs a note', '22023');
select count(*) from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000001', 'approved', null);
select pg_temp.check((select status = 'approved' and reviewed_at is not null from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'),
                     'admin approved');
-- The admin cannot add to the Kwetuly Shop with a one-step session either (not trusted).
reset role;
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title) values ('a0a0a0a0-0000-4000-8000-0000000000a4', 'clothing', 'Shop item')$q$,
  'Kwetuly Shop refused without two-step admin', '42501', 'marketplace:shop_reserved');
reset role;

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check(exists (select 1 from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'approved item public');
reset role;

select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
update public.listings set stock = 3 where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select pg_temp.check((select status = 'approved' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'stock change keeps approval');
update public.listings set price_tzs = 1 where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select pg_temp.check((select status = 'pending' and reviewed_at is not null from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'),
                     'price change sends it back to review');
update public.listings set status = 'approved' where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select pg_temp.check((select status = 'pending' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'seller cannot re-approve');
reset role;

-- 3. Variants ---------------------------------------------------------------------------------------
update public.listings set status = 'approved' where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
insert into public.listing_variants (listing_id, label, options)
select 'c0c0c0c0-0000-4000-8000-000000000001', 'Size ' || g, jsonb_build_object('size', g::text) from generate_series(1, 30) g;
select pg_temp.check((select status = 'pending' from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'new variants send the item to review');
select pg_temp.expect_error($q$insert into public.listing_variants (listing_id, label) values ('c0c0c0c0-0000-4000-8000-000000000001', 'One too many')$q$,
  '31st variant refused', '23514', 'too_many_variants');
select pg_temp.expect_error($q$insert into public.listing_variants (listing_id, label, options) values ('c0c0c0c0-0000-4000-8000-000000000001', 'Bad', '{"weight": "1"}')$q$,
  'unknown variant option', '23514');
reset role;
select set_config('request.jwt.claims', '{"sub":"d2d2d2d2-0000-4000-8000-0000000000d2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.listing_variants (listing_id, label) values ('c0c0c0c0-0000-4000-8000-000000000001', 'Not mine')$q$,
  'variant on someone else''s item');
reset role;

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
  'unapproved seller refused', '42501', 'seller_not_approved');
reset role;
-- An approved item of a seller who is no longer approved is hidden.
insert into public.listings (id, guide_id, category, title, status, is_published)
values ('c0c0c0c0-0000-4000-8000-000000000003', 'b0b0b0b0-0000-4000-8000-0000000000b3', 'books_maps', 'MK test map', 'approved', true);
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check(not exists (select 1 from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000003'), 'unapproved seller''s item hidden');
select pg_temp.check(not exists (select 1 from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'pending item hidden again');
reset role;

-- Rentals switch off: no new rentals.
update public.site_settings set value = '{"on": false}' where key = 'feature.marketplace_rentals';
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$insert into public.listings (provider_id, category, title, listing_type) values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'camping', 'MK rent', 'rent')$q$,
  'rentals off', '42501', 'rentals_off');
reset role;
update public.site_settings set value = '{"on": true}' where key = 'feature.marketplace_rentals';

-- Marketplace off: only hiding.
update public.site_settings set value = '{"on": false}' where key = 'feature.marketplace';
select set_config('request.jwt.claims', '{"sub":"d1d1d1d1-0000-4000-8000-0000000000d1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$update public.listings set title = 'MK new title' where id = 'c0c0c0c0-0000-4000-8000-000000000001'$q$,
  'edit while switched off', '42501', 'switched_off');
update public.listings set is_published = false where id = 'c0c0c0c0-0000-4000-8000-000000000001';
select pg_temp.check((select not is_published from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'hiding works while off');
select pg_temp.expect_error($q$select * from public.start_media_upload('product', 'listing', 'c0c0c0c0-0000-4000-8000-000000000001', 'webp', 'photo-consent-2026-11')$q$,
  'no product photo while off', '42501', 'switched_off');
select pg_temp.expect_error($q$update public.listings set is_published = true where id = 'c0c0c0c0-0000-4000-8000-000000000001'$q$,
  'showing again while off', '42501', 'switched_off');
reset role;
select pg_temp.check((select not is_published from public.listings where id = 'c0c0c0c0-0000-4000-8000-000000000001'), 'nothing silently changed');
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
update public.guides set is_sample = false where id = 'b0b0b0b0-0000-4000-8000-0000000000b2';

-- 6. Product photos and approval --------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d2d2d2d2-0000-4000-8000-0000000000d2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
insert into t_ids (k, id, path, thumb)
select 'p1', s.id, s.path, s.thumb_path
from public.start_media_upload('product', 'listing', 'c0c0c0c0-0000-4000-8000-000000000002', 'webp', 'photo-consent-2026-11') s;
reset role;
select pg_temp.put('media-pending', (select path from t_ids where k = 'p1'), 50000, 'image/webp');
select pg_temp.put('media-pending', (select thumb from t_ids where k = 'p1'), 9000, 'image/webp');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
insert into t_claim select c.claim_id from public.svc_claim_media((select id from t_ids where k = 'p1'), 'd2d2d2d2-0000-4000-8000-0000000000d2') c;
select pg_temp.check((select state = 'pending' from public.svc_finish_media((select id from t_ids where k = 'p1'), 'd2d2d2d2-0000-4000-8000-0000000000d2',
                       (select claim_id from t_claim), 1600, 1200, '#336699')), 'guide''s product photo waits for review');
reset role;

select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.check((select count(*) = 1 from public.admin_review_listing('c0c0c0c0-0000-4000-8000-000000000002', 'approved', null) r
                      where r.media_id = (select id from t_ids where k = 'p1')), 'approval lists the pending photo');
select pg_temp.expect_error($q$select * from public.admin_publish_product_media((select id from t_ids where k = 'p1'))$q$,
  'publish refused before the copy', '23514', 'file_missing');
reset role;
select pg_temp.check((select private.media_publish_slot((select path from t_ids where k = 'p1'))), 'admin copy slot open');
select pg_temp.put('media', (select path from t_ids where k = 'p1'), 50000, 'image/webp');
select pg_temp.put('media', (select thumb from t_ids where k = 'p1'), 9000, 'image/webp');
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.check((select bucket = 'media-pending' from public.admin_publish_product_media((select id from t_ids where k = 'p1'))), 'published');
reset role;
select pg_temp.check((select state = 'checked' from public.media where id = (select id from t_ids where k = 'p1')), 'photo checked');
select pg_temp.check(private.media_path_deletable('media-pending', (select path from t_ids where k = 'p1')), 'pending copy may be deleted');
select pg_temp.check(not private.media_path_deletable('media', (select path from t_ids where k = 'p1')), 'public copy kept');
select pg_temp.check(exists (select 1 from public.svc_media_sweep_list(1000) s where s.bucket_id = 'media-pending'
                             and s.name = (select path from t_ids where k = 'p1') and s.reason = 'published'), 'sweep lists the pending copy');

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check(exists (select 1 from public.media where id = (select id from t_ids where k = 'p1')), 'approved product photo public');
reset role;

-- 7. Enquiries about an item ------------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d5d5d5d5-0000-4000-8000-0000000000d5","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
insert into public.leads (guide_id, listing_id, traveler_id, source, traveler_name, message, listing_snapshot)
values ('b0b0b0b0-0000-4000-8000-0000000000b2', 'c0c0c0c0-0000-4000-8000-000000000002', 'd5d5d5d5-0000-4000-8000-0000000000d5',
        'contact_form', 'MK Traveller', 'Is it free in March?', '{"title": "forged"}');
select pg_temp.expect_error($q$insert into public.leads (provider_id, listing_id, traveler_id, source, traveler_name)
  values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'c0c0c0c0-0000-4000-8000-000000000002', 'd5d5d5d5-0000-4000-8000-0000000000d5', 'contact_form', 'MK')$q$,
  'item of another seller refused', '42501');
select pg_temp.expect_error($q$insert into public.leads (provider_id, listing_id, traveler_id, source, traveler_name)
  values ('a0a0a0a0-0000-4000-8000-0000000000a1', 'c0c0c0c0-0000-4000-8000-000000000001', 'd5d5d5d5-0000-4000-8000-0000000000d5', 'contact_form', 'MK')$q$,
  'item not approved refused', '42501');
reset role;
select pg_temp.check((select listing_snapshot ->> 'title' = 'MK test sleeping bag, warm' and (listing_snapshot ->> 'price_per_day_usd')::numeric = 12
                      from public.leads where traveler_id = 'd5d5d5d5-0000-4000-8000-0000000000d5'), 'title and price recorded, not the client''s');

select 'all passed' as result;

rollback;
