-- STATUS: NOT APPLIED anywhere. WALTER APPROVES BEFORE THIS RUNS ON LIVE. Run it on a test project first,
-- then supabase/checks/copy_provider_photos_tests.sql, then the security advisors.
-- Needs: 20261126000100_media_uploads.sql, 20261203000000_content_reports.sql (order only),
-- 20261016000200_business_listings.sql (providers.photos), 20261012000100_private_helpers.sql (is_trusted).
--
-- BEFORE APPLYING ON LIVE (QA Low 2), a read-only preview: how many old photo links of real (not sample)
-- businesses are not in the exact form, so they stop showing after this migration. Changes nothing:
--   with b(base) as (values ('https://zsymxfommlxqqfywekuy.supabase.co'))
--   select count(*) as links_not_shown, count(distinct p.id) as businesses
--   from b, public.providers p
--   cross join lateral unnest(array_remove(coalesce(p.photos, '{}') || array[p.photo_url], null)) as u(url)
--   where not p.is_sample
--     and not (left(u.url, char_length(b.base)) = b.base
--              and substr(u.url, char_length(b.base) + 1)
--                  ~ ('^/storage/v1/object/public/avatars/' || p.owner_id::text || '/business(-extra)?-[0-9]{10,16}\.(jpg|png|webp)$'));
--
-- ON A TEST OR LOCAL PROJECT, right after this migration (QA Low 1). The migration filled the copy lines
-- with the live address, so every old link there was marked 'not_our_storage'. Run these three in order:
--   update private.settings set value = 'https://<project ref>.supabase.co' where key = 'storage_public_url';
--     (local: 'http://127.0.0.1:54321')
--   delete from private.provider_photo_copies where state = 'skipped' and reason = 'not_our_storage' and object_name is null;
--   select private.provider_photo_copies_fill();
-- Until then owners there cannot add business photos.
--
-- The website's NEXT_PUBLIC_SUPABASE_URL and the app's EXPO_PUBLIC_SUPABASE_URL must equal the
-- storage_public_url setting (same scheme, host and port; one trailing slash is ignored on both sides),
-- or old photos are left out of pages (QA Low 3).
--
-- Slice S6: copy the old business photos (providers.photos, public URLs in the `avatars` bucket) into
-- `media` (subject provider, field gallery, state live, in their order, at most 12). Safe to run twice.
-- Changes after the S6 security reviews (H1, H2, M1-M3, L1, L3; round 3 N1-N6, L-a) and QA (H1-H2, M3-M4, L7;
-- round 3 N5, N7, N10; Low 1-3).
--
-- Every old photo is matched on its `avatars` OBJECT NAME ({owner id}/business[-extra]-{digits}.{ext}),
-- never on the raw link, so the same file under another link (?v=1, other spelling) is the same photo.
-- Pages build the link to an old photo from its object name and this project's address (N2), never
-- from the stored link.
--   1. private.provider_photo_copies: one line per old photo of a real (not sample) business: waiting,
--      copied, skipped (with a reason; an admin may try again or hide it), hidden, or 'main' for the
--      main photo (photo_url, never copied; an admin may hide it, QA N5; it becomes 'waiting' when the
--      same object is added to photos, L-a). Kept up to date by a trigger on
--      providers, so photos added later through the old form are queued at once and listed for the admin.
--   2. The `media-copy-provider-photos` Edge Function (started by an admin) leases up to 20 waiting lines
--      (for update skip locked, 5 minutes), downloads each object from `avatars`, runs the same byte
--      check as media-finish and writes it to `media`. The thumbnail is the same file and must be within
--      private.media_thumb_max_bytes() (300 KB); bigger photos are skipped ('thumb_too_big'). Then
--      svc_provider_photo_copy_done() checks the stored files, adds the media row ('live') and takes the
--      link out of providers.photos (not photo_url, N5), so `media` is the only gallery source.
--      A download or write that fails is tried again up to 3 times.
--   3. Removed everywhere (H1, H2, N3): when a copied photo becomes 'removed' (admin, report, owner,
--      sweep), a trigger puts its object name in private.blocked_avatar_objects and takes every link to it
--      out of providers.photos and, when it is that object, photo_url. The admin action and the owner's
--      "Remove" delete the original right away; the hourly media sweep deletes any blocked original still
--      in `avatars` (svc_media_sweep_list, reason 'blocked'). A blocked object can never be added again
--      or copied again.
--      Copied originals (Walter approved 2026-11-28): the original of a copied photo that is still live
--      is deleted from `avatars` by the same hourly sweep (reason 'copied_original') 7 days after the
--      copy (copied_at), so browser and CDN caches of the old link have run out. Only when every copy
--      line of that object is over 7 days old, and never while any link still names the object: business
--      photos and main photo (photo_url, kept on copy, QA N5), tour operator logos, trip covers, guide
--      and package photos, shop products and (with S12) listing photos. The match is on the path, not
--      the address, so a wrong or missing storage_public_url keeps files; with no address set nothing is
--      listed. At most 100 a run, listed after removed, blocked and staged files (security review M1, L1-L3).
--      S12 RE-CREATES svc_media_sweep_list: its section E must copy the 'blocked' and 'copied_original'
--      branches of this file exactly.
--   4. Owners (not admins, not the service) may only add links to their own existing `avatars` object,
--      at this project's address, in the form the website and app write; no link to a blocked object may
--      stay (guard on providers.photos and photo_url, L1, N1, N2).
--   The old upload form (providers.photos) retires when business owners get the photo manager (S8/S13);
--   until then new old photos show at once and are listed in /admin/photos (N4).
-- Media files written by the Edge Function without a row are deleted by the hourly media sweep ('no_row').
-- consent_version 'import-provider-photos-2026-12' marks copied photos: the owner uploaded them before
-- the consent tick existed; it is not a recorded tick.
--
-- Undo (copied photos stay in `media`; links taken out of providers.photos are in
-- provider_photo_copies.source_url and can be put back by hand before the table is dropped):
--   re-create public.svc_media_sweep_list(int) as in 20261126000100_media_uploads.sql;
--   drop policy "Avatars: admins delete blocked originals" on storage.objects;
--   drop trigger media_imported_removed on public.media; drop trigger providers_photos_queue on public.providers;
--   drop trigger providers_photos_guard on public.providers;
--   drop function public.admin_provider_photo_hide(uuid), public.admin_provider_photo_retry(uuid),
--     public.admin_provider_photo_lines(text, int), public.admin_media_original(uuid), public.my_media_original(uuid),
--     public.admin_provider_photo_copy_status(), public.svc_provider_photo_copy_fail(uuid, text),
--     public.svc_provider_photo_copy_done(uuid, uuid, text, int, int), public.svc_provider_photo_copy_list(int),
--     public.storage_public_url(), private.media_imported_removed(), private.provider_photos_queue(),
--     private.guard_provider_photos(), private.provider_photo_link_ok(text, uuid, boolean),
--     private.avatar_object_exists(text), private.avatar_object_blocked(text), private.provider_photo_object_blocked(text),
--     private.avatars_object_linked(text),
--     private.provider_photo_copies_fill(uuid), private.provider_photo_unlink(uuid, text, boolean),
--     private.avatars_object_name(text, uuid);
--   drop table private.provider_photo_copies, private.blocked_avatar_objects, private.settings;

-- ---------------------------------------------------------------------------
-- 1. This project's storage address, object names, block list, copy lines
-- ---------------------------------------------------------------------------
create table if not exists private.settings (
  key text primary key,
  value text not null check (char_length(value) <= 500),
  updated_at timestamptz not null default now()
);
alter table private.settings enable row level security;
revoke all on private.settings from public, anon, authenticated;

-- The live project's address (already public: it is in apps/web/next.config.ts). Test projects change it.
insert into private.settings (key, value) values ('storage_public_url', 'https://zsymxfommlxqqfywekuy.supabase.co')
on conflict (key) do nothing;

-- The address, for screens that build old-photo links (no secret).
create or replace function public.storage_public_url()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select rtrim(s.value, '/') from private.settings s where s.key = 'storage_public_url';
$$;

revoke all on function public.storage_public_url() from public;
grant execute on function public.storage_public_url() to anon, authenticated;

-- The `avatars` object name of a business photo link: only this project's address, only the form the
-- website and the app write (getPublicUrl), only in the owner's own folder (p_owner null: any folder);
-- no query string, fragment or encoded characters. Else null.
create or replace function private.avatars_object_name(p_url text, p_owner uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_owner is null or s.r[1] = p_owner::text then s.r[1] || '/' || s.r[2] end
  from (select regexp_match(substr(p_url, char_length(b.base) + 1),
          '^/storage/v1/object/public/avatars/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/(business(?:-extra)?-[0-9]{10,16}\.(?:jpg|png|webp))$') as r
        from (select public.storage_public_url() as base) b
        where b.base is not null and p_url is not null and left(p_url, char_length(b.base)) = b.base) s
  where s.r is not null;
$$;

revoke execute on function private.avatars_object_name(text, uuid) from public, anon, authenticated;

create table if not exists private.blocked_avatar_objects (
  name text primary key,
  media_id uuid,
  reason text not null check (reason in ('removed', 'hidden')),
  created_at timestamptz not null default now()
);
alter table private.blocked_avatar_objects enable row level security;
revoke all on private.blocked_avatar_objects from public, anon, authenticated;

create table if not exists private.provider_photo_copies (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers (id) on delete cascade,
  -- 0 = the main photo (photo_url); 1-100 = providers.photos.
  position int not null check (position between 0 and 100),
  source_url text not null check (char_length(source_url) <= 2000),
  -- Null when the link is not one of the owner's own `avatars` links (then skipped, 'not_our_storage').
  object_name text,
  -- May become null when the account (and so the media row) is deleted; the line stays 'copied'.
  media_id uuid references public.media (id) on delete set null,
  state text not null default 'waiting' check (state in ('waiting', 'copied', 'skipped', 'hidden', 'main')),
  reason text check (reason in ('not_our_storage', 'download_failed', 'file_type', 'too_big', 'bad_size',
                                'thumb_too_big', 'too_many', 'owner_gone', 'write_failed', 'blocked')),
  tries int not null default 0 check (tries between 0 and 10),
  claimed_until timestamptz,
  -- When the photo was copied; its `avatars` original is deleted 7 days later (see 3).
  copied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint provider_photo_copies_reason check ((state = 'skipped') = (reason is not null))
);
create unique index if not exists provider_photo_copies_object on private.provider_photo_copies (provider_id, object_name) where object_name is not null;
create unique index if not exists provider_photo_copies_link on private.provider_photo_copies (provider_id, source_url) where object_name is null;
create index if not exists provider_photo_copies_media on private.provider_photo_copies (media_id);
create index if not exists provider_photo_copies_state on private.provider_photo_copies (state, provider_id, position);

-- I1: a project that already ran an earlier version of this file gets the column too.
alter table private.provider_photo_copies add column if not exists copied_at timestamptz;

alter table private.provider_photo_copies enable row level security;
revoke all on private.provider_photo_copies from public, anon, authenticated;

create or replace function private.avatar_object_blocked(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.blocked_avatar_objects b where b.name = p_name);
$$;

create or replace function private.avatar_object_exists(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from storage.objects o where o.bucket_id = 'avatars' and o.name = p_name);
$$;

revoke execute on function private.avatar_object_blocked(text) from public, anon, authenticated;
revoke execute on function private.avatar_object_exists(text) from public, anon, authenticated;

-- Adds a line for every old photo (and the main photo) of real (not sample) businesses that has none
-- yet; one business or all. Photos first, so an object that is both keeps its photos line.
create or replace function private.provider_photo_copies_fill(p_provider uuid default null)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int := 0;
  v_rows int;
begin
  with links as (
    select p.id as provider_id, o.n as position, o.url, private.avatars_object_name(o.url, p.owner_id) as name
    from public.providers p
    cross join lateral unnest(p.photos) with ordinality as o(url, n)
    where not p.is_sample and (p_provider is null or p.id = p_provider)
      and o.url is not null and char_length(o.url) <= 2000 and o.n <= 100
    union all
    select p.id, 0, p.photo_url, private.avatars_object_name(p.photo_url, p.owner_id)
    from public.providers p
    where not p.is_sample and (p_provider is null or p.id = p_provider)
      and p.photo_url is not null and char_length(p.photo_url) <= 2000
  )
  -- One row per object: a photos link (1..) wins over the main photo (0); the first photos link wins
  -- over a later copy of the same object.
  , picked as (
    select distinct on (l.provider_id, l.name) l.provider_id, l.position, l.url, l.name
    from links l
    where l.name is not null
    order by l.provider_id, l.name, (l.position = 0), l.position
  )
  insert into private.provider_photo_copies as c (provider_id, position, source_url, object_name, state, reason)
  select k.provider_id, k.position, k.url, k.name,
         case when private.avatar_object_blocked(k.name) then 'skipped' when k.position = 0 then 'main' else 'waiting' end,
         case when private.avatar_object_blocked(k.name) then 'blocked' end
  from picked k
  -- Security L-a: a 'main' line whose object is later added to photos becomes a waiting photos line,
  -- so it is listed and copied. Every other line stays as it is.
  on conflict (provider_id, object_name) where object_name is not null do update
    set position = excluded.position, source_url = excluded.source_url, state = 'waiting', updated_at = now()
    where c.state = 'main' and excluded.position > 0 and excluded.state = 'waiting';
  get diagnostics v_rows = row_count;
  v_count := v_rows;

  insert into private.provider_photo_copies (provider_id, position, source_url, state, reason)
  select p.id, o.n, o.url, 'skipped', 'not_our_storage'
  from public.providers p
  cross join lateral unnest(p.photos || array[p.photo_url]) with ordinality as o(url, n)
  where not p.is_sample and (p_provider is null or p.id = p_provider)
    and o.url is not null and char_length(o.url) <= 2000 and o.n <= 100
    and private.avatars_object_name(o.url, p.owner_id) is null
  on conflict (provider_id, source_url) where object_name is null do nothing;
  get diagnostics v_rows = row_count;
  return v_count + v_rows;
end;
$$;

-- Takes every link to one object (or one exact link, for links that are not ours) out of a business's
-- photos; the main photo too only when p_main (removing or hiding that object, N5).
create or replace function private.provider_photo_unlink(p_provider uuid, p_name_or_url text, p_main boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.providers p
  set photos = coalesce((select array_agg(u order by n) from unnest(p.photos) with ordinality as o(u, n)
                         where u is distinct from p_name_or_url
                           and private.avatars_object_name(u, p.owner_id) is distinct from p_name_or_url), '{}'),
      photo_url = case when p_main and (p.photo_url = p_name_or_url or private.avatars_object_name(p.photo_url, p.owner_id) = p_name_or_url)
                       then null else p.photo_url end
  where p.id = p_provider;
$$;

revoke execute on function private.provider_photo_copies_fill(uuid) from public, anon, authenticated;
revoke execute on function private.provider_photo_unlink(uuid, text, boolean) from public, anon, authenticated;

select private.provider_photo_copies_fill();

-- ---------------------------------------------------------------------------
-- 2. Triggers on providers (L1, N1, N2): owners add only their own existing avatars uploads at this
--    project's address; no link to a blocked object may stay; new photos are queued at once (QA M3).
-- ---------------------------------------------------------------------------
-- One yes or no for the guard (which runs as the caller): every link must not be blocked; a link that
-- is new must also be one of the owner's own objects that exists here.
create or replace function private.provider_photo_link_ok(p_url text, p_owner uuid, p_new boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_name text := private.avatars_object_name(p_url, p_owner);
begin
  if v_name is not null and private.avatar_object_blocked(v_name) then
    return false;
  end if;
  if not p_new then
    return true;
  end if;
  return v_name is not null and private.avatar_object_exists(v_name);
end;
$$;

revoke execute on function private.provider_photo_link_ok(text, uuid, boolean) from public, anon;
grant execute on function private.provider_photo_link_ok(text, uuid, boolean) to authenticated;

create or replace function private.guard_provider_photos()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_url text;
  v_old text[] := '{}';
begin
  if private.is_trusted() then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    -- N1: null-safe (a null main photo must not switch the checks off).
    v_old := array_remove(coalesce(old.photos, '{}') || array[old.photo_url], null);
  end if;
  for v_url in select u from unnest(array_remove(coalesce(new.photos, '{}') || array[new.photo_url], null)) u loop
    if not private.provider_photo_link_ok(v_url, new.owner_id, not coalesce(v_url = any (v_old), false)) then
      raise exception 'photo_not_allowed' using errcode = 'P0001',
        hint = 'Only photos uploaded here, in your own folder, can be added. A removed photo cannot be added again.';
    end if;
  end loop;
  return new;
end;
$$;

revoke execute on function private.guard_provider_photos() from public, anon, authenticated;

drop trigger if exists providers_photos_guard on public.providers;
create trigger providers_photos_guard
  before insert or update of photos, photo_url on public.providers
  for each row execute function private.guard_provider_photos();

create or replace function private.provider_photos_queue()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.is_sample then
    perform private.provider_photo_copies_fill(new.id);
  end if;
  return null;
end;
$$;

revoke execute on function private.provider_photos_queue() from public, anon, authenticated;

drop trigger if exists providers_photos_queue on public.providers;
create trigger providers_photos_queue
  after insert or update of photos, photo_url on public.providers
  for each row execute function private.provider_photos_queue();

-- ---------------------------------------------------------------------------
-- 3. A copied photo that is removed is removed everywhere (H1, H2, N3)
-- ---------------------------------------------------------------------------
create or replace function private.media_imported_removed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
begin
  for c in select x.provider_id, x.object_name from private.provider_photo_copies x
           where x.media_id = new.id and x.object_name is not null loop
    insert into private.blocked_avatar_objects (name, media_id, reason) values (c.object_name, new.id, 'removed')
    on conflict (name) do nothing;
    perform private.provider_photo_unlink(c.provider_id, c.object_name, true);
  end loop;
  return null;
end;
$$;

revoke execute on function private.media_imported_removed() from public, anon, authenticated;

drop trigger if exists media_imported_removed on public.media;
create trigger media_imported_removed
  after update of state on public.media
  for each row
  when (new.state = 'removed' and old.state <> 'removed' and new.consent_version like 'import-%')
  execute function private.media_imported_removed();

-- The policy runs as the caller; this answers yes or no about one name only.
create or replace function private.provider_photo_object_blocked(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.avatar_object_blocked(p_name);
$$;

revoke execute on function private.provider_photo_object_blocked(text) from public, anon;
grant execute on function private.provider_photo_object_blocked(text) to authenticated;

-- Admins delete blocked originals from `avatars`; owners keep "Owners delete their avatars".
drop policy if exists "Avatars: admins delete blocked originals" on storage.objects;
create policy "Avatars: admins delete blocked originals" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (select private.is_admin()) and private.provider_photo_object_blocked(name));

-- The owner's "Remove" of a copied photo: the blocked original's name, so the owner deletes it too.
create or replace function public.my_media_original(p_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select b.name from private.blocked_avatar_objects b
  join public.media m on m.id = b.media_id
  where b.media_id = p_id and m.owner_id = (select auth.uid()) and m.state = 'removed'
  limit 1;
$$;

revoke all on function public.my_media_original(uuid) from public, anon;
grant execute on function public.my_media_original(uuid) to authenticated;

-- Does any link anywhere still name this `avatars` object? Matched on the path only, without this
-- project's address, so a wrong or missing address setting keeps the file (security review M1b, L1).
-- Tables that a later slice adds (listings photos from S12) are checked only when they exist.
create or replace function private.avatars_object_linked(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_needle text := '/storage/v1/object/public/avatars/' || p_name;
  v_hit boolean;
  r record;
begin
  if p_name is null or p_name = '' then
    return true;
  end if;
  if exists (select 1 from public.providers p
             where strpos(coalesce(p.photo_url, ''), v_needle) > 0
                or exists (select 1 from unnest(p.photos) u where strpos(u, v_needle) > 0)) then
    return true;
  end if;
  for r in
    select v.t, v.c, col.data_type
    from (values ('tour_operators', 'logo_url'), ('trips', 'cover_url'), ('guides', 'photo_url'),
                 ('guide_packages', 'photo_url'), ('shop_products', 'photo_url'), ('listings', 'photos')) as v(t, c)
    join information_schema.columns col
      on col.table_schema = 'public' and col.table_name = v.t and col.column_name = v.c
    where to_regclass('public.' || v.t) is not null
  loop
    if r.data_type = 'ARRAY' then
      execute format('select exists (select 1 from public.%I x where exists (select 1 from unnest(x.%I) u where strpos(u, $1) > 0))', r.t, r.c)
        into v_hit using v_needle;
    else
      execute format('select exists (select 1 from public.%I x where strpos(x.%I, $1) > 0)', r.t, r.c)
        into v_hit using v_needle;
    end if;
    if v_hit then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

revoke execute on function private.avatars_object_linked(text) from public, anon, authenticated;

-- The hourly media sweep also deletes blocked originals still in `avatars` (N3: a failed delete is
-- tried again every hour). Same as 20261126000100 plus the 'blocked' and 'copied_original' parts.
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
    select m.path as name, m.state, private.media_field_bucket(m.field) as bucket_id from public.media m
    union all
    select m.thumb_path, m.state, private.media_field_bucket(m.field) from public.media m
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
    select o.bucket_id, o.name, 'no_row'
    from objs o
    where o.created_at < now() - interval '24 hours'
      and not exists (select 1 from named n where n.name = o.name)
    union all
    select o.bucket_id, o.name, 'blocked'
    from storage.objects o
    join private.blocked_avatar_objects b on b.name = o.name
    where o.bucket_id = 'avatars'
    union all
    -- Originals of copied photos (Walter 2026-11-28; security review M1, L2, L3). S12's section E must
    -- copy this branch exactly. Nothing when the storage address is not set (M1a); every copy of the
    -- object is over 7 days old (L2); no link anywhere still names it, matched without the address so a
    -- wrong setting keeps files (M1b, L1); at most 100 a run (M1c).
    (select o.bucket_id, o.name, 'copied_original'
     from storage.objects o
     where o.bucket_id = 'avatars'
       and public.storage_public_url() is not null
       and exists (select 1 from private.provider_photo_copies c where c.object_name = o.name and c.state = 'copied')
       and not exists (select 1 from private.provider_photo_copies c
                       where c.object_name = o.name and (c.copied_at is null or c.copied_at >= now() - interval '7 days')
                         and c.state = 'copied')
       and not private.avatars_object_linked(o.name)
     order by o.name
     limit 100)
  )
  -- L3: removed, blocked and staged files first; originals of copied photos last.
  select h.bucket_id, h.name, min(h.reason) from hits h group by h.bucket_id, h.name
  order by case min(h.reason) when 'removed' then 0 when 'blocked' then 1 when 'staged' then 2
                              when 'copied_original' then 4 else 3 end, 1, 2
  limit greatest(1, least(coalesce(p_limit, 500), 1000));
$$;

revoke all on function public.svc_media_sweep_list(int) from public, anon, authenticated;
grant execute on function public.svc_media_sweep_list(int) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Service functions for the Edge Function (service role only)
-- ---------------------------------------------------------------------------
-- Leases up to p_limit waiting lines for 5 minutes (L3: two runs never take the same line).
create or replace function public.svc_provider_photo_copy_list(p_limit int default 10)
returns table (copy_id uuid, provider_id uuid, owner_id uuid, object_name text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.provider_photo_copies_fill();
  return query
    with picked as (
      select c.id from private.provider_photo_copies c
      where c.state = 'waiting' and c.object_name is not null
        and (c.claimed_until is null or c.claimed_until < now())
        and not private.avatar_object_blocked(c.object_name)
      order by c.provider_id, c.position
      limit greatest(1, least(coalesce(p_limit, 10), 20))
      for update skip locked
    ), leased as (
      update private.provider_photo_copies c set claimed_until = now() + interval '5 minutes', updated_at = now()
      from picked where c.id = picked.id
      returning c.id, c.provider_id, c.object_name
    )
    select l.id, l.provider_id, p.owner_id, l.object_name
    from leased l join public.providers p on p.id = l.provider_id;
end;
$$;

-- The function could not copy a leased line (N6, QA N7: only a line leased now). download_failed and
-- write_failed are tried again (3 tries in all); every other reason skips the line at once.
create or replace function public.svc_provider_photo_copy_fail(p_copy_id uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  c private.provider_photo_copies;
begin
  if p_reason is null or p_reason not in ('download_failed', 'write_failed', 'file_type', 'too_big', 'bad_size', 'thumb_too_big') then
    raise exception 'Unknown reason' using errcode = '22023';
  end if;
  select * into c from private.provider_photo_copies x where x.id = p_copy_id for update;
  if not found or c.state <> 'waiting' or c.claimed_until is null or c.claimed_until < now() then
    raise exception 'This line is not waiting or not leased' using errcode = '23514';
  end if;
  if p_reason in ('download_failed', 'write_failed') and c.tries + 1 < 3 then
    update private.provider_photo_copies x set tries = c.tries + 1, claimed_until = null, updated_at = now() where x.id = p_copy_id;
    return 'waiting';
  end if;
  update private.provider_photo_copies x
  set state = 'skipped', reason = p_reason, tries = least(c.tries + 1, 10), claimed_until = null, updated_at = now()
  where x.id = p_copy_id;
  return 'skipped';
end;
$$;

-- The function wrote {owner}/{media id}.{ext} and {owner}/{media id}-thumb.{ext} to `media`. Checks the
-- line (waiting, leased, not blocked) and the stored files (type as the name says, photo at most 2 MB,
-- thumbnail at most private.media_thumb_max_bytes(), cache 'max-age=3600'), adds the row and takes the
-- link out of providers.photos. Returns 'copied' or why not (the caller then deletes the two files).
create or replace function public.svc_provider_photo_copy_done(p_copy_id uuid, p_media_id uuid, p_ext text, p_width int, p_height int)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  c private.provider_photo_copies;
  v_owner uuid;
  v_path text;
  v_thumb text;
  v_mime text;
  v_main record;
  v_tmb record;
  v_has_main boolean;
  v_skip text;
begin
  select * into c from private.provider_photo_copies x where x.id = p_copy_id for update;
  if not found or c.state <> 'waiting' or c.claimed_until is null or c.claimed_until < now() then
    return 'not_waiting';
  end if;
  select p.owner_id into v_owner from public.providers p where p.id = c.provider_id;
  v_path := v_owner::text || '/' || p_media_id::text || '.' || p_ext;
  v_thumb := v_owner::text || '/' || p_media_id::text || '-thumb.' || p_ext;
  v_mime := case p_ext when 'webp' then 'image/webp' else 'image/jpeg' end;
  select null::bigint as size, null::text as type, null::text as cache into v_main;
  select null::bigint as size, null::text as type, null::text as cache into v_tmb;
  if p_ext in ('webp', 'jpg') and p_media_id is not null then
    select (o.metadata ->> 'size')::bigint as size, o.metadata ->> 'mimetype' as type, o.metadata ->> 'cacheControl' as cache
      into v_main from storage.objects o where o.bucket_id = 'media' and o.name = v_path;
    select (o.metadata ->> 'size')::bigint as size, o.metadata ->> 'mimetype' as type, o.metadata ->> 'cacheControl' as cache
      into v_tmb from storage.objects o where o.bucket_id = 'media' and o.name = v_thumb;
  end if;

  v_skip := case
    when v_owner is null or not exists (select 1 from public.profiles pr where pr.id = v_owner) then 'owner_gone'
    when private.avatar_object_blocked(c.object_name) then 'blocked'
    when p_ext is null or p_ext not in ('webp', 'jpg') or p_media_id is null then 'file_type'
    when coalesce(p_width, 0) not between 1 and 4000 or coalesce(p_height, 0) not between 1 and 4000 then 'bad_size'
    when v_main.size is null or v_tmb.size is null then 'write_failed'
    when v_main.type is distinct from v_mime or v_tmb.type is distinct from v_mime then 'file_type'
    when v_main.size not between 1 and 2097152 then 'too_big'
    when v_tmb.size not between 1 and private.media_thumb_max_bytes() then 'thumb_too_big'
    when v_main.cache is distinct from 'max-age=3600' or v_tmb.cache is distinct from 'max-age=3600' then 'write_failed'
    when (select count(*) from public.media m
          where m.subject_kind = 'provider' and m.subject_id = c.provider_id and m.field = 'gallery' and m.state <> 'removed') >= 12 then 'too_many'
  end;
  if v_skip = 'write_failed' then
    perform public.svc_provider_photo_copy_fail(p_copy_id, 'write_failed');
    return v_skip;
  elsif v_skip is not null then
    update private.provider_photo_copies x set state = 'skipped', reason = v_skip, claimed_until = null, updated_at = now() where x.id = p_copy_id;
    return v_skip;
  end if;

  v_has_main := exists (select 1 from public.media m
                        where m.subject_kind = 'provider' and m.subject_id = c.provider_id and m.field = 'gallery'
                          and m.is_main and m.state <> 'removed');
  -- Runs as the function owner: private.guard_media() treats it as trusted (its counts still apply).
  insert into public.media (id, owner_id, subject_kind, subject_id, field, path, thumb_path, mime, bytes, width, height,
                            is_main, state, consent_version, consented_at, finished_at)
  values (p_media_id, v_owner, 'provider', c.provider_id, 'gallery', v_path, v_thumb, v_mime, v_main.size, p_width, p_height,
          not v_has_main, 'live', 'import-provider-photos-2026-12', now(), now());
  update private.provider_photo_copies x
  set state = 'copied', media_id = p_media_id, reason = null, claimed_until = null, copied_at = now(), updated_at = now()
  where x.id = p_copy_id;
  -- `media` is now the only gallery source for this photo. The main photo stays (N5).
  perform private.provider_photo_unlink(c.provider_id, c.object_name, false);
  return 'copied';
end;
$$;

revoke all on function public.svc_provider_photo_copy_list(int) from public, anon, authenticated;
revoke all on function public.svc_provider_photo_copy_done(uuid, uuid, text, int, int) from public, anon, authenticated;
revoke all on function public.svc_provider_photo_copy_fail(uuid, text) from public, anon, authenticated;
grant execute on function public.svc_provider_photo_copy_list(int) to service_role;
grant execute on function public.svc_provider_photo_copy_done(uuid, uuid, text, int, int) to service_role;
grant execute on function public.svc_provider_photo_copy_fail(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- 5. Admin functions (two-step session: private.is_admin checks aal2)
-- ---------------------------------------------------------------------------
-- Counts. Fills the list first, so photos added a moment ago are counted (QA M3). The Edge Function
-- also calls it with the admin's own token to make sure the caller is an admin.
create or replace function public.admin_provider_photo_copy_status()
returns table (waiting int, copied int, skipped int, hidden int)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform private.provider_photo_copies_fill();
  return query
    select count(*) filter (where c.state = 'waiting')::int,
           count(*) filter (where c.state = 'copied')::int,
           count(*) filter (where c.state = 'skipped')::int,
           count(*) filter (where c.state = 'hidden')::int
    from private.provider_photo_copies c;
end;
$$;

-- Lines in one state, oldest first: 'skipped' (Try again, Hide), 'waiting' and 'main' (shown now, not
-- checked yet: Hide). Main lines only while that object is still the main photo.
create or replace function public.admin_provider_photo_lines(p_state text default 'skipped', p_limit int default 100)
returns table (id uuid, provider_id uuid, business_name text, object_name text, state text, reason text, tries int, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_state is null or p_state not in ('waiting', 'copied', 'skipped', 'hidden', 'main') then
    raise exception 'Unknown state' using errcode = '22023';
  end if;
  return query
    select c.id, c.provider_id, p.business_name, c.object_name, c.state, c.reason, c.tries, c.updated_at
    from private.provider_photo_copies c join public.providers p on p.id = c.provider_id
    where c.state = p_state
      and (p_state <> 'main' or private.avatars_object_name(p.photo_url, p.owner_id) = c.object_name)
    order by c.updated_at
    limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$$;

-- "Try again" for a skipped line of one of our own objects that is not blocked (not for a file that is
-- not a JPEG or WebP, QA N9).
create or replace function public.admin_provider_photo_retry(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update private.provider_photo_copies c
  set state = 'waiting', reason = null, tries = 0, claimed_until = null, updated_at = now()
  where c.id = p_id and c.state = 'skipped' and c.object_name is not null
    and c.reason not in ('blocked', 'not_our_storage', 'owner_gone', 'file_type')
    and not private.avatar_object_blocked(c.object_name);
  if not found then
    raise exception 'This photo cannot be tried again' using errcode = '23514';
  end if;
end;
$$;

-- "Hide": an old photo or main photo that is not copied leaves the page (links taken out, object
-- blocked). Returns the `avatars` object name to delete (null for a link that is not ours).
create or replace function public.admin_provider_photo_hide(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  c private.provider_photo_copies;
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into c from private.provider_photo_copies x where x.id = p_id for update;
  if not found or c.state not in ('waiting', 'skipped', 'main') then
    raise exception 'This photo cannot be hidden now' using errcode = '23514';
  end if;
  if c.object_name is not null then
    insert into private.blocked_avatar_objects (name, reason) values (c.object_name, 'hidden') on conflict (name) do nothing;
  end if;
  perform private.provider_photo_unlink(c.provider_id, coalesce(c.object_name, c.source_url), true);
  update private.provider_photo_copies x set state = 'hidden', reason = null, claimed_until = null, updated_at = now() where x.id = p_id;
  return c.object_name;
end;
$$;

-- The `avatars` original of a removed copied photo, so the admin action deletes it (H2).
create or replace function public.admin_media_original(p_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return (select b.name from private.blocked_avatar_objects b where b.media_id = p_id limit 1);
end;
$$;

revoke all on function public.admin_provider_photo_copy_status() from public, anon;
revoke all on function public.admin_provider_photo_lines(text, int) from public, anon;
revoke all on function public.admin_provider_photo_retry(uuid) from public, anon;
revoke all on function public.admin_provider_photo_hide(uuid) from public, anon;
revoke all on function public.admin_media_original(uuid) from public, anon;
grant execute on function public.admin_provider_photo_copy_status() to authenticated;
grant execute on function public.admin_provider_photo_lines(text, int) to authenticated;
grant execute on function public.admin_provider_photo_retry(uuid) to authenticated;
grant execute on function public.admin_provider_photo_hide(uuid) to authenticated;
grant execute on function public.admin_media_original(uuid) to authenticated;
