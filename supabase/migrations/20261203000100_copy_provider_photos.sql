-- STATUS: NOT APPLIED anywhere. WALTER APPROVES BEFORE THIS RUNS ON LIVE. Run it on a test project first,
-- then supabase/checks/content_reports_tests.sql (part 5 tests this file), then the security advisors.
-- Needs: 20261126000100_media_uploads.sql, 20261203000000_content_reports.sql (order only),
-- 20261016000200_business_listings.sql (providers.photos).
--
-- Slice S6: copy the old business photos (providers.photos, public URLs in the `avatars` bucket) into
-- `media` (subject provider, field gallery, state live, in their order, at most 12). Safe to run twice.
--
-- SQL cannot copy files in Storage, so this file only makes the list and the rules; the files are
-- copied by the `media-copy-provider-photos` Edge Function, started by an admin from /admin/photos:
--   1. private.provider_photo_copies: one line per old photo (provider, position, URL), state
--      waiting, copied or skipped. Filled here and again on every run (insert ... on conflict do
--      nothing), so photos added later through the old form are picked up too.
--   2. The function downloads each photo from `avatars` (only URLs of this project's own `avatars`
--      bucket; anything else is skipped), removes metadata and reads the size with the same byte
--      check as media-finish, writes it to `media` twice (photo and thumbnail: there is no image
--      library in the Edge Function to make a smaller one), then calls svc_provider_photo_copy_done(),
--      which checks the stored files and adds the media row as 'live'.
--   3. public.provider_photos_not_copied(provider) gives the old photos that are not in `media` yet,
--      so business pages show both during the change.
-- Sample businesses are left out: their stock photos keep their credit lines (sample_media_credits),
-- which are matched by the old URL.
-- consent_version 'import-provider-photos-2026-12' marks copied photos: the owner uploaded them before
-- the consent tick existed; it is not a recorded tick.
--
-- Undo (copied photos stay in `media`; remove them with admin_check_media if wanted):
--   drop function public.provider_photos_not_copied(uuid), public.admin_provider_photo_copy_status(),
--     public.svc_provider_photo_copy_skip(uuid, text),
--     public.svc_provider_photo_copy_done(uuid, uuid, text, int, int),
--     public.svc_provider_photo_copy_list(int), private.provider_photo_copies_fill();
--   drop table private.provider_photo_copies;

create table private.provider_photo_copies (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references public.providers (id) on delete cascade,
  position int not null check (position between 1 and 12),
  source_url text not null check (char_length(source_url) <= 2000),
  media_id uuid references public.media (id) on delete set null,
  state text not null default 'waiting' check (state in ('waiting', 'copied', 'skipped')),
  reason text check (reason in ('not_our_storage', 'download_failed', 'file_type', 'too_big', 'bad_size', 'too_many', 'owner_gone', 'write_failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider_id, source_url),
  -- media_id may become null when the account (and so the media row) is deleted; the line stays 'copied'.
  constraint provider_photo_copies_reason check ((state = 'skipped') = (reason is not null))
);

alter table private.provider_photo_copies enable row level security;
revoke all on private.provider_photo_copies from public, anon, authenticated;

-- Adds a line for every old photo of a real (not sample) business that has none yet.
create or replace function private.provider_photo_copies_fill()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  insert into private.provider_photo_copies (provider_id, position, source_url)
  select p.id, o.n, o.url
  from public.providers p
  cross join lateral unnest(p.photos) with ordinality as o(url, n)
  where not p.is_sample and o.n <= 12 and o.url is not null and char_length(o.url) <= 2000
  on conflict (provider_id, source_url) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function private.provider_photo_copies_fill() from public, anon, authenticated;

select private.provider_photo_copies_fill();

-- ---------------------------------------------------------------------------
-- Service functions for the Edge Function (service role only)
-- ---------------------------------------------------------------------------
create or replace function public.svc_provider_photo_copy_list(p_limit int default 10)
returns table (copy_id uuid, provider_id uuid, owner_id uuid, source_url text, position int)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.provider_photo_copies_fill();
  return query
    select c.id, c.provider_id, p.owner_id, c.source_url, c.position
    from private.provider_photo_copies c
    join public.providers p on p.id = c.provider_id
    where c.state = 'waiting'
    order by c.provider_id, c.position
    limit greatest(1, least(coalesce(p_limit, 10), 20));
end;
$$;

-- The function wrote {owner}/{media id}.{ext} and {owner}/{media id}-thumb.{ext} to `media`. Checks
-- the stored files (type as the name says, at most 2 MB each, cache 'max-age=3600') and adds the row.
-- Returns 'copied' or the reason it was skipped (the caller then deletes the two files).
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
begin
  select * into c from private.provider_photo_copies x where x.id = p_copy_id for update;
  if not found or c.state <> 'waiting' then
    return 'not_waiting';
  end if;
  select p.owner_id into v_owner from public.providers p where p.id = c.provider_id;
  if v_owner is null or not exists (select 1 from public.profiles pr where pr.id = v_owner) then
    update private.provider_photo_copies x set state = 'skipped', reason = 'owner_gone', updated_at = now() where x.id = p_copy_id;
    return 'owner_gone';
  end if;
  if p_ext is null or p_ext not in ('webp', 'jpg') or p_media_id is null then
    update private.provider_photo_copies x set state = 'skipped', reason = 'file_type', updated_at = now() where x.id = p_copy_id;
    return 'file_type';
  end if;
  if coalesce(p_width, 0) not between 1 and 4000 or coalesce(p_height, 0) not between 1 and 4000 then
    update private.provider_photo_copies x set state = 'skipped', reason = 'bad_size', updated_at = now() where x.id = p_copy_id;
    return 'bad_size';
  end if;
  v_path := v_owner::text || '/' || p_media_id::text || '.' || p_ext;
  v_thumb := v_owner::text || '/' || p_media_id::text || '-thumb.' || p_ext;
  v_mime := case p_ext when 'webp' then 'image/webp' else 'image/jpeg' end;
  select (o.metadata ->> 'size')::bigint as size, o.metadata ->> 'mimetype' as type, o.metadata ->> 'cacheControl' as cache
    into v_main from storage.objects o where o.bucket_id = 'media' and o.name = v_path;
  select (o.metadata ->> 'size')::bigint as size, o.metadata ->> 'mimetype' as type, o.metadata ->> 'cacheControl' as cache
    into v_tmb from storage.objects o where o.bucket_id = 'media' and o.name = v_thumb;
  if v_main.size is null or v_tmb.size is null then
    update private.provider_photo_copies x set state = 'skipped', reason = 'write_failed', updated_at = now() where x.id = p_copy_id;
    return 'write_failed';
  end if;
  if v_main.type is distinct from v_mime or v_tmb.type is distinct from v_mime then
    update private.provider_photo_copies x set state = 'skipped', reason = 'file_type', updated_at = now() where x.id = p_copy_id;
    return 'file_type';
  end if;
  if v_main.size not between 1 and 2097152 or v_tmb.size not between 1 and 2097152 then
    update private.provider_photo_copies x set state = 'skipped', reason = 'too_big', updated_at = now() where x.id = p_copy_id;
    return 'too_big';
  end if;
  if v_main.cache is distinct from 'max-age=3600' or v_tmb.cache is distinct from 'max-age=3600' then
    update private.provider_photo_copies x set state = 'skipped', reason = 'write_failed', updated_at = now() where x.id = p_copy_id;
    return 'write_failed';
  end if;
  if (select count(*) from public.media m
      where m.subject_kind = 'provider' and m.subject_id = c.provider_id and m.field = 'gallery' and m.state <> 'removed') >= 12 then
    update private.provider_photo_copies x set state = 'skipped', reason = 'too_many', updated_at = now() where x.id = p_copy_id;
    return 'too_many';
  end if;
  v_has_main := exists (select 1 from public.media m
                        where m.subject_kind = 'provider' and m.subject_id = c.provider_id and m.field = 'gallery'
                          and m.is_main and m.state <> 'removed');
  -- Runs as the function owner: private.guard_media() treats it as trusted (counts still apply).
  insert into public.media (id, owner_id, subject_kind, subject_id, field, path, thumb_path, mime, bytes, width, height,
                            is_main, state, consent_version, consented_at, finished_at)
  values (p_media_id, v_owner, 'provider', c.provider_id, 'gallery', v_path, v_thumb, v_mime, v_main.size, p_width, p_height,
          not v_has_main, 'live', 'import-provider-photos-2026-12', now(), now());
  update private.provider_photo_copies x set state = 'copied', media_id = p_media_id, reason = null, updated_at = now()
  where x.id = p_copy_id;
  return 'copied';
end;
$$;

create or replace function public.svc_provider_photo_copy_skip(p_copy_id uuid, p_reason text)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.provider_photo_copies x
  set state = 'skipped', reason = p_reason, updated_at = now()
  where x.id = p_copy_id and x.state = 'waiting'
    and p_reason in ('not_our_storage', 'download_failed', 'file_type', 'too_big', 'bad_size', 'write_failed');
$$;

revoke all on function public.svc_provider_photo_copy_list(int) from public, anon, authenticated;
revoke all on function public.svc_provider_photo_copy_done(uuid, uuid, text, int, int) from public, anon, authenticated;
revoke all on function public.svc_provider_photo_copy_skip(uuid, text) from public, anon, authenticated;
grant execute on function public.svc_provider_photo_copy_list(int) to service_role;
grant execute on function public.svc_provider_photo_copy_done(uuid, uuid, text, int, int) to service_role;
grant execute on function public.svc_provider_photo_copy_skip(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Admin: how far the copy is (two-step session). The Edge Function also calls it with the admin's
-- own token to make sure the caller is an admin.
-- ---------------------------------------------------------------------------
create or replace function public.admin_provider_photo_copy_status()
returns table (waiting int, copied int, skipped int)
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
    select count(*) filter (where c.state = 'waiting')::int,
           count(*) filter (where c.state = 'copied')::int,
           count(*) filter (where c.state = 'skipped')::int
    from private.provider_photo_copies c;
end;
$$;

revoke all on function public.admin_provider_photo_copy_status() from public, anon;
grant execute on function public.admin_provider_photo_copy_status() to authenticated;

-- ---------------------------------------------------------------------------
-- Public: the old photos of an approved business that are not in `media` yet (in their order).
-- Sample businesses get all their old photos (they are never copied).
-- ---------------------------------------------------------------------------
create or replace function public.provider_photos_not_copied(p_provider uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(o.url order by o.n), '{}')
  from public.providers p
  cross join lateral unnest(p.photos) with ordinality as o(url, n)
  where p.id = p_provider and p.verification_status = 'approved'
    and not exists (select 1 from private.provider_photo_copies c
                    where c.provider_id = p.id and c.source_url = o.url and c.state = 'copied');
$$;

revoke all on function public.provider_photos_not_copied(uuid) from public;
grant execute on function public.provider_photos_not_copied(uuid) to anon, authenticated;
