-- STATUS: NOT APPLIED anywhere. Walter pastes live SQL himself. Apply right after
-- 20261203020000_marketplace_listings.sql, in the same go (that file has no item, variant or product
-- photo guard without this one), then run supabase/checks/marketplace_listings_tests.sql and the
-- security advisors.
--
-- Slice S12, second file (QA and security re-checks 2026-11-28): the item guard, the variant guard,
-- the product photo guard and remove_my_media, the check of published copies, and the admin review.
-- Needs: 20261203020000_marketplace_listings.sql and everything it needs. Works with or without S6
-- (20261203000100_copy_provider_photos.sql); with S6, section E keeps S6's 'blocked' and 'copied_original'
-- sweep rows and its order.
-- The first file creates placeholder guards (section 10) that refuse every client write with
-- 'marketplace:not_ready'; this file replaces their bodies and triggers. If this file fails, run it again.
--
-- Rules for later code (security re-check 3):
--   - No service-role or other server code may change listings.status; only admin_review_listing approves
--     or rejects (it stamps reviewed_at and reviewed_by and handles the photos).
--   - For S13: an admin takes an approved item down with is_published = false, or rejects it through
--     admin_review_listing (which also returns its public photos to take down).
--
-- Approval (admin, two-step session; only these functions approve or reject; a direct update by any
-- signed-in account, admins included, is refused with 'marketplace:review_only'):
--   q. public.admin_listing_queue(limit, listing_id default null): pending items and approved items with
--      pending photos, oldest first, with seen_updated_at to pass back.
--   a. public.admin_review_listing(id, 'approved', note, seen_updated_at, media_ids) refuses
--      'marketplace:changed' when the item or a variant changed (or a variant was deleted) after
--      seen_updated_at; marks only media_ids (pending photos of this item) for publishing and clears the
--      mark on its other pending photos; keeps a checked main photo; returns media_ids.
--      For S13: pass seen_updated_at back exactly as the database returned it (the ISO string with
--      microseconds), never through a JavaScript Date (milliseconds only, so every review would be refused).
--   b. For each row the admin's server code downloads path and thumb_path from `media-pending` and uploads
--      them under the SAME names to `media` with cacheControl '3600', the same content type, upsert false,
--      in one request (no multipart/resumable upload), so the stored eTag is the MD5 of the bytes (a pending
--      copy with an MD5 eTag needs the same eTag on the public copy). The
--      media-finish function uploads the same way. Storage policy "Media: admins publish approved product
--      photos" allows exactly the marked names.
--   c. public.admin_publish_product_media(media_id): both copies in `media` checked (type, size, cache;
--      same size as the pending copy, and its eTag whenever the pending copy's eTag is an MD5 value); the photo
--      becomes 'checked' (public); returns the `media-pending` names to delete. A `media` copy whose step c
--      never ran is swept after 24 hours.
--   Reject: admin_review_listing(id, 'rejected', note, seen_updated_at); the note is required. Returns the
--   item's checked (public) photos so the admin can choose to take them down (admin_check_media).
--   When an item leaves 'approved' (edit, hide as draft, reject) the publish marks of its pending photos
--   are cleared. A photo added to an approved item waits as 'pending'; the item stays shown.
--   The Kwetuly Shop's items, variants and photos are changed and deleted only by trusted callers.
--   Unticking "Sample" on a business sends its approved items back to 'pending' (section F; Walter
--   approved 2026-11-28).
--
-- Undo: drop trigger listings_guard, listings_guard_delete on public.listings; listing_variants_guard,
--   listing_variants_deleted on public.listing_variants; media_guard_product on public.media;
--   re-create public.remove_my_media from 20261126000100; drop function private.guard_listing(),
--   private.guard_listing_delete(), private.guard_listing_variant(), private.listing_variant_deleted(),
--   private.guard_media_product(), private.listing_clear_publish_ok(uuid), private.media_main_needs_checked(uuid),
--   private.media_published_problem(uuid), public.admin_listing_queue(int, uuid),
--   public.admin_review_listing(uuid, text, text, timestamptz, uuid[]), public.admin_publish_product_media(uuid).
--   Without this file the first one has no guards: undo the first file too, or apply this one again.
--   re-create private.listing_sample_follow() from the first file, section 4. Items already sent back to
--   pending stay pending; approve them again with admin_review_listing.
--   private.media_sweep_hits() and public.svc_media_sweep_list(int) go back to the first file's version
--   (section E: then S6's 'blocked' and 'copied_original' rows drop out of the sweep).

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
-- Clears the publish marks of an item's pending photos (called when it leaves 'approved').
create or replace function private.listing_clear_publish_ok(p_listing uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.media m set publish_ok_at = null
  where m.subject_kind = 'listing' and m.subject_id = p_listing and m.field = 'product'
    and m.state = 'pending' and m.publish_ok_at is not null
    and ((select auth.uid()) is null or private.listing_owned_by_me(p_listing) or (select private.is_admin()));
$$;

-- True when only a checked photo may be the main photo: the item is approved and has checked photos.
create or replace function private.media_main_needs_checked(p_listing uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.listings l where l.id = p_listing and l.status = 'approved')
     and exists (select 1 from public.media m where m.subject_kind = 'listing' and m.subject_id = p_listing
                   and m.field = 'product' and m.state = 'checked');
$$;

revoke execute on function private.listing_clear_publish_ok(uuid) from public, anon;
revoke execute on function private.media_main_needs_checked(uuid) from public, anon;
grant execute on function private.listing_clear_publish_ok(uuid) to authenticated, service_role;
grant execute on function private.media_main_needs_checked(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- A. Item guard (copy of public.guard_guide_package plus the marketplace rules). Not security definer:
-- private.is_trusted() and current_user show the real caller. Errors carry 'marketplace:<code>'.
-- ---------------------------------------------------------------------------
create or replace function private.guard_listing()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_seller record;
  v_client boolean := current_user in ('anon', 'authenticated');
begin
  select s.owner_id, s.approved, s.is_sample, s.is_shop into v_seller
  from private.listing_seller(new.provider_id, new.guide_id) s;

  -- Lengths of text written now (any caller); old rows outside the limits stay until edited.
  if ((tg_op = 'INSERT' or new.title is distinct from old.title)
      and (char_length(new.title) > 120 or char_length(private.listing_trim(new.title)) < 3))
     or ((tg_op = 'INSERT' or new.description is distinct from old.description) and char_length(new.description) > 4000)
     or ((tg_op = 'INSERT' or new.price_note is distinct from old.price_note) and char_length(new.price_note) > 300) then
    raise exception 'marketplace:text_length' using errcode = '23514';
  end if;

  if private.is_trusted() then
    -- Security re-check (Medium): only admin_review_listing (security definer) approves or rejects.
    if v_client and ((tg_op = 'INSERT' and new.status in ('approved', 'rejected'))
                     or (tg_op = 'UPDATE' and new.status is distinct from old.status
                         and (new.status in ('approved', 'rejected') or old.status in ('approved', 'rejected')))) then
      raise exception 'marketplace:review_only' using errcode = '42501',
        hint = 'Approve or reject with public.admin_review_listing.';
    end if;
    new.is_sample := coalesce(v_seller.is_sample, false);
    if new.status in ('approved', 'rejected') and (tg_op = 'INSERT' or new.status is distinct from old.status) then
      new.reviewed_at := now();
      new.reviewed_by := (select auth.uid());
    end if;
    if tg_op = 'UPDATE' and old.status = 'approved' and new.status <> 'approved' then
      perform private.listing_clear_publish_ok(new.id);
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
  if old.status = 'approved' and new.status <> 'approved' then
    perform private.listing_clear_publish_ok(new.id);
  end if;
  return new;
end;
$$;

-- QA re-check Medium 2: the Shop's items are deleted only by trusted callers.
create or replace function private.guard_listing_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not private.is_trusted()
     and coalesce((select s.is_shop from private.listing_seller(old.provider_id, old.guide_id) s), false) then
    raise exception 'marketplace:shop_reserved' using errcode = '42501';
  end if;
  return old;
end;
$$;

revoke execute on function private.guard_listing() from public, anon, authenticated;
revoke execute on function private.guard_listing_delete() from public, anon, authenticated;

drop trigger if exists listings_guard on public.listings;
create trigger listings_guard
  before insert or update on public.listings
  for each row execute function private.guard_listing();
drop trigger if exists listings_guard_delete on public.listings;
create trigger listings_guard_delete
  before delete on public.listings
  for each row execute function private.guard_listing_delete();

-- ---------------------------------------------------------------------------
-- B. Variant guard. Not security definer. Same seller rules as the item. A new variant, or a changed
-- label, options or price, sends an approved item back to review (stock and order do not). Deleting a
-- variant moves the item's updated_at (so an open review sees the change) but not its status.
-- ---------------------------------------------------------------------------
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
  select s.approved, s.is_shop, s.listing_type, s.status into v from private.listing_item_seller(v_listing) s;
  -- The item itself is being deleted (cascade): its own guard has already decided.
  if not found and tg_op = 'DELETE' then
    return old;
  end if;
  if not private.listing_owned_by_me(v_listing) then
    raise exception 'marketplace:not_yours' using errcode = '42501';
  end if;
  if coalesce(v.is_shop, false) then
    raise exception 'marketplace:shop_reserved' using errcode = '42501';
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

-- Security definer: the item's own guard sees a trusted caller and changes nothing but updated_at.
create or replace function private.listing_variant_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.listings l set updated_at = now() where l.id = old.listing_id;
  return null;
end;
$$;

revoke execute on function private.guard_listing_variant() from public, anon, authenticated;
revoke execute on function private.listing_variant_deleted() from public, anon, authenticated;

drop trigger if exists listing_variants_guard on public.listing_variants;
create trigger listing_variants_guard
  before insert or update or delete on public.listing_variants
  for each row execute function private.guard_listing_variant();
drop trigger if exists listing_variants_deleted on public.listing_variants;
create trigger listing_variants_deleted
  after delete on public.listing_variants
  for each row execute function private.listing_variant_deleted();

-- ---------------------------------------------------------------------------
-- C. Product photos
-- ---------------------------------------------------------------------------
-- New product photos only while the marketplace is on (also direct inserts). A client cannot make an
-- unchecked photo the main one while the item is approved and has checked photos (security Low 4).
-- Shop photos: trusted callers only.
create or replace function private.guard_media_product()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.field <> 'product' or current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  -- QA re-check 3: the Shop's photos are added, reordered and changed only by trusted callers (this
  -- covers start_media_upload, reorder_media, remove_my_media and direct writes).
  if not private.is_trusted() and new.subject_kind = 'listing'
     and coalesce((select s.is_shop from private.listing_item_seller(new.subject_id) s), false) then
    raise exception 'marketplace:shop_reserved' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' then
    if not private.feature_on('marketplace') then
      raise exception 'media:switched_off' using errcode = '42501';
    end if;
    new.publish_ok_at := null;
    return new;
  end if;
  if new.is_main and not old.is_main and new.state <> 'checked' and private.media_main_needs_checked(new.subject_id) then
    raise exception 'media:main_not_checked' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_media_product() from public, anon, authenticated;

drop trigger if exists media_guard_product on public.media;
create trigger media_guard_product
  before insert or update on public.media
  for each row execute function private.guard_media_product();

-- As in the first file, plus: the Shop's product photos are removed only by trusted callers.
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
  if v_kind = 'listing' and not private.is_trusted()
     and coalesce((select s.is_shop from private.listing_item_seller(v_subject) s), false) then
    raise exception 'marketplace:shop_reserved' using errcode = '42501';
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

-- The two copies in `media`: type as the path says, product size, thumbnail size, cache header, and the
-- same size as the copy in `media-pending`; when the pending copy's eTag is a 32-character MD5 value, the
-- public copy must have the same one (security Low 2 and L-a: single-request uploads, see the header).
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
         lower(btrim(o.metadata ->> 'eTag', '"')) as etag
    into v_main from storage.objects o where o.bucket_id = 'media' and o.name = r.path;
  select (o.metadata ->> 'size')::bigint as size, o.metadata ->> 'mimetype' as type, o.metadata ->> 'cacheControl' as cache,
         lower(btrim(o.metadata ->> 'eTag', '"')) as etag
    into v_thumb from storage.objects o where o.bucket_id = 'media' and o.name = r.thumb_path;
  select (o.metadata ->> 'size')::bigint as size, lower(btrim(o.metadata ->> 'eTag', '"')) as etag
    into v_pmain from storage.objects o where o.bucket_id = 'media-pending' and o.name = r.path;
  select (o.metadata ->> 'size')::bigint as size, lower(btrim(o.metadata ->> 'eTag', '"')) as etag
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
     or (v_pmain.etag ~ '^[0-9a-f]{32}$' and v_main.etag is distinct from v_pmain.etag)
     or (v_pthumb.etag ~ '^[0-9a-f]{32}$' and v_thumb.etag is distinct from v_pthumb.etag) then
    return 'file_changed';
  end if;
  return null;
end;
$$;

revoke execute on function private.media_published_problem(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- D. Admin review (two-step sign-in). Steps q, a, c and Reject in the header.
-- ---------------------------------------------------------------------------
create or replace function public.admin_listing_queue(p_limit int default 100, p_listing uuid default null)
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
    where (p_listing is null or l.id = p_listing)
      and (l.status = 'pending' or (l.status = 'approved' and coalesce(ph.n, 0) > 0))
    order by 9 nulls last, 1
    limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$$;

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
  v_main uuid;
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
    -- Only the photos the admin saw are marked; marks on the item's other pending photos are cleared.
    update public.media m set publish_ok_at = case when m.id = any (v_ids) then now() end
    where m.subject_kind = 'listing' and m.subject_id = p_id and m.field = 'product' and m.state = 'pending';
    -- QA re-check Medium 1: a checked main photo (the seller may have chosen a pending one meanwhile).
    select m.id into v_main from public.media m
    where m.subject_kind = 'listing' and m.subject_id = p_id and m.field = 'product' and m.is_main and m.state <> 'removed';
    perform private.media_pick_main('listing', p_id, 'product', v_main);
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

revoke all on function public.admin_listing_queue(int, uuid) from public, anon;
revoke all on function public.admin_review_listing(uuid, text, text, timestamptz, uuid[]) from public, anon;
revoke all on function public.admin_publish_product_media(uuid) from public, anon;
grant execute on function public.admin_listing_queue(int, uuid) to authenticated;
grant execute on function public.admin_review_listing(uuid, text, text, timestamptz, uuid[]) to authenticated;
grant execute on function public.admin_publish_product_media(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- E. Sweep and S6 (20261203000100_copy_provider_photos.sql, branch claude/s6-cover-gallery, final S6
-- commit a81b342). S6 adds two `avatars` parts to public.svc_media_sweep_list and orders the list:
--   'blocked': originals named in private.blocked_avatar_objects;
--   'copied_original': originals of copied photos: nothing when public.storage_public_url() is not set;
--     every 'copied' line of the object is over 7 days old; private.avatars_object_linked() finds no
--     link anywhere (it also reads listings.photos, so S12's product photos are covered); at most 100
--     a run;
--   order: removed 0, blocked 1, staged 2, others 3 (S12's published and unpublished too),
--     copied_original 4; 'blocked' wins over 'copied_original' (min(reason), as S6).
-- The first file re-creates svc_media_sweep_list on top of private.media_sweep_hits(); this section
-- keeps S12's media rows and adds S6's parts with S6's exact text. S6 is applied before S12 (block 00
-- before 02), but each part is added only when what it reads exists (tables, the copied_at column,
-- public.storage_public_url(), private.avatars_object_linked(text)), so this file also works without S6
-- or with an older S6.
-- ---------------------------------------------------------------------------
create or replace function private.media_sweep_hits()
returns table (bucket_id text, name text, reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_parts text[] := '{}';
begin
  return query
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
  if to_regclass('private.blocked_avatar_objects') is not null then
    v_parts := v_parts || $p$select o.bucket_id::text as bucket_id, o.name::text as name, 'blocked'::text as reason
      from storage.objects o
      join private.blocked_avatar_objects b on b.name = o.name
      where o.bucket_id = 'avatars'$p$::text;
  end if;
  if to_regclass('private.provider_photo_copies') is not null
     and to_regprocedure('private.avatars_object_linked(text)') is not null
     and to_regprocedure('public.storage_public_url()') is not null
     and exists (select 1 from pg_catalog.pg_attribute a
                 where a.attrelid = to_regclass('private.provider_photo_copies')
                   and a.attname = 'copied_at' and not a.attisdropped) then
    v_parts := v_parts || $p$(select o.bucket_id::text as bucket_id, o.name::text as name, 'copied_original'::text as reason
      from storage.objects o
      where o.bucket_id = 'avatars'
        and public.storage_public_url() is not null
        and exists (select 1 from private.provider_photo_copies c where c.object_name = o.name and c.state = 'copied')
        and not exists (select 1 from private.provider_photo_copies c
                        where c.object_name = o.name and (c.copied_at is null or c.copied_at >= now() - interval '7 days')
                          and c.state = 'copied')
        and not private.avatars_object_linked(o.name)
      order by o.name
      limit 100)$p$::text;
  end if;
  if cardinality(v_parts) > 0 then
    return query execute
      'select s.bucket_id, s.name, min(s.reason) from (' || array_to_string(v_parts, ' union all ')
      || ') s group by s.bucket_id, s.name';
  end if;
end;
$$;

revoke execute on function private.media_sweep_hits() from public, anon, authenticated;

-- S6's order (security review L3): removed, blocked and staged files first; originals of copied photos last.
create or replace function public.svc_media_sweep_list(p_limit int default 500)
returns table (bucket_id text, name text, reason text)
language sql
stable
security definer
set search_path = ''
as $$
  select h.bucket_id, h.name, h.reason from private.media_sweep_hits() h
  order by case h.reason when 'removed' then 0 when 'blocked' then 1 when 'staged' then 2
                         when 'copied_original' then 4 else 3 end, 1, 2
  limit greatest(1, least(coalesce(p_limit, 500), 1000));
$$;

revoke all on function public.svc_media_sweep_list(int) from public, anon, authenticated;
grant execute on function public.svc_media_sweep_list(int) to service_role;

-- ---------------------------------------------------------------------------
-- F. Unticking "Sample" on a business (Walter approved 2026-11-28, QA Low 5): when a business goes from
-- sample to real (is_sample true -> false), its approved items go back to 'pending' for checking. The
-- update runs here as security definer, so the item guard sees a trusted caller and, as for every item
-- that leaves 'approved', clears the publish marks of its pending photos. Guides keep the first file's
-- rule (label only). Re-created from the first file (section 4); the triggers there stay as they are.
-- ---------------------------------------------------------------------------
create or replace function private.listing_sample_follow()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'providers' then
    update public.listings l
    set is_sample = new.is_sample,
        status = case when old.is_sample and not new.is_sample and l.status = 'approved'
                      then 'pending'::public.package_status else l.status end
    where l.provider_id = new.id
      and (l.is_sample is distinct from new.is_sample
           or (old.is_sample and not new.is_sample and l.status = 'approved'));
  else
    update public.listings l set is_sample = new.is_sample where l.guide_id = new.id and l.is_sample is distinct from new.is_sample;
  end if;
  return null;
end;
$$;

revoke execute on function private.listing_sample_follow() from public, anon, authenticated;
