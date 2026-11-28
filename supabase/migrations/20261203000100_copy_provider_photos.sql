-- STATUS: NOT APPLIED anywhere. WALTER APPROVES BEFORE THIS RUNS ON LIVE. Run it on a test project first,
-- then supabase/checks/copy_provider_photos_tests.sql, then the security advisors.
-- Needs: 20261126000100_media_uploads.sql, 20261203000000_content_reports.sql (order only),
-- 20261016000200_business_listings.sql (providers.photos), 20261012000100_private_helpers.sql (is_trusted).
--
-- Slice S6: copy the old business photos (providers.photos, public URLs in the `avatars` bucket) into
-- `media` (subject provider, field gallery, state live, in their order, at most 12). Safe to run twice.
-- Changes after the S6 security review (H1, H2, M1-M3, L1, L3) and QA (H1-H2, M3-M4, L7).
--
-- Every old photo is matched on its `avatars` OBJECT NAME ({owner id}/business[-extra]-{digits}.{ext}),
-- never on the raw link, so the same file under another link (?v=1, other spelling) is the same photo.
--   1. private.provider_photo_copies: one line per old photo of a real (not sample) business: waiting,
--      copied, skipped (with a reason; an admin may try again or hide it) or hidden. Kept up to date by a
--      trigger on providers, so photos added later through the old form are queued at once.
--   2. The `media-copy-provider-photos` Edge Function (started by an admin) leases up to 20 waiting lines
--      (for update skip locked, 5 minutes), downloads each object from `avatars`, runs the same byte
--      check as media-finish and writes it to `media`. The thumbnail is the same file and must be within
--      private.media_thumb_max_bytes() (300 KB); bigger photos are skipped ('thumb_too_big') and stay
--      old photos until the owner uploads them again through the photo manager. Then
--      svc_provider_photo_copy_done() checks the stored files, adds the media row ('live') and takes the
--      link out of providers.photos, so `media` is the only place the photo is shown from.
--      A download or write that fails is tried again up to 3 times.
--   3. Removed everywhere (H1, H2): when a copied photo becomes 'removed' (admin, report, owner, sweep),
--      a trigger puts its object name in private.blocked_avatar_objects and takes every link to it out of
--      providers.photos and photo_url. Admins may then delete the original in `avatars` (storage policy
--      below); the admin photo action does that right away. A blocked object can never be added again
--      or copied again.
--   4. Owners (not admins, not the service) may only add links to their own `avatars` folder in the
--      form the website and app write (guard on providers.photos and photo_url, L1).
-- Media files written by the Edge Function without a row (a failure between writing and the row) are
-- deleted by the hourly media sweep ('no_row' after 24 hours, 20261126000100).
-- consent_version 'import-provider-photos-2026-12' marks copied photos: the owner uploaded them before
-- the consent tick existed; it is not a recorded tick.
--
-- Undo (copied photos stay in `media`; links taken out of providers.photos are in
-- provider_photo_copies.source_url and can be put back by hand before the table is dropped):
--   drop policy "Avatars: admins delete blocked originals" on storage.objects;
--   drop trigger media_imported_removed on public.media; drop trigger providers_photos_queue on public.providers;
--   drop trigger providers_photos_guard on public.providers;
--   drop function public.admin_provider_photo_hide(uuid), public.admin_provider_photo_retry(uuid),
--     public.admin_provider_photo_lines(text, int), public.admin_media_original(uuid),
--     public.admin_provider_photo_copy_status(), public.svc_provider_photo_copy_fail(uuid, text),
--     public.svc_provider_photo_copy_done(uuid, uuid, text, int, int), public.svc_provider_photo_copy_list(int),
--     private.media_imported_removed(), private.provider_photos_queue(), private.guard_provider_photos(),
--     private.avatar_object_exists(text), private.avatar_object_blocked(text),
--     private.provider_photo_copies_fill(uuid), private.provider_photo_unlink(uuid, text),
--     private.avatars_object_name(text, uuid);
--   drop table private.provider_photo_copies, private.blocked_avatar_objects;

-- ---------------------------------------------------------------------------
-- 1. Object names, block list, copy lines
-- ---------------------------------------------------------------------------
-- The `avatars` object name of a business photo link, only in the form the website and the app write
-- (supabase.storage.from('avatars').getPublicUrl(...)) and only in the owner's own folder; else null.
-- No query string or fragment, no encoded characters.
create or replace function private.avatars_object_name(p_url text, p_owner uuid)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when m[1] = p_owner::text then m[1] || '/' || m[2] end
  from (select regexp_match(coalesce(p_url, ''),
          '^https://[a-z0-9-]+(\.[a-z0-9-]+)*/storage/v1/object/public/avatars/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/(business(-extra)?-[0-9]{10,16}\.(jpg|png|webp))$') as r) s,
       lateral (select array[s.r[2], s.r[3]] as m) x
  where s.r is not null;
$$;

revoke execute on function private.avatars_object_name(text, uuid) from public;
grant execute on function private.avatars_object_name(text, uuid) to authenticated;

create table private.blocked_avatar_objects (
  name text primary key,
  media_id uuid,
  reason text not null check (reason in ('removed', 'hidden')),
  created_at timestamptz not null default now()
);
alter table private.blocked_avatar_objects enable row level security;
revoke all on private.blocked_avatar_objects from public, anon, authenticated;

create table private.provider_photo_copies (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers (id) on delete cascade,
  position int not null check (position between 1 and 100),
  source_url text not null check (char_length(source_url) <= 2000),
  -- Null when the link is not one of the owner's own `avatars` links (then skipped, 'not_our_storage').
  object_name text,
  -- May become null when the account (and so the media row) is deleted; the line stays 'copied'.
  media_id uuid references public.media (id) on delete set null,
  state text not null default 'waiting' check (state in ('waiting', 'copied', 'skipped', 'hidden')),
  reason text check (reason in ('not_our_storage', 'download_failed', 'file_type', 'too_big', 'bad_size',
                                'thumb_too_big', 'too_many', 'owner_gone', 'write_failed', 'blocked')),
  tries int not null default 0 check (tries between 0 and 10),
  claimed_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint provider_photo_copies_reason check ((state = 'skipped') = (reason is not null))
);
create unique index provider_photo_copies_object on private.provider_photo_copies (provider_id, object_name) where object_name is not null;
create unique index provider_photo_copies_link on private.provider_photo_copies (provider_id, source_url) where object_name is null;
create index provider_photo_copies_media on private.provider_photo_copies (media_id);
create index provider_photo_copies_state on private.provider_photo_copies (state, provider_id, position);

alter table private.provider_photo_copies enable row level security;
revoke all on private.provider_photo_copies from public, anon, authenticated;

-- Adds a line for every old photo of real (not sample) businesses that has none yet; one business or all.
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
  insert into private.provider_photo_copies (provider_id, position, source_url, object_name, state, reason)
  select p.id, o.n, o.url, x.name,
         case when exists (select 1 from private.blocked_avatar_objects b where b.name = x.name) then 'skipped' else 'waiting' end,
         case when exists (select 1 from private.blocked_avatar_objects b where b.name = x.name) then 'blocked' end
  from public.providers p
  cross join lateral unnest(p.photos) with ordinality as o(url, n)
  cross join lateral (select private.avatars_object_name(o.url, p.owner_id) as name) x
  where not p.is_sample and (p_provider is null or p.id = p_provider)
    and o.url is not null and char_length(o.url) <= 2000 and o.n <= 100 and x.name is not null
  on conflict (provider_id, object_name) where object_name is not null do nothing;
  get diagnostics v_rows = row_count;
  v_count := v_rows;
  insert into private.provider_photo_copies (provider_id, position, source_url, state, reason)
  select p.id, o.n, o.url, 'skipped', 'not_our_storage'
  from public.providers p
  cross join lateral unnest(p.photos) with ordinality as o(url, n)
  where not p.is_sample and (p_provider is null or p.id = p_provider)
    and o.url is not null and char_length(o.url) <= 2000 and o.n <= 100
    and private.avatars_object_name(o.url, p.owner_id) is null
  on conflict (provider_id, source_url) where object_name is null do nothing;
  get diagnostics v_rows = row_count;
  return v_count + v_rows;
end;
$$;

-- Takes every link to one object (or one exact link, for links that are not ours) out of a business's
-- photos and main photo.
create or replace function private.provider_photo_unlink(p_provider uuid, p_name_or_url text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.providers p
  set photos = coalesce((select array_agg(u order by n) from unnest(p.photos) with ordinality as o(u, n)
                         where u is distinct from p_name_or_url
                           and private.avatars_object_name(u, p.owner_id) is distinct from p_name_or_url), '{}'),
      photo_url = case when p.photo_url = p_name_or_url or private.avatars_object_name(p.photo_url, p.owner_id) = p_name_or_url
                       then null else p.photo_url end
  where p.id = p_provider;
$$;

revoke execute on function private.provider_photo_copies_fill(uuid) from public, anon, authenticated;
revoke execute on function private.provider_photo_unlink(uuid, text) from public, anon, authenticated;

select private.provider_photo_copies_fill();

-- ---------------------------------------------------------------------------
-- 2. Triggers on providers: owners add only their own avatars links, never a blocked one (L1);
--    new photos are queued at once (QA M3).
-- ---------------------------------------------------------------------------
create or replace function private.guard_provider_photos()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_url text;
  v_name text;
begin
  if private.is_trusted() then
    return new;
  end if;
  for v_url in
    select u from unnest(coalesce(new.photos, '{}') || array[new.photo_url]) u
    where u is not null
      and (tg_op = 'INSERT' or not (u = any (coalesce(old.photos, '{}') || array[old.photo_url])))
  loop
    v_name := private.avatars_object_name(v_url, new.owner_id);
    -- The object must be in this project's `avatars` bucket (the link's host is not checked here).
    if v_name is null or private.avatar_object_blocked(v_name) or not private.avatar_object_exists(v_name) then
      raise exception 'photo_not_allowed' using errcode = 'P0001',
        hint = 'Only photos uploaded here, in your own folder, can be added.';
    end if;
  end loop;
  return new;
end;
$$;

-- Yes or no about one object name (the guard runs as the caller, who cannot read the block list).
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

revoke execute on function private.avatar_object_blocked(text) from public, anon;
grant execute on function private.avatar_object_blocked(text) to authenticated;
revoke execute on function private.avatar_object_exists(text) from public, anon;
grant execute on function private.avatar_object_exists(text) to authenticated;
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
  after insert or update of photos on public.providers
  for each row execute function private.provider_photos_queue();

-- ---------------------------------------------------------------------------
-- 3. A copied photo that is removed is removed everywhere (H1, H2)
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
    perform private.provider_photo_unlink(c.provider_id, c.object_name);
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

-- Admins delete blocked originals from `avatars` (owners keep "Owners delete their avatars").
drop policy if exists "Avatars: admins delete blocked originals" on storage.objects;
create policy "Avatars: admins delete blocked originals" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (select private.is_admin()) and private.avatar_object_blocked(name));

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
  set state = 'copied', media_id = p_media_id, reason = null, claimed_until = null, updated_at = now()
  where x.id = p_copy_id;
  -- `media` is now the only place this photo is shown from.
  perform private.provider_photo_unlink(c.provider_id, c.object_name);
  return 'copied';
end;
$$;

-- The function could not copy a line. download_failed and write_failed are tried again (3 tries in
-- all, QA M4); every other reason skips the line at once. Unknown reasons and lines not leased are
-- refused.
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
  if not found or c.state <> 'waiting' then
    raise exception 'This line is not waiting' using errcode = '23514';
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

-- Lines in one state (the admin page lists 'skipped' with "Try again" and "Hide"), oldest first.
create or replace function public.admin_provider_photo_lines(p_state text default 'skipped', p_limit int default 100)
returns table (id uuid, provider_id uuid, business_name text, source_url text, object_name text, state text, reason text, tries int, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select c.id, c.provider_id, p.business_name, c.source_url, c.object_name, c.state, c.reason, c.tries, c.updated_at
    from private.provider_photo_copies c join public.providers p on p.id = c.provider_id
    where c.state = p_state
    order by c.updated_at
    limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$$;

-- "Try again" for a skipped line of one of our own objects that is not blocked.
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
    and c.reason not in ('blocked', 'not_our_storage', 'owner_gone')
    and not private.avatar_object_blocked(c.object_name);
  if not found then
    raise exception 'This photo cannot be tried again' using errcode = '23514';
  end if;
end;
$$;

-- "Hide": an old photo that is not copied leaves the page (links taken out, object blocked). Returns
-- the `avatars` object name to delete (null for a link that is not ours).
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
  if not found or c.state not in ('waiting', 'skipped') then
    raise exception 'This photo cannot be hidden now' using errcode = '23514';
  end if;
  if c.object_name is not null then
    insert into private.blocked_avatar_objects (name, reason) values (c.object_name, 'hidden') on conflict (name) do nothing;
  end if;
  perform private.provider_photo_unlink(c.provider_id, coalesce(c.object_name, c.source_url));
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
