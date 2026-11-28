-- STATUS: NOT APPLIED anywhere. Walter pastes live SQL himself; run it on a test project first, then
-- supabase/checks/marketplace_listings_tests.sql, then the security advisors.
--
-- Slice S12: marketplace data, backend only (design docs/team/design-2026-11-24.md 9.1; brief
-- docs/team/wave2-briefs.md S12; QA and security review fixes 2026-11-28). Categories and limits are
-- mirrored in packages/shared/src/marketplace.ts; marketplace.test.ts compares them with this file.
--
-- Needs (all before this file):
--   20261016000100_guide_packages.sql            public.package_status, guard_guide_package (copied here)
--   20261016001800_onboarded_gate_followup.sql   the leads insert policy re-created below
--   20261025000100_neutral_names_and_shop_identity.sql   Kwetuly Shop identity (site_settings 'shop_provider')
--   20261030000100_order_alerts_to_owner.sql     leads_one_target
--   20261031214101_feature_switches.sql          private.feature_on
--   20261126000000_feature_switch_admin.sql      feature.marketplace, feature.marketplace_rentals (missing = off)
--   20261126000100_media_uploads.sql             public.media and its functions (several re-created below)
--
-- Before applying on live, Walter runs this read-only count (no names) to see what step 2 will do:
--   select l.category, l.is_published, pr.is_sample, pr.business_type = 'merch' as shop,
--          coalesce(pf.role = 'admin', false) as owner_is_admin, count(*)
--   from public.listings l join public.providers pr on pr.id = l.provider_id
--   left join public.profiles pf on pf.id = pr.owner_id
--   group by 1, 2, 3, 4, 5 order by 1, 2, 3, 4, 5;
-- Step 2: curio_shop -> curios, gem_shop -> jewellery, gear_rental -> outdoor_gear (rent); every other old
-- category (rental, lodge, transfer, village_visit...) -> other, as a draft. Only sample items and the
-- Kwetuly Shop stay shown (approved); other published items in a known category wait for review.
--
-- What it does (details at each section): items sold by a business or a guide, with review, variants,
-- product photos and item enquiries. review_note and reviewed_by are not readable by clients (column
-- grants); sellers and admins use public.listing_review(id). Editing a key field of an APPROVED item sends
-- it back to pending; a rejected item stays rejected until the seller sets status 'pending'.
--
-- Approval (admin, two-step session):
--   q. public.admin_listing_queue(): pending items and approved items with pending photos, oldest first,
--      with seen_updated_at to pass back.
--   a. public.admin_review_listing(id, 'approved', note, seen_updated_at, media_ids) refuses
--      'marketplace:changed' when the item or a variant changed after seen_updated_at, marks only
--      media_ids (pending photos of this item) as approved and returns them. Other photos stay pending.
--   b. For each row the admin's server code downloads path and thumb_path from `media-pending` and uploads
--      them under the SAME names to `media` with cacheControl '3600' and the same content type (storage
--      policy "Media: admins publish approved product photos" allows exactly the approved names).
--   c. public.admin_publish_product_media(media_id): both copies in `media` checked (type, size, cache,
--      same size and eTag as the pending copy), photo becomes 'checked' (public); returns the
--      `media-pending` names to delete. A `media` copy whose step c never ran is swept after 24 hours.
--   Reject: admin_review_listing(id, 'rejected', note, seen_updated_at); the note is required. It returns
--   the item's checked (public) photos so the admin can choose to take them down (admin_check_media).
--   A photo added to an approved item waits as 'pending' (not public); the item stays shown.
--
-- For S13 (search; pg_trgm is not enabled and this file does not enable it): listings_search_idx is
--   to_tsvector('simple'::regconfig, title || ' ' || coalesce(brand, '')); queries must use exactly that
--   expression with @@ websearch_to_tsquery('simple', $1). Name columns in selects (review_note is not granted).
--
-- Undo (only before real sellers use it; dropping columns deletes their values): drop the storage policy
--   "Media: admins publish approved product photos"; re-create from 20261126000100 the media functions
--   re-created in section 7 (media_subject_owner, media_subject_public, media_path_deletable,
--   svc_media_sweep_list, remove_my_media, reorder_media, admin_check_media, svc_claim_media); drop every
--   other function, trigger, policy and index this file creates; drop media.publish_ok_at,
--   leads.listing_snapshot and table listing_variants; re-create the leads insert policy from
--   20261016001800 and the two F1 listings policies from 20261012000000; grant select on public.listings
--   to anon, authenticated; drop the section 2 constraints and columns (delete rows with guide_id first)
--   and set provider_id, pillar, region not null again (fill nulls first). Old categories are not restored.

-- ---------------------------------------------------------------------------
-- 1. Pure checks (mirrored in packages/shared/src/marketplace.ts). Lengths count the stored text;
-- a value of only spaces is refused.
-- ---------------------------------------------------------------------------
create or replace function private.listing_specs_ok(p_specs jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_specs is null then true
    when jsonb_typeof(p_specs) <> 'array' then false
    when jsonb_array_length(p_specs) > 20 then false
    else not exists (
      select 1 from jsonb_array_elements(p_specs) e(item)
      where case
        when jsonb_typeof(e.item) <> 'object' then true
        when (select array_agg(k order by k) from jsonb_object_keys(e.item) k) is distinct from array['key', 'value'] then true
        when jsonb_typeof(e.item -> 'key') <> 'string' or jsonb_typeof(e.item -> 'value') <> 'string' then true
        else char_length(e.item ->> 'key') > 40 or btrim(e.item ->> 'key') = ''
          or char_length(e.item ->> 'value') > 120 or btrim(e.item ->> 'value') = ''
      end)
  end;
$$;

create or replace function private.listing_variant_options_ok(p_options jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_options is null then true
    when jsonb_typeof(p_options) <> 'object' then false
    else not exists (
      select 1 from jsonb_each(p_options) e
      where case
        when e.key not in ('size', 'colour') then true
        when jsonb_typeof(e.value) <> 'string' then true
        else char_length(e.value #>> '{}') > 40 or btrim(e.value #>> '{}') = ''
      end)
  end;
$$;

-- Step 2's mapping, as functions so the test checks them directly.
create or replace function private.listing_legacy_category(p_old text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_old = 'curio_shop' then 'curios'
    when p_old = 'gem_shop' then 'jewellery'
    when p_old = 'gear_rental' then 'outdoor_gear'
    when p_old in ('outdoor_gear', 'camping', 'clothing', 'curios', 'art', 'jewellery', 'books_maps') then p_old
    else 'other'
  end;
$$;

create or replace function private.listing_legacy_status(p_old text, p_published boolean, p_sample boolean, p_shop boolean)
returns public.package_status
language sql
immutable
set search_path = ''
as $$
  select (case
    when not coalesce(p_published, false) then 'draft'
    when coalesce(p_sample, false) or coalesce(p_shop, false) then 'approved'
    when private.listing_legacy_category(p_old) <> 'other' then 'pending'
    else 'draft'
  end)::public.package_status;
$$;

revoke execute on function private.listing_specs_ok(jsonb) from public;
revoke execute on function private.listing_variant_options_ok(jsonb) from public;
revoke execute on function private.listing_legacy_category(text) from public, anon, authenticated;
revoke execute on function private.listing_legacy_status(text, boolean, boolean, boolean) from public, anon, authenticated;
-- Check constraints run as the caller.
grant execute on function private.listing_specs_ok(jsonb) to anon, authenticated, service_role;
grant execute on function private.listing_variant_options_ok(jsonb) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Columns and existing rows
-- ---------------------------------------------------------------------------
alter table public.listings
  alter column provider_id drop not null,
  alter column pillar drop not null,
  alter column region drop not null,
  add column guide_id uuid references public.guides (id) on delete cascade,
  add column listing_type text not null default 'sell' check (listing_type in ('sell', 'rent')),
  add column condition text not null default 'new' check (condition in ('new', 'used')),
  add column condition_note text check (char_length(condition_note) <= 300),
  add column brand text check (char_length(brand) <= 60),
  add column specs jsonb not null default '[]'::jsonb check (private.listing_specs_ok(specs)),
  add column stock int check (stock between 0 and 100000),
  add column price_tzs numeric(14, 2) check (price_tzs >= 0),
  add column price_usd numeric(10, 2) check (price_usd >= 0),
  add column price_per_day_tzs numeric(14, 2) check (price_per_day_tzs >= 0),
  add column price_per_day_usd numeric(10, 2) check (price_per_day_usd >= 0),
  add column deposit_note text check (char_length(deposit_note) <= 200),
  add column pickup boolean not null default true,
  add column delivery boolean not null default false,
  add column delivery_note text check (char_length(delivery_note) <= 200),
  add column status public.package_status not null default 'draft',
  add column review_note text check (char_length(review_note) <= 500),
  add column reviewed_at timestamptz,
  add column reviewed_by uuid references public.profiles (id) on delete set null,
  add column is_sample boolean not null default false,
  add column sort_order int not null default 100 check (sort_order between 0 and 1000);

comment on column public.listings.stock is 'null = ask the seller';
comment on column public.listings.deposit_note is 'Text only. Kwetuly holds no deposit.';
comment on column public.listings.photos is 'Legacy (sample items). Product photos are public.media rows (subject listing, field product).';

-- As postgres; the guard below does not exist yet. Old categories were business types.
update public.listings l
set category = private.listing_legacy_category(l.category),
    listing_type = case when l.category = 'gear_rental' then 'rent' else 'sell' end,
    condition = case when l.category = 'gear_rental' then 'used' else 'new' end,
    is_sample = s.is_sample,
    status = private.listing_legacy_status(l.category, l.is_published, s.is_sample, s.is_shop),
    reviewed_at = case when private.listing_legacy_status(l.category, l.is_published, s.is_sample, s.is_shop) = 'approved' then now() end
from (
  select p.id,
         p.is_sample,
         p.business_type = 'merch'
           or exists (select 1 from public.site_settings st
                      where st.key = 'shop_provider'
                        and case when st.value ->> 'provider_id'
                                      ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                 then (st.value ->> 'provider_id')::uuid end = p.id) as is_shop
  from public.providers p
) s
where s.id = l.provider_id;

alter table public.listings
  add constraint listings_one_seller check (num_nonnulls(provider_id, guide_id) = 1),
  add constraint listings_category_check check (category in ('outdoor_gear', 'camping', 'clothing', 'curios', 'art', 'jewellery', 'books_maps', 'other')),
  add constraint listings_rent_fields check (
    listing_type = 'rent' or (price_per_day_tzs is null and price_per_day_usd is null and deposit_note is null));
-- Lengths for new writes; old rows are not checked (NOT VALID).
alter table public.listings
  add constraint listings_title_length check (char_length(title) <= 120 and char_length(btrim(title)) >= 3) not valid,
  add constraint listings_description_length check (char_length(description) <= 4000) not valid,
  add constraint listings_price_note_length check (char_length(price_note) <= 300) not valid;

create index listings_guide_id_idx on public.listings (guide_id) where guide_id is not null;
create index listings_market_idx on public.listings (category, created_at desc) where status = 'approved' and is_published;
create index listings_review_idx on public.listings (status, updated_at) where status = 'pending';
create index listings_search_idx on public.listings
  using gin (to_tsvector('simple'::regconfig, title || ' ' || coalesce(brand, '')));

-- Admin-only review columns are not readable by clients (security review L1).
revoke select on public.listings from anon, authenticated;
grant select (id, provider_id, guide_id, pillar, category, title, description, region, price_from_usd, price_note,
              photos, is_published, created_at, updated_at, listing_type, condition, condition_note, brand, specs,
              stock, price_tzs, price_usd, price_per_day_tzs, price_per_day_usd, deposit_note, pickup, delivery,
              delivery_note, status, reviewed_at, is_sample, sort_order)
  on public.listings to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Seller helpers (security definer, narrow answers)
-- ---------------------------------------------------------------------------
create or replace function private.listing_seller(p_provider uuid, p_guide uuid)
returns table (owner_id uuid, approved boolean, is_sample boolean, is_shop boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select p.owner_id, p.verification_status = 'approved', p.is_sample,
         p.business_type = 'merch'
           or exists (select 1 from public.site_settings s
                      where s.key = 'shop_provider'
                        and case when s.value ->> 'provider_id'
                                      ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                                 then (s.value ->> 'provider_id')::uuid end = p.id)
  from public.providers p
  where p_provider is not null and p.id = p_provider
  union all
  select g.owner_id, g.verification_status = 'approved', g.is_sample, false
  from public.guides g
  where p_provider is null and p_guide is not null and g.id = p_guide;
$$;

-- The seller of an item, plus the item's type and status (for the variant guard).
create or replace function private.listing_item_seller(p_listing uuid)
returns table (owner_id uuid, approved boolean, is_shop boolean, listing_type text, status public.package_status)
language sql
stable
security definer
set search_path = ''
as $$
  select s.owner_id, s.approved, s.is_shop, l.listing_type, l.status
  from public.listings l
  cross join lateral private.listing_seller(l.provider_id, l.guide_id) s
  where l.id = p_listing;
$$;

create or replace function private.listing_is_mine(p_provider uuid, p_guide uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and (
    (p_provider is not null and exists (select 1 from public.providers p where p.id = p_provider and p.owner_id = (select auth.uid())))
    or (p_guide is not null and exists (select 1 from public.guides g where g.id = p_guide and g.owner_id = (select auth.uid()))));
$$;

create or replace function private.listing_owned_by_me(p_listing uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.listings l
    left join public.providers p on p.id = l.provider_id
    left join public.guides g on g.id = l.guide_id
    where l.id = p_listing and (select auth.uid()) is not null
      and coalesce(p.owner_id, g.owner_id) = (select auth.uid()));
$$;

-- A seller shown in the market: approved business marked available, or approved guide with a public profile.
create or replace function private.listing_seller_public(p_provider uuid, p_guide uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    case when p_provider is not null
         then (select p.verification_status = 'approved' and p.is_available from public.providers p where p.id = p_provider)
         else (select g.verification_status = 'approved' and g.visibility = 'public' from public.guides g where g.id = p_guide)
    end, false);
$$;

create or replace function private.listing_public(p_listing uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select l.status = 'approved' and l.is_published and private.listing_seller_public(l.provider_id, l.guide_id)
                   from public.listings l where l.id = p_listing), false);
$$;

create or replace function private.listing_seller_count(p_provider uuid, p_guide uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int from public.listings l
  where (p_provider is not null and l.provider_id = p_provider)
     or (p_provider is null and p_guide is not null and l.guide_id = p_guide);
$$;

revoke execute on function private.listing_seller(uuid, uuid) from public, anon;
revoke execute on function private.listing_item_seller(uuid) from public, anon;
revoke execute on function private.listing_is_mine(uuid, uuid) from public;
revoke execute on function private.listing_owned_by_me(uuid) from public;
revoke execute on function private.listing_seller_public(uuid, uuid) from public;
revoke execute on function private.listing_public(uuid) from public;
revoke execute on function private.listing_seller_count(uuid, uuid) from public, anon;
grant execute on function private.listing_seller(uuid, uuid) to authenticated, service_role;
grant execute on function private.listing_item_seller(uuid) to authenticated;
grant execute on function private.listing_is_mine(uuid, uuid) to anon, authenticated;
grant execute on function private.listing_owned_by_me(uuid) to anon, authenticated;
grant execute on function private.listing_seller_public(uuid, uuid) to anon, authenticated;
grant execute on function private.listing_public(uuid) to anon, authenticated;
grant execute on function private.listing_seller_count(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Guard (copy of public.guard_guide_package plus the marketplace rules). Not security definer:
-- private.is_trusted() sees the real caller. Errors carry 'marketplace:<code>' for the screens.
-- ---------------------------------------------------------------------------
create or replace function private.guard_listing()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_seller record;
begin
  select s.owner_id, s.approved, s.is_sample, s.is_shop into v_seller
  from private.listing_seller(new.provider_id, new.guide_id) s;

  if private.is_trusted() then
    new.is_sample := coalesce(v_seller.is_sample, false);
    if new.status in ('approved', 'rejected') and (tg_op = 'INSERT' or new.status is distinct from old.status) then
      new.reviewed_at := now();
      new.reviewed_by := (select auth.uid());
    end if;
    return new;
  end if;

  -- While the marketplace is off, sellers may only hide an item.
  if not private.feature_on('marketplace') then
    if tg_op = 'INSERT' or new.is_published
       or (to_jsonb(new) - array['is_published', 'updated_at']) is distinct from (to_jsonb(old) - array['is_published', 'updated_at']) then
      raise exception 'marketplace:switched_off' using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and (new.provider_id is distinct from old.provider_id or new.guide_id is distinct from old.guide_id) then
    raise exception 'marketplace:not_yours' using errcode = '42501';
  end if;
  if v_seller.owner_id is null or v_seller.owner_id is distinct from (select auth.uid()) then
    raise exception 'marketplace:not_yours' using errcode = '42501';
  end if;
  if coalesce(v_seller.is_shop, false) then
    raise exception 'marketplace:shop_reserved' using errcode = '42501',
      hint = 'Only Kwetuly adds items to the Kwetuly Shop.';
  end if;
  if new.listing_type = 'rent' and (tg_op = 'INSERT' or old.listing_type <> 'rent')
     and not private.feature_on('marketplace_rentals') then
    raise exception 'marketplace:rentals_off' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if not coalesce(v_seller.approved, false) or not (select private.is_onboarded()) then
      raise exception 'marketplace:seller_not_approved' using errcode = '42501';
    end if;
    perform pg_advisory_xact_lock(hashtext('listings-seller:' || coalesce(new.provider_id, new.guide_id)::text));
    if private.listing_seller_count(new.provider_id, new.guide_id) >= 100 then
      raise exception 'marketplace:too_many' using errcode = '23514';
    end if;
    if new.status not in ('draft', 'pending') then
      new.status := 'pending';
    end if;
    new.review_note := null;
    new.reviewed_at := null;
    new.reviewed_by := null;
    new.photos := '{}';
    new.is_sample := coalesce(v_seller.is_sample, false);
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;

  new.review_note := old.review_note;
  new.reviewed_at := old.reviewed_at;
  new.reviewed_by := old.reviewed_by;
  new.photos := old.photos;
  new.is_sample := old.is_sample;
  new.created_at := old.created_at;
  if new.status not in ('draft', 'pending') then
    new.status := old.status;
  end if;
  -- Only an approved item goes back to review by itself; a rejected one waits for the seller.
  if new.status = 'approved' and old.status = 'approved'
     and (new.title, new.description, new.category, new.pillar, new.region, new.listing_type, new.condition,
          new.condition_note, new.brand, new.specs, new.price_tzs, new.price_usd, new.price_per_day_tzs,
          new.price_per_day_usd, new.deposit_note, new.pickup, new.delivery, new.delivery_note,
          new.price_from_usd, new.price_note)
     is distinct from
         (old.title, old.description, old.category, old.pillar, old.region, old.listing_type, old.condition,
          old.condition_note, old.brand, old.specs, old.price_tzs, old.price_usd, old.price_per_day_tzs,
          old.price_per_day_usd, old.deposit_note, old.pickup, old.delivery, old.delivery_note,
          old.price_from_usd, old.price_note) then
    new.status := 'pending';
  end if;
  if new.status = 'pending' and old.status <> 'pending' and not coalesce(v_seller.approved, false) then
    raise exception 'marketplace:seller_not_approved' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_listing() from public, anon, authenticated;

create trigger listings_guard
  before insert or update on public.listings
  for each row execute function private.guard_listing();

-- The sample label follows the seller (only admins change a seller's is_sample).
create or replace function private.listing_sample_follow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'providers' then
    update public.listings l set is_sample = new.is_sample where l.provider_id = new.id and l.is_sample is distinct from new.is_sample;
  else
    update public.listings l set is_sample = new.is_sample where l.guide_id = new.id and l.is_sample is distinct from new.is_sample;
  end if;
  return null;
end;
$$;

revoke execute on function private.listing_sample_follow() from public, anon, authenticated;

create trigger providers_listing_sample
  after update of is_sample on public.providers
  for each row when (new.is_sample is distinct from old.is_sample)
  execute function private.listing_sample_follow();
create trigger guides_listing_sample
  after update of is_sample on public.guides
  for each row when (new.is_sample is distinct from old.is_sample)
  execute function private.listing_sample_follow();

-- ---------------------------------------------------------------------------
-- 5. Policies (replace F1)
-- ---------------------------------------------------------------------------
drop policy "Anyone reads published listings of approved providers" on public.listings;
drop policy "Owners manage own listings" on public.listings;

create policy "Anyone reads shown items of approved sellers" on public.listings
  for select to anon, authenticated
  using (status = 'approved' and is_published and (select private.listing_seller_public(provider_id, guide_id)));
create policy "Sellers read their items" on public.listings
  for select to authenticated
  using ((select private.listing_is_mine(provider_id, guide_id)));
create policy "Admins read all items" on public.listings
  for select to authenticated
  using ((select private.is_admin()));
create policy "Sellers add items" on public.listings
  for insert to authenticated
  with check ((select private.listing_is_mine(provider_id, guide_id)) or (select private.is_admin()));
create policy "Sellers and admins change items" on public.listings
  for update to authenticated
  using ((select private.listing_is_mine(provider_id, guide_id)) or (select private.is_admin()))
  with check ((select private.listing_is_mine(provider_id, guide_id)) or (select private.is_admin()));
create policy "Sellers and admins delete items" on public.listings
  for delete to authenticated
  using ((select private.listing_is_mine(provider_id, guide_id)) or (select private.is_admin()));

-- Review status and note for the seller and admins (the note is not in the column grants).
create or replace function public.listing_review(p_id uuid)
returns table (review_status public.package_status, review_note text, reviewed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not (private.listing_owned_by_me(p_id) or (select private.is_admin())) then
    raise exception 'marketplace:not_yours' using errcode = '42501';
  end if;
  return query select l.status, l.review_note, l.reviewed_at from public.listings l where l.id = p_id;
end;
$$;

revoke all on function public.listing_review(uuid) from public, anon;
grant execute on function public.listing_review(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Variants (at most 30 per item)
-- ---------------------------------------------------------------------------
create table public.listing_variants (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings (id) on delete cascade,
  label text not null check (char_length(label) <= 60 and btrim(label) <> ''),
  options jsonb not null default '{}'::jsonb check (private.listing_variant_options_ok(options)),
  stock int check (stock between 0 and 100000),
  price_tzs numeric(14, 2) check (price_tzs >= 0),
  price_usd numeric(10, 2) check (price_usd >= 0),
  sort_order int not null default 0 check (sort_order between 0 and 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index listing_variants_listing_idx on public.listing_variants (listing_id, sort_order);

create trigger listing_variants_updated_at
  before update on public.listing_variants
  for each row execute function public.set_updated_at();

-- Not security definer. Same seller rules as the item. A new variant, or a changed label, options or
-- price, sends an approved item back to review (stock and order do not).
create or replace function private.guard_listing_variant()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_listing uuid;
  v record;
begin
  if private.is_trusted() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  v_listing := case when tg_op = 'DELETE' then old.listing_id else new.listing_id end;
  if not private.listing_owned_by_me(v_listing) then
    raise exception 'marketplace:not_yours' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if not private.feature_on('marketplace') then
    raise exception 'marketplace:switched_off' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.listing_id <> old.listing_id then
    raise exception 'marketplace:not_yours' using errcode = '42501';
  end if;
  select s.approved, s.is_shop, s.listing_type, s.status into v from private.listing_item_seller(new.listing_id) s;
  if coalesce(v.is_shop, false) then
    raise exception 'marketplace:shop_reserved' using errcode = '42501';
  end if;
  if not coalesce(v.approved, false) then
    raise exception 'marketplace:seller_not_approved' using errcode = '42501';
  end if;
  if v.listing_type = 'rent' and not private.feature_on('marketplace_rentals') then
    raise exception 'marketplace:rentals_off' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('listing-variants:' || new.listing_id::text));
    if (select count(*) from public.listing_variants lv where lv.listing_id = new.listing_id) >= 30 then
      raise exception 'marketplace:too_many_variants' using errcode = '23514';
    end if;
    new.created_at := now();
    new.updated_at := now();
  else
    new.created_at := old.created_at;
  end if;
  if v.status = 'approved'
     and (tg_op = 'INSERT'
          or (new.label, new.options, new.price_tzs, new.price_usd) is distinct from (old.label, old.options, old.price_tzs, old.price_usd)) then
    update public.listings l set status = 'pending' where l.id = new.listing_id and l.status = 'approved';
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_listing_variant() from public, anon, authenticated;

create trigger listing_variants_guard
  before insert or update or delete on public.listing_variants
  for each row execute function private.guard_listing_variant();

alter table public.listing_variants enable row level security;

create policy "Anyone reads variants of shown items" on public.listing_variants
  for select to anon, authenticated
  using ((select private.listing_public(listing_id)) or (select private.listing_owned_by_me(listing_id)) or (select private.is_admin()));
create policy "Sellers and admins add variants" on public.listing_variants
  for insert to authenticated
  with check ((select private.listing_owned_by_me(listing_id)) or (select private.is_admin()));
create policy "Sellers and admins change variants" on public.listing_variants
  for update to authenticated
  using ((select private.listing_owned_by_me(listing_id)) or (select private.is_admin()))
  with check ((select private.listing_owned_by_me(listing_id)) or (select private.is_admin()));
create policy "Sellers and admins delete variants" on public.listing_variants
  for delete to authenticated
  using ((select private.listing_owned_by_me(listing_id)) or (select private.is_admin()));

-- ---------------------------------------------------------------------------
-- 7. Product photos (media). Re-created from 20261126000100 with the changes marked S12.
-- ---------------------------------------------------------------------------
-- S12: the photos the admin approved for publishing (set only by admin_review_listing).
alter table public.media add column publish_ok_at timestamptz;
create index media_product_pending_idx on public.media (subject_id) where field = 'product' and state = 'pending';

-- S12: guide sellers.
create or replace function private.media_subject_owner(p_kind public.media_subject_kind, p_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case p_kind
    when 'guide' then (select g.owner_id from public.guides g where g.id = p_id)
    when 'provider' then (select p.owner_id from public.providers p where p.id = p_id)
    when 'listing' then (select coalesce(p.owner_id, g.owner_id) from public.listings l
                         left join public.providers p on p.id = l.provider_id
                         left join public.guides g on g.id = l.guide_id
                         where l.id = p_id)
  end;
$$;

-- S12: a product is public when the item is shown (private.listing_public).
create or replace function private.media_subject_public(p_kind public.media_subject_kind, p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(case p_kind
    when 'guide' then (select g.verification_status = 'approved' from public.guides g where g.id = p_id)
    when 'provider' then (select p.verification_status = 'approved' from public.providers p where p.id = p_id)
    when 'listing' then private.listing_public(p_id)
  end, false);
$$;

-- S12: where a photo's files are now. Approved product photos ('checked') are in the public bucket.
create or replace function private.media_row_bucket(p_field public.media_field, p_state public.media_state)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_field = 'product' and p_state in ('live', 'checked') then 'media'
              else private.media_field_bucket(p_field) end;
$$;

revoke execute on function private.media_row_bucket(public.media_field, public.media_state) from public;
grant execute on function private.media_row_bucket(public.media_field, public.media_state) to authenticated;

create or replace function private.media_path_deletable(p_bucket text, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_bucket = 'media-staging' then not exists (
      select 1 from public.media m
      where (m.path = p_name or m.thumb_path = p_name)
        and m.state = 'uploading' and m.finishing_until > now())
    else not exists (
      select 1 from public.media m
      where (m.path = p_name or m.thumb_path = p_name)
        and private.media_row_bucket(m.field, m.state) = p_bucket
        and m.state not in ('uploading', 'removed'))
  end;
$$;

-- S12: main photo. For a product of an approved item with checked photos, only a checked photo can be
-- main; p_preferred wins when allowed. Security invoker (owners change only their own rows).
create or replace function private.media_pick_main(p_kind public.media_subject_kind, p_subject uuid,
                                                   p_field public.media_field, p_preferred uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_checked_only boolean;
  v_main uuid;
begin
  v_checked_only := p_field = 'product'
    and exists (select 1 from public.listings l where l.id = p_subject and l.status = 'approved')
    and exists (select 1 from public.media n where n.subject_kind = p_kind and n.subject_id = p_subject
                  and n.field = p_field and n.state = 'checked');
  select n.id into v_main from public.media n
  where n.subject_kind = p_kind and n.subject_id = p_subject and n.field = p_field
    and n.state not in ('uploading', 'removed') and (not v_checked_only or n.state = 'checked')
  order by (n.id = p_preferred) desc, n.sort, n.id
  limit 1;
  if v_main is null then
    return;
  end if;
  update public.media m set is_main = false
  where m.subject_kind = p_kind and m.subject_id = p_subject and m.field = p_field and m.is_main and m.id <> v_main;
  update public.media m set is_main = true where m.id = v_main and not m.is_main;
end;
$$;

revoke execute on function private.media_pick_main(public.media_subject_kind, uuid, public.media_field, uuid) from public, anon;
grant execute on function private.media_pick_main(public.media_subject_kind, uuid, public.media_field, uuid) to authenticated;

-- S12: main photo through private.media_pick_main.
create or replace function public.reorder_media(
  p_subject_kind public.media_subject_kind,
  p_subject_id uuid,
  p_field public.media_field,
  p_ids uuid[]
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_have uuid[];
begin
  if private.media_subject_owner(p_subject_kind, p_subject_id) is distinct from (select auth.uid()) then
    raise exception 'media:not_yours' using errcode = '42501';
  end if;
  select coalesce(array_agg(m.id order by m.id), '{}') into v_have from public.media m
  where m.subject_kind = p_subject_kind and m.subject_id = p_subject_id and m.field = p_field
    and m.state not in ('uploading', 'removed');
  if cardinality(v_have) = 0 or coalesce(cardinality(p_ids), 0) <> cardinality(v_have)
     or (select array_agg(x order by x) from unnest(p_ids) x) <> v_have then
    raise exception 'media:not_yours' using errcode = '22023';
  end if;
  update public.media m
  set sort = o.ord - 1
  from unnest(p_ids) with ordinality as o(mid, ord)
  where m.id = o.mid;
  perform private.media_pick_main(p_subject_kind, p_subject_id, p_field, p_ids[1]);
end;
$$;

revoke all on function public.reorder_media(public.media_subject_kind, uuid, public.media_field, uuid[]) from public, anon;
grant execute on function public.reorder_media(public.media_subject_kind, uuid, public.media_field, uuid[]) to authenticated;

-- S12: next main photo through private.media_pick_main; returns the bucket the files are in now.
create or replace function public.remove_my_media(p_id uuid)
returns table (bucket text, staging text, paths text[])
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_kind public.media_subject_kind;
  v_subject uuid;
  v_field public.media_field;
  v_state public.media_state;
  v_main boolean;
  v_path text;
  v_thumb text;
begin
  if not private.media_is_mine(p_id) then
    raise exception 'media:not_yours' using errcode = '42501';
  end if;
  select m.subject_kind, m.subject_id, m.field, m.state, m.is_main, m.path, m.thumb_path
    into v_kind, v_subject, v_field, v_state, v_main, v_path, v_thumb
  from public.media m where m.id = p_id;
  if not found then
    raise exception 'media:not_yours' using errcode = '42501';
  end if;
  if v_state <> 'removed' then
    update public.media m set state = 'removed', removed_reason = 'owner' where m.id = p_id;
    if v_main then
      perform private.media_pick_main(v_kind, v_subject, v_field, null);
    end if;
  end if;
  return query select private.media_row_bucket(v_field, v_state), 'media-staging'::text, array[v_path, v_thumb];
end;
$$;

revoke all on function public.remove_my_media(uuid) from public, anon;
grant execute on function public.remove_my_media(uuid) to authenticated;

-- S12: product photos only while the marketplace is on (also for direct inserts).
create or replace function private.guard_media_product()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.field = 'product' and current_user in ('anon', 'authenticated') then
    if not private.feature_on('marketplace') then
      raise exception 'media:switched_off' using errcode = '42501';
    end if;
    new.publish_ok_at := null;
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_media_product() from public, anon, authenticated;

create trigger media_guard_product
  before insert on public.media
  for each row execute function private.guard_media_product();

-- S12: product photos need the marketplace on and the caller still owning the item.
create or replace function public.svc_claim_media(p_id uuid, p_user uuid)
returns table (claimed boolean, claim_id uuid, state public.media_state, field public.media_field, path text, thumb_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.media;
  v_claim uuid := gen_random_uuid();
begin
  select * into r from public.media m where m.id = p_id for update;
  if not found or r.owner_id <> p_user then
    raise exception 'media:not_yours' using errcode = '42501';
  end if;
  if r.state <> 'uploading' then
    return query select false, null::uuid, r.state, r.field, r.path, r.thumb_path;
    return;
  end if;
  if r.field in ('cover', 'gallery') and not private.feature_on('cover_gallery') then
    raise exception 'media:switched_off' using errcode = '42501';
  end if;
  if r.field = 'product' then
    if not private.feature_on('marketplace') then
      raise exception 'media:switched_off' using errcode = '42501';
    end if;
    if private.media_subject_owner(r.subject_kind, r.subject_id) is distinct from r.owner_id then
      raise exception 'media:not_yours' using errcode = '42501';
    end if;
  end if;
  if r.finishing_until > now() then
    raise exception 'media:busy' using errcode = '23514';
  end if;
  update public.media m set finishing_until = now() + interval '5 minutes', finishing_claim = v_claim where m.id = p_id;
  return query select true, v_claim, r.state, r.field, r.path, r.thumb_path;
end;
$$;

revoke all on function public.svc_claim_media(uuid, uuid) from public, anon, authenticated;
grant execute on function public.svc_claim_media(uuid, uuid) to service_role;

-- S12: removal returns the bucket the files are in now.
create or replace function public.admin_check_media(p_id uuid, p_decision text, p_reason text default 'admin')
returns table (bucket text, paths text[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.media;
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into r from public.media m where m.id = p_id for update;
  if not found or r.state in ('uploading', 'removed') then
    raise exception 'This photo cannot be checked now' using errcode = '23514';
  end if;
  if p_decision = 'checked' then
    if r.field = 'product' then
      raise exception 'Product photos are approved with the product' using errcode = '23514';
    end if;
    update public.media m set state = 'checked', checked_at = now(), checked_by = (select auth.uid()) where m.id = p_id;
    return query select private.media_field_bucket(r.field), '{}'::text[];
  elsif p_decision = 'removed' and p_reason in ('admin', 'report') then
    update public.media m set state = 'removed', removed_reason = p_reason, checked_at = now(), checked_by = (select auth.uid())
    where m.id = p_id;
    if r.is_main then
      perform private.media_pick_main(r.subject_kind, r.subject_id, r.field, null);
    end if;
    return query select private.media_row_bucket(r.field, r.state), array[r.path, r.thumb_path];
  else
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.admin_check_media(uuid, text, text) from public, anon;
grant execute on function public.admin_check_media(uuid, text, text) to authenticated;

-- S12: every file to delete, without a limit (the test reads it directly). As in 20261126000100, plus
-- 'published': the media-pending copy of an approved product photo; 'unpublished': a copy in `media` of
-- a still pending product photo after 24 hours (step c never ran). Named buckets follow media_row_bucket.
create or replace function private.media_sweep_hits()
returns table (bucket_id text, name text, reason text)
language sql
stable
security definer
set search_path = ''
as $$
  with objs as (
    select o.bucket_id, o.name, o.created_at, (storage.foldername(o.name))[1] as folder
    from storage.objects o
    where o.bucket_id in ('media', 'media-pending', 'media-staging')
  ),
  named as (
    select m.path as name, m.state, m.field, private.media_row_bucket(m.field, m.state) as bucket_id from public.media m
    union all
    select m.thumb_path, m.state, m.field, private.media_row_bucket(m.field, m.state) from public.media m
  ),
  hits as (
    select o.bucket_id, o.name, 'no_account'::text as reason
    from objs o
    where not exists (select 1 from public.profiles p where p.id::text = o.folder)
    union all
    select o.bucket_id, o.name, 'removed'
    from objs o join named n on n.name = o.name and n.state = 'removed'
    union all
    select o.bucket_id, o.name, 'staged'
    from objs o join named n on n.name = o.name and n.state not in ('uploading', 'removed')
    where o.bucket_id = 'media-staging'
    union all
    select o.bucket_id, o.name, 'published'
    from objs o join named n on n.name = o.name and n.field = 'product' and n.state in ('live', 'checked')
    where o.bucket_id = 'media-pending'
    union all
    select o.bucket_id, o.name, 'unpublished'
    from objs o join named n on n.name = o.name and n.field = 'product' and n.state = 'pending'
    where o.bucket_id = 'media' and o.created_at < now() - interval '24 hours'
    union all
    select o.bucket_id, o.name, 'no_row'
    from objs o
    where o.created_at < now() - interval '24 hours'
      and not exists (select 1 from named n where n.name = o.name)
  )
  select h.bucket_id, h.name, min(h.reason) from hits h group by h.bucket_id, h.name;
$$;

revoke execute on function private.media_sweep_hits() from public, anon, authenticated;

create or replace function public.svc_media_sweep_list(p_limit int default 500)
returns table (bucket_id text, name text, reason text)
language sql
stable
security definer
set search_path = ''
as $$
  select h.bucket_id, h.name, h.reason from private.media_sweep_hits() h
  order by 1, 2
  limit greatest(1, least(coalesce(p_limit, 500), 1000));
$$;

revoke all on function public.svc_media_sweep_list(int) from public, anon, authenticated;
grant execute on function public.svc_media_sweep_list(int) to service_role;

-- An object name in `media` is open for the admin's copy when it names a product photo the admin
-- approved (publish_ok_at), still pending, of an approved item.
create or replace function private.media_publish_slot(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.media m
    join public.listings l on l.id = m.subject_id
    where m.subject_kind = 'listing' and m.field = 'product' and m.state = 'pending'
      and m.publish_ok_at is not null
      and (m.path = p_name or m.thumb_path = p_name)
      and l.status = 'approved');
$$;

revoke execute on function private.media_publish_slot(text) from public, anon;
grant execute on function private.media_publish_slot(text) to authenticated;

drop policy if exists "Media: admins publish approved product photos" on storage.objects;
create policy "Media: admins publish approved product photos" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'media'
              and (select private.is_admin())
              and private.media_publish_slot(name));

-- The two copies in `media`: type as the path says, product size, thumbnail size, cache header, and the
-- same size and eTag (when both are known) as the copy in `media-pending` (security review L5).
-- Null when fine, else the reason.
create or replace function private.media_published_problem(p_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r public.media;
  v_mime text;
  v_main record;
  v_thumb record;
  v_pmain record;
  v_pthumb record;
begin
  select * into r from public.media m where m.id = p_id;
  if not found then
    return 'file_missing';
  end if;
  v_mime := case when r.path like '%.webp' then 'image/webp' else 'image/jpeg' end;
  select (o.metadata ->> 'size')::bigint as size, o.metadata ->> 'mimetype' as type, o.metadata ->> 'cacheControl' as cache,
         btrim(o.metadata ->> 'eTag', '"') as etag
    into v_main from storage.objects o where o.bucket_id = 'media' and o.name = r.path;
  select (o.metadata ->> 'size')::bigint as size, o.metadata ->> 'mimetype' as type, o.metadata ->> 'cacheControl' as cache,
         btrim(o.metadata ->> 'eTag', '"') as etag
    into v_thumb from storage.objects o where o.bucket_id = 'media' and o.name = r.thumb_path;
  select (o.metadata ->> 'size')::bigint as size, btrim(o.metadata ->> 'eTag', '"') as etag
    into v_pmain from storage.objects o where o.bucket_id = 'media-pending' and o.name = r.path;
  select (o.metadata ->> 'size')::bigint as size, btrim(o.metadata ->> 'eTag', '"') as etag
    into v_pthumb from storage.objects o where o.bucket_id = 'media-pending' and o.name = r.thumb_path;
  if v_main.size is null or v_thumb.size is null or v_pmain.size is null or v_pthumb.size is null then
    return 'file_missing';
  elsif v_main.type is distinct from v_mime or v_thumb.type is distinct from v_mime then
    return 'file_type';
  elsif v_main.size not between 1 and private.media_field_max_bytes(r.field)
     or v_thumb.size not between 1 and private.media_thumb_max_bytes() then
    return 'file_too_big';
  elsif v_main.cache is distinct from 'max-age=3600' or v_thumb.cache is distinct from 'max-age=3600' then
    return 'file_cache';
  elsif v_main.size <> v_pmain.size or v_thumb.size <> v_pthumb.size
     or (v_main.etag is not null and v_pmain.etag is not null and v_main.etag <> v_pmain.etag)
     or (v_thumb.etag is not null and v_pthumb.etag is not null and v_thumb.etag <> v_pthumb.etag) then
    return 'file_changed';
  end if;
  return null;
end;
$$;

revoke execute on function private.media_published_problem(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Admin review (two-step sign-in)
-- ---------------------------------------------------------------------------
-- Pending items, and approved items with pending photos; oldest first. seen_updated_at goes back to
-- admin_review_listing.
create or replace function public.admin_listing_queue(p_limit int default 100)
returns table (listing_id uuid, title text, status public.package_status, provider_id uuid, guide_id uuid,
               is_sample boolean, review_note text, pending_photos int, waiting_since timestamptz, seen_updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select l.id, l.title, l.status, l.provider_id, l.guide_id, l.is_sample, l.review_note,
           coalesce(ph.n, 0)::int,
           least(case when l.status = 'pending' then l.updated_at end, ph.first_at),
           greatest(l.updated_at, (select max(lv.updated_at) from public.listing_variants lv where lv.listing_id = l.id))
    from public.listings l
    left join lateral (select count(*) as n, min(m.created_at) as first_at from public.media m
                       where m.subject_kind = 'listing' and m.subject_id = l.id and m.field = 'product'
                         and m.state = 'pending') ph on true
    where l.status = 'pending' or (l.status = 'approved' and coalesce(ph.n, 0) > 0)
    order by 9 nulls last, 1
    limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$$;

-- Approve what the admin saw (steps a and Reject in the header).
create or replace function public.admin_review_listing(p_id uuid, p_decision text, p_note text,
                                                       p_seen_updated_at timestamptz, p_media_ids uuid[] default '{}')
returns table (media_id uuid, media_state public.media_state, path text, thumb_path text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_status public.package_status;
  v_changed timestamptz;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_ids uuid[] := coalesce(p_media_ids, '{}');
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'marketplace:note_too_long' using errcode = '22023';
  end if;
  select l.status, greatest(l.updated_at, (select max(lv.updated_at) from public.listing_variants lv where lv.listing_id = l.id))
    into v_status, v_changed
  from public.listings l where l.id = p_id for update;
  if not found then
    raise exception 'marketplace:not_found' using errcode = 'P0002';
  end if;
  if p_seen_updated_at is null or v_changed > p_seen_updated_at then
    raise exception 'marketplace:changed' using errcode = '40001',
      hint = 'The item changed after you opened it. Open it again.';
  end if;
  if v_status not in ('pending', 'approved') then
    raise exception 'marketplace:not_pending' using errcode = '23514';
  end if;
  if p_decision = 'approved' then
    if exists (select 1 from unnest(v_ids) x
               where not exists (select 1 from public.media m
                                 where m.id = x and m.subject_kind = 'listing' and m.subject_id = p_id
                                   and m.field = 'product' and m.state = 'pending')) then
      raise exception 'marketplace:photo_not_pending' using errcode = '23514';
    end if;
    update public.listings l
    set status = 'approved', review_note = v_note, reviewed_at = now(), reviewed_by = (select auth.uid())
    where l.id = p_id;
    update public.media m set publish_ok_at = now() where m.id = any (v_ids);
    return query select m.id, m.state, m.path, m.thumb_path from public.media m
      where m.id = any (v_ids) order by m.sort, m.id;
  elsif p_decision = 'rejected' then
    if v_note is null then
      raise exception 'marketplace:note_needed' using errcode = '22023';
    end if;
    update public.listings l
    set status = 'rejected', review_note = v_note, reviewed_at = now(), reviewed_by = (select auth.uid())
    where l.id = p_id;
    update public.media m set publish_ok_at = null
    where m.subject_kind = 'listing' and m.subject_id = p_id and m.field = 'product' and m.state = 'pending';
    return query select m.id, m.state, m.path, m.thumb_path from public.media m
      where m.subject_kind = 'listing' and m.subject_id = p_id and m.field = 'product' and m.state = 'checked'
      order by m.sort, m.id;
  else
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
end;
$$;

-- After the copy (step b): only a photo approved in step a, of an approved item. Checks the stored
-- files, makes the photo public ('checked'), keeps a checked main photo, and returns the
-- `media-pending` names to delete.
create or replace function public.admin_publish_product_media(p_id uuid)
returns table (bucket text, paths text[])
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.media;
  v_problem text;
  v_main uuid;
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into r from public.media m where m.id = p_id for update;
  if not found or r.field <> 'product' or r.state <> 'pending' then
    raise exception 'This photo cannot be published now' using errcode = '23514';
  end if;
  if r.publish_ok_at is null then
    raise exception 'marketplace:photo_not_approved' using errcode = '23514';
  end if;
  if not exists (select 1 from public.listings l where l.id = r.subject_id and l.status = 'approved') then
    raise exception 'marketplace:not_approved' using errcode = '23514';
  end if;
  v_problem := private.media_published_problem(p_id);
  if v_problem is not null then
    raise exception 'media:%', v_problem using errcode = '23514';
  end if;
  update public.media m set state = 'checked', checked_at = now(), checked_by = (select auth.uid()) where m.id = p_id;
  select m.id into v_main from public.media m
  where m.subject_kind = r.subject_kind and m.subject_id = r.subject_id and m.field = r.field
    and m.is_main and m.state <> 'removed';
  perform private.media_pick_main(r.subject_kind, r.subject_id, r.field, v_main);
  return query select 'media-pending'::text, array[r.path, r.thumb_path];
end;
$$;

revoke all on function public.admin_listing_queue(int) from public, anon;
revoke all on function public.admin_review_listing(uuid, text, text, timestamptz, uuid[]) from public, anon;
revoke all on function public.admin_publish_product_media(uuid) from public, anon;
grant execute on function public.admin_listing_queue(int) to authenticated;
grant execute on function public.admin_review_listing(uuid, text, text, timestamptz, uuid[]) to authenticated;
grant execute on function public.admin_publish_product_media(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Enquiries about an item
-- ---------------------------------------------------------------------------
create or replace function private.lead_target_ok(p_guide uuid, p_provider uuid, p_listing uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.lead_target_ok(p_guide, p_provider)
     and (p_listing is null or (
            private.feature_on('marketplace')
            and exists (
              select 1 from public.listings l
              where l.id = p_listing and private.listing_public(l.id)
                and ((p_provider is not null and l.provider_id = p_provider)
                     or (p_guide is not null and l.guide_id = p_guide)))));
$$;

revoke execute on function private.lead_target_ok(uuid, uuid, uuid) from public;
grant execute on function private.lead_target_ok(uuid, uuid, uuid) to anon, authenticated;

drop policy "Anyone can send an enquiry to an approved guide or business" on public.leads;
create policy "Anyone can send an enquiry to an approved guide or business" on public.leads
  for insert to anon, authenticated
  with check (
    (traveler_id is null or (traveler_id = (select auth.uid()) and (select private.is_onboarded())))
    and private.lead_target_ok(guide_id, provider_id, listing_id)
  );

-- Title and prices of the item when the enquiry was sent (only of a shown item: public data).
alter table public.leads add column listing_snapshot jsonb;

create or replace function private.listing_snapshot(p_listing uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'title', l.title, 'listing_type', l.listing_type, 'condition', l.condition,
    'price_tzs', l.price_tzs, 'price_usd', l.price_usd,
    'price_per_day_tzs', l.price_per_day_tzs, 'price_per_day_usd', l.price_per_day_usd,
    'price_note', l.price_note, 'at', now())
  from public.listings l
  where l.id = p_listing and private.listing_public(l.id);
$$;

revoke execute on function private.listing_snapshot(uuid) from public;
grant execute on function private.listing_snapshot(uuid) to anon, authenticated, service_role;

-- Not security definer, so private.is_trusted() sees the caller. Clients never set the snapshot.
create or replace function private.snapshot_lead_listing()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.listing_snapshot := case when new.listing_id is null then null else private.listing_snapshot(new.listing_id) end;
  elsif new.listing_snapshot is distinct from old.listing_snapshot and not private.is_trusted() then
    new.listing_snapshot := old.listing_snapshot;
  end if;
  return new;
end;
$$;

revoke execute on function private.snapshot_lead_listing() from public, anon, authenticated;

create trigger leads_listing_snapshot
  before insert or update on public.leads
  for each row execute function private.snapshot_lead_listing();
