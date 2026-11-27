-- STATUS: NOT APPLIED anywhere. Walter pastes live SQL himself; run it on a test project first, then
-- supabase/checks/marketplace_listings_tests.sql, then the security advisors.
--
-- Slice S12: marketplace data, backend only (design docs/team/design-2026-11-24.md, section 9.1;
-- brief docs/team/wave2-briefs.md, S12). The category list and limits are mirrored in
-- packages/shared/src/marketplace.ts; marketplace.test.ts compares them with this file.
--
-- Needs (in this order, all before this file):
--   20261016000100_guide_packages.sql            public.package_status, public.guard_guide_package (copied here)
--   20261016001800_onboarded_gate_followup.sql   the leads insert policy re-created below
--   20261025000100_neutral_names_and_shop_identity.sql   the Kwetuly Shop identity (site_settings 'shop_provider')
--   20261030000100_order_alerts_to_owner.sql     leads_one_target
--   20261031214101_feature_switches.sql          private.feature_on
--   20261126000000_feature_switch_admin.sql      rows feature.marketplace and feature.marketplace_rentals
--                                                (a missing row means off: every seller write is refused)
--   20261126000100_media_uploads.sql             public.media and its functions (several re-created below)
--
-- What it does:
--   1. public.listings becomes the marketplace item table: a business (provider_id) or a guide (guide_id)
--      sells, exactly one of them. New columns: listing_type, condition, condition_note, brand, specs,
--      stock (null = ask the seller), TZS/USD prices, per-day prices and deposit_note for rentals (text
--      only: Kwetuly holds no deposit), pickup, delivery, delivery_note, status/review_note/reviewed_at
--      (admin-only), is_sample (copied from the seller, never set by a seller), sort_order.
--      Existing rows: categories mapped to the new list; sample and Kwetuly-run items stay shown
--      (approved); other published items wait for review (pending), the rest are drafts.
--   2. private.guard_listing (copy of guard_guide_package): sellers cannot approve, review or label their
--      own items; editing a key field of an approved or rejected item sends it back to pending. Seller
--      must be approved and onboarded, at most 100 items per seller, the Kwetuly Shop is refused for
--      non-admins, the switches marketplace and marketplace_rentals are checked. Legacy `photos` is
--      frozen for sellers (product photos are media rows).
--   3. Policies replace security finding F1: everyone reads approved, published items of approved
--      sellers; sellers read and write their own; admins all.
--   4. public.listing_variants (at most 30 per item), same rules.
--   5. Product photos (media, subject listing, field product, at most 10): media functions extended for
--      guide sellers; approval publishes the photos (see "Approval" below).
--   6. Enquiries: private.lead_target_ok(guide, provider, listing) checks the item belongs to that seller
--      and is shown; leads.listing_snapshot records title and prices at that moment.
--
-- Approval (admin, two-step session):
--   a. rows := public.admin_review_listing(id, 'approved', note) -> the item's pending product photos.
--   b. For each row the admin's server code downloads path and thumb_path from `media-pending` and
--      uploads them under the SAME names to `media` with cacheControl '3600' and the same content type
--      (storage policy "Media: admins publish approved product photos" allows exactly these names).
--   c. public.admin_publish_product_media(media_id) checks both stored objects (type, size, cache header),
--      sets the photo 'checked' (public from then on) and returns the `media-pending` names to delete.
--   Reject: public.admin_review_listing(id, 'rejected', note); the note is required.
--   A photo added to an approved item waits as 'pending' (not public) until the admin approves the item
--   again; the item itself stays shown.
--
-- Undo (only before real sellers use it; dropping columns deletes their values):
--   drop policy "Media: admins publish approved product photos" on storage.objects;
--   re-create from 20261126000100_media_uploads.sql: private.media_subject_owner, private.media_subject_public,
--     private.media_path_deletable, public.svc_media_sweep_list, public.remove_my_media,
--     public.admin_check_media, public.svc_claim_media;
--   drop trigger media_guard_product on public.media; drop function private.guard_media_product();
--   drop function public.admin_publish_product_media(uuid), public.admin_review_listing(uuid, text, text),
--     private.media_publish_slot(text), private.media_published_problem(uuid), private.media_row_bucket(public.media_field, public.media_state);
--   drop policy "Anyone can send an enquiry to an approved guide or business" on public.leads and re-create
--     it from 20261016001800 (two-argument lead_target_ok);
--   drop trigger leads_listing_snapshot on public.leads; drop function private.snapshot_lead_listing(),
--     private.listing_snapshot(uuid), private.lead_target_ok(uuid, uuid, uuid);
--   alter table public.leads drop column listing_snapshot;
--   drop table public.listing_variants; drop function private.guard_listing_variant(), private.listing_variant_options_ok(jsonb);
--   drop policy on public.listings: "Anyone reads shown items of approved sellers", "Sellers read their items",
--     "Admins read all items", "Sellers add items", "Sellers and admins change items", "Sellers and admins delete items";
--     re-create the two F1 policies from 20261012000000_initial_schema.sql;
--   drop trigger listings_guard on public.listings; drop trigger providers_listing_sample on public.providers;
--   drop trigger guides_listing_sample on public.guides; drop function private.guard_listing(),
--     private.listing_sample_follow(), private.listing_seller(uuid, uuid), private.listing_is_mine(uuid, uuid),
--     private.listing_owned_by_me(uuid), private.listing_seller_public(uuid, uuid), private.listing_public(uuid),
--     private.listing_seller_count(uuid, uuid), private.listing_specs_ok(jsonb);
--   alter table public.listings drop constraint listings_one_seller, listings_category_check,
--     listings_rent_fields, listings_title_length, listings_description_length, listings_price_note_length;
--   drop the new columns and indexes; delete rows with guide_id first, then
--   alter table public.listings alter column provider_id set not null, alter column pillar set not null,
--     alter column region set not null (fill nulls first). Categories mapped in step 2 are not restored.

-- ---------------------------------------------------------------------------
-- 1. Pure checks (mirrored in packages/shared/src/marketplace.ts)
-- ---------------------------------------------------------------------------
-- Specifications: an array of at most 20 {key, value}; key 1-40 and value 1-120 characters.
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
        else char_length(btrim(e.item ->> 'key')) not between 1 and 40
          or char_length(btrim(e.item ->> 'value')) not between 1 and 120
      end)
  end;
$$;

-- Variant options: an object with only size and colour, each 1-40 characters.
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
        else char_length(btrim(e.value #>> '{}')) not between 1 and 40
      end)
  end;
$$;

revoke execute on function private.listing_specs_ok(jsonb) from public;
revoke execute on function private.listing_variant_options_ok(jsonb) from public;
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
  add column is_sample boolean not null default false,
  add column sort_order int not null default 100 check (sort_order between 0 and 1000);

comment on column public.listings.stock is 'null = ask the seller';
comment on column public.listings.deposit_note is 'Text only. Kwetuly holds no deposit.';
comment on column public.listings.photos is 'Legacy (sample items). Product photos are public.media rows (subject listing, field product).';

-- Existing rows (as postgres; the guard below does not exist yet). Old categories were business types.
update public.listings l
set category = case
      when l.category = 'curio_shop' then 'curios'
      when l.category = 'gem_shop' then 'jewellery'
      when l.category in ('gear_rental', 'rental') then 'outdoor_gear'
      when l.category in ('outdoor_gear', 'camping', 'clothing', 'curios', 'art', 'jewellery', 'books_maps', 'other') then l.category
      else 'other'
    end,
    listing_type = case when l.category in ('gear_rental', 'rental') then 'rent' else 'sell' end,
    condition = case when l.category in ('gear_rental', 'rental') then 'used' else 'new' end,
    is_sample = pr.is_sample,
    status = (case
      when pr.is_sample or coalesce(pf.role = 'admin', false) then
        case when l.is_published then 'approved' else 'draft' end
      when l.is_published then 'pending'
      else 'draft'
    end)::public.package_status,
    reviewed_at = case when l.is_published and (pr.is_sample or coalesce(pf.role = 'admin', false)) then now() end
from public.providers pr
left join public.profiles pf on pf.id = pr.owner_id
where pr.id = l.provider_id;

alter table public.listings
  add constraint listings_one_seller check (num_nonnulls(provider_id, guide_id) = 1),
  add constraint listings_category_check check (category in ('outdoor_gear', 'camping', 'clothing', 'curios', 'art', 'jewellery', 'books_maps', 'other')),
  add constraint listings_rent_fields check (
    listing_type = 'rent' or (price_per_day_tzs is null and price_per_day_usd is null and deposit_note is null));
-- Lengths for new writes; old rows are not checked (NOT VALID).
alter table public.listings
  add constraint listings_title_length check (char_length(btrim(title)) between 3 and 120) not valid,
  add constraint listings_description_length check (char_length(description) <= 4000) not valid,
  add constraint listings_price_note_length check (char_length(price_note) <= 300) not valid;

create index listings_guide_id_idx on public.listings (guide_id) where guide_id is not null;
create index listings_market_idx on public.listings (category, created_at desc) where status = 'approved' and is_published;
create index listings_review_idx on public.listings (status, updated_at) where status = 'pending';
create index listings_search_idx on public.listings
  using gin (to_tsvector('simple'::regconfig, title || ' ' || coalesce(brand, '')));

-- ---------------------------------------------------------------------------
-- 3. Seller helpers (security definer, narrow answers)
-- ---------------------------------------------------------------------------
-- The seller of an item: owner, approved, sample, and whether it is the Kwetuly Shop.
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

create or replace function private.listing_seller_public(p_provider uuid, p_guide uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    case when p_provider is not null
         then (select p.verification_status = 'approved' from public.providers p where p.id = p_provider)
         else (select g.verification_status = 'approved' from public.guides g where g.id = p_guide)
    end, false);
$$;

-- Shown to everyone: approved, published, approved seller.
create or replace function private.listing_public(p_listing uuid)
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
    where l.id = p_listing and l.status = 'approved' and l.is_published
      and coalesce(p.verification_status, g.verification_status) = 'approved');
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
revoke execute on function private.listing_is_mine(uuid, uuid) from public;
revoke execute on function private.listing_owned_by_me(uuid) from public;
revoke execute on function private.listing_seller_public(uuid, uuid) from public;
revoke execute on function private.listing_public(uuid) from public;
revoke execute on function private.listing_seller_count(uuid, uuid) from public, anon;
grant execute on function private.listing_seller(uuid, uuid) to authenticated, service_role;
grant execute on function private.listing_is_mine(uuid, uuid) to anon, authenticated;
grant execute on function private.listing_owned_by_me(uuid) to anon, authenticated;
grant execute on function private.listing_seller_public(uuid, uuid) to anon, authenticated;
grant execute on function private.listing_public(uuid) to anon, authenticated;
grant execute on function private.listing_seller_count(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Guard (copy of public.guard_guide_package, plus the marketplace rules). Not security definer:
-- private.is_trusted() sees the real caller (admins with two-step sign-in, service role, SQL editor).
-- Errors carry 'marketplace:<code>' for the screens.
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
    new.photos := '{}';
    new.is_sample := coalesce(v_seller.is_sample, false);
    return new;
  end if;

  new.review_note := old.review_note;
  new.reviewed_at := old.reviewed_at;
  new.photos := old.photos;
  new.is_sample := old.is_sample;
  new.created_at := old.created_at;
  if new.status not in ('draft', 'pending') then
    new.status := old.status;
  end if;
  if new.status = 'pending' and old.status <> 'pending' and not coalesce(v_seller.approved, false) then
    raise exception 'marketplace:seller_not_approved' using errcode = '42501';
  end if;
  if new.status = old.status and old.status in ('approved', 'rejected')
     and (new.title, new.description, new.category, new.pillar, new.region, new.listing_type, new.condition,
          new.condition_note, new.brand, new.specs, new.price_tzs, new.price_usd, new.price_per_day_tzs,
          new.price_per_day_usd, new.deposit_note, new.delivery_note, new.price_from_usd, new.price_note)
     is distinct from
         (old.title, old.description, old.category, old.pillar, old.region, old.listing_type, old.condition,
          old.condition_note, old.brand, old.specs, old.price_tzs, old.price_usd, old.price_per_day_tzs,
          old.price_per_day_usd, old.deposit_note, old.delivery_note, old.price_from_usd, old.price_note) then
    new.status := 'pending';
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

-- ---------------------------------------------------------------------------
-- 6. Variants (at most 30 per item)
-- ---------------------------------------------------------------------------
create table public.listing_variants (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings (id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 60),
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

-- Not security definer. A new variant, or a changed label, options or price, sends an approved or
-- rejected item back to review (stock and order do not).
create or replace function private.guard_listing_variant()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_listing uuid := case when tg_op = 'DELETE' then old.listing_id else new.listing_id end;
begin
  if private.is_trusted() then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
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
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('listing-variants:' || new.listing_id::text));
    if (select count(*) from public.listing_variants v where v.listing_id = new.listing_id) >= 30 then
      raise exception 'marketplace:too_many_variants' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'INSERT'
     or (new.label, new.options, new.price_tzs, new.price_usd) is distinct from (old.label, old.options, old.price_tzs, old.price_usd) then
    update public.listings l set status = 'pending' where l.id = new.listing_id and l.status in ('approved', 'rejected');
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

-- S12: a product is public when the item is approved, published and its seller approved.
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

-- S12: media_row_bucket instead of media_field_bucket, so the pending copy of an approved product
-- photo may be deleted.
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

-- S12: product photos only while the marketplace is on (also for direct inserts).
create or replace function private.guard_media_product()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.field = 'product' and current_user in ('anon', 'authenticated') and not private.feature_on('marketplace') then
    raise exception 'media:switched_off' using errcode = '42501';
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

-- S12: returns the bucket the files are in now (media_row_bucket).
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
      update public.media m set is_main = true
      where m.id = (select n.id from public.media n
                    where n.subject_kind = v_kind and n.subject_id = v_subject and n.field = v_field
                      and n.state not in ('uploading', 'removed')
                    order by n.sort, n.created_at limit 1);
    end if;
  end if;
  return query select private.media_row_bucket(v_field, v_state), 'media-staging'::text, array[v_path, v_thumb];
end;
$$;

revoke all on function public.remove_my_media(uuid) from public, anon;
grant execute on function public.remove_my_media(uuid) to authenticated;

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
    return query select private.media_row_bucket(r.field, r.state), array[r.path, r.thumb_path];
  else
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.admin_check_media(uuid, text, text) from public, anon;
grant execute on function public.admin_check_media(uuid, text, text) to authenticated;

-- S12: 'published' lists the media-pending copy of an approved product photo; the named bucket of a
-- row follows media_row_bucket. Everything else as in 20261126000100.
create or replace function public.svc_media_sweep_list(p_limit int default 500)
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
    from objs o
    join named n on n.name = o.name and n.state = 'removed'
    union all
    select o.bucket_id, o.name, 'staged'
    from objs o
    join named n on n.name = o.name and n.state not in ('uploading', 'removed')
    where o.bucket_id = 'media-staging'
    union all
    select o.bucket_id, o.name, 'published'
    from objs o
    join named n on n.name = o.name and n.field = 'product' and n.state in ('live', 'checked')
    where o.bucket_id = 'media-pending'
    union all
    select o.bucket_id, o.name, 'no_row'
    from objs o
    where o.created_at < now() - interval '24 hours'
      and not exists (select 1 from named n where n.name = o.name)
  )
  select h.bucket_id, h.name, min(h.reason) from hits h group by h.bucket_id, h.name
  order by 1, 2
  limit greatest(1, least(coalesce(p_limit, 500), 1000));
$$;

revoke all on function public.svc_media_sweep_list(int) from public, anon, authenticated;
grant execute on function public.svc_media_sweep_list(int) to service_role;

-- An object name in `media` is open for the admin's copy when it names a pending product photo of an
-- approved item.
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

-- The two copies in `media`: type as the path says, product size, thumbnail size, cache header.
-- Null when fine, else the reason (the same codes as private.media_object_check).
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
begin
  select * into r from public.media m where m.id = p_id;
  if not found then
    return 'file_missing';
  end if;
  v_mime := case when r.path like '%.webp' then 'image/webp' else 'image/jpeg' end;
  select (o.metadata ->> 'size')::bigint as size, o.metadata ->> 'mimetype' as type, o.metadata ->> 'cacheControl' as cache
    into v_main from storage.objects o where o.bucket_id = 'media' and o.name = r.path;
  select (o.metadata ->> 'size')::bigint as size, o.metadata ->> 'mimetype' as type, o.metadata ->> 'cacheControl' as cache
    into v_thumb from storage.objects o where o.bucket_id = 'media' and o.name = r.thumb_path;
  if v_main.size is null or v_thumb.size is null then
    return 'file_missing';
  elsif v_main.type is distinct from v_mime or v_thumb.type is distinct from v_mime then
    return 'file_type';
  elsif v_main.size not between 1 and private.media_field_max_bytes(r.field)
     or v_thumb.size not between 1 and private.media_thumb_max_bytes() then
    return 'file_too_big';
  elsif v_main.cache is distinct from 'max-age=3600' or v_thumb.cache is distinct from 'max-age=3600' then
    return 'file_cache';
  end if;
  return null;
end;
$$;

revoke execute on function private.media_published_problem(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Admin review (two-step sign-in)
-- ---------------------------------------------------------------------------
-- Approve (pending item, or an approved item with new photos) or reject with a note. Approving returns
-- the pending product photos the admin's server code copies to `media` (see the header).
create or replace function public.admin_review_listing(p_id uuid, p_decision text, p_note text default null)
returns table (media_id uuid, path text, thumb_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.package_status;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'marketplace:note_too_long' using errcode = '22023';
  end if;
  select l.status into v_status from public.listings l where l.id = p_id for update;
  if not found then
    raise exception 'marketplace:not_found' using errcode = 'P0002';
  end if;
  if p_decision = 'approved' then
    if v_status not in ('pending', 'approved') then
      raise exception 'marketplace:not_pending' using errcode = '23514';
    end if;
    update public.listings l set status = 'approved', review_note = v_note where l.id = p_id;
    return query
      select m.id, m.path, m.thumb_path from public.media m
      where m.subject_kind = 'listing' and m.subject_id = p_id and m.field = 'product' and m.state = 'pending'
      order by m.sort, m.created_at;
  elsif p_decision = 'rejected' then
    if v_note is null then
      raise exception 'marketplace:note_needed' using errcode = '22023';
    end if;
    if v_status not in ('pending', 'approved') then
      raise exception 'marketplace:not_pending' using errcode = '23514';
    end if;
    update public.listings l set status = 'rejected', review_note = v_note where l.id = p_id;
  else
    raise exception 'Unknown decision' using errcode = '22023';
  end if;
end;
$$;

-- After the copy: checks the stored files and makes the photo public ('checked'). Returns the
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
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into r from public.media m where m.id = p_id for update;
  if not found or r.field <> 'product' or r.state <> 'pending' then
    raise exception 'This photo cannot be published now' using errcode = '23514';
  end if;
  if not exists (select 1 from public.listings l where l.id = r.subject_id and l.status = 'approved') then
    raise exception 'marketplace:not_approved' using errcode = '23514';
  end if;
  v_problem := private.media_published_problem(p_id);
  if v_problem is not null then
    raise exception 'media:%', v_problem using errcode = '23514';
  end if;
  update public.media m set state = 'checked', checked_at = now(), checked_by = (select auth.uid()) where m.id = p_id;
  return query select 'media-pending'::text, array[r.path, r.thumb_path];
end;
$$;

revoke all on function public.admin_review_listing(uuid, text, text) from public, anon;
revoke all on function public.admin_publish_product_media(uuid) from public, anon;
grant execute on function public.admin_review_listing(uuid, text, text) to authenticated;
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
     and (p_listing is null or exists (
            select 1 from public.listings l
            where l.id = p_listing and l.status = 'approved' and l.is_published
              and ((p_provider is not null and l.provider_id = p_provider)
                   or (p_guide is not null and l.guide_id = p_guide))));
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
