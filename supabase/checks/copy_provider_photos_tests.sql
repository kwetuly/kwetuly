-- Tests for migration 20261203000100_copy_provider_photos.sql (slice S6: copying old business photos
-- into `media`, and "removed everywhere"). Run ONLY on a local or test project, after the S4 media
-- migration and both S6 migrations, in the SQL editor or psql as postgres.
-- Everything runs in one transaction that ends with ROLLBACK. Any failure stops the script with
-- "FAIL: ...". The last line prints "all passed". Storage objects are rows with made-up sizes.
-- QA H1: ids from the private copy table are read into temp tables as postgres first; the service and
-- client roles never read private tables. QA M8: every count is limited to the made-up ids.

begin;

create function pg_temp.expect_error(p_sql text, p_label text, p_message text default null) returns void language plpgsql as $$
declare
  v_ran boolean := false;
  v_message text;
begin
  begin
    execute p_sql;
    v_ran := true;
  exception when others then
    get stacked diagnostics v_message = message_text;
  end;
  if v_ran then
    raise exception 'FAIL: % (should have been refused)', p_label;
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

-- An `avatars` link of owner a1 in the form the website and app write.
create function pg_temp.url(p_file text) returns text language sql immutable as $$
  select 'https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/avatars/a1a1a1a1-0000-4000-8000-0000000000a1/' || p_file;
$$;

grant execute on function pg_temp.expect_error(text, text, text) to anon, authenticated, service_role;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;
grant execute on function pg_temp.url(text) to anon, authenticated, service_role;

-- line ids and the media ids the test "writes" for them (filled as postgres)
create temp table t_lines (k text primary key, id uuid, media uuid default gen_random_uuid()) on commit drop;
grant all on t_lines to anon, authenticated, service_role;
create temp table t_out (k text primary key, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role;

insert into auth.users (id, email, aud, role, raw_user_meta_data)
values ('a1a1a1a1-0000-4000-8000-0000000000a1', 'cp-owner@example.test', 'authenticated', 'authenticated', '{}'),
       ('c3c3c3c3-0000-4000-8000-0000000000c3', 'cp-admin@example.test', 'authenticated', 'authenticated', '{}');
update public.profiles set onboarded_at = now()
where id in ('a1a1a1a1-0000-4000-8000-0000000000a1', 'c3c3c3c3-0000-4000-8000-0000000000c3');
update public.profiles set role = 'admin' where id = 'c3c3c3c3-0000-4000-8000-0000000000c3';

-- Shape --------------------------------------------------------------------------------------
select pg_temp.check(pg_temp.url('business-extra-1700000000001.jpg') is not null
                     and private.avatars_object_name(pg_temp.url('business-extra-1700000000001.jpg'), 'a1a1a1a1-0000-4000-8000-0000000000a1')
                         = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000001.jpg', 'object name of an own link');
select pg_temp.check(private.avatars_object_name(pg_temp.url('business-extra-1700000000001.jpg') || '?v=1', 'a1a1a1a1-0000-4000-8000-0000000000a1') is null, 'a query string is not our form');
select pg_temp.check(private.avatars_object_name(pg_temp.url('business-extra-1700000000001.jpg'), 'c3c3c3c3-0000-4000-8000-0000000000c3') is null, 'another person''s folder');
select pg_temp.check(private.avatars_object_name('https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/sample-media/x.jpg', 'a1a1a1a1-0000-4000-8000-0000000000a1') is null, 'another bucket');
select pg_temp.check(not has_function_privilege('anon', 'public.svc_provider_photo_copy_list(int)', 'execute')
                     and not has_function_privilege('authenticated', 'public.svc_provider_photo_copy_done(uuid, uuid, text, int, int)', 'execute')
                     and not has_function_privilege('authenticated', 'public.svc_provider_photo_copy_fail(uuid, text)', 'execute'),
                     'only the service runs svc_ functions');
select pg_temp.check(not has_table_privilege('authenticated', 'private.provider_photo_copies', 'select')
                     and not has_table_privilege('authenticated', 'private.blocked_avatar_objects', 'select'), 'private tables closed');

-- Businesses: e1 (approved, three old photos: two of ours and one other link), e2 (sample),
-- e3 (approved, already 12 gallery photos), e4 (pending). Made as postgres (trusted, guard passes).
insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status, photos, photo_url)
values ('e1e1e1e1-0000-4000-8000-0000000000e1', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'CP test lodge', 'Arusha', 'lodge', 'approved',
        array[pg_temp.url('business-extra-1700000000001.jpg'), pg_temp.url('business-extra-1700000000002.jpg'), 'https://example.test/elsewhere.jpg'],
        pg_temp.url('business-1700000000000.jpg')),
       ('e3e3e3e3-0000-4000-8000-0000000000e3', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'CP full lodge', 'Arusha', 'lodge', 'approved',
        array[pg_temp.url('business-extra-1700000000009.jpg')], null),
       ('e4e4e4e4-0000-4000-8000-0000000000e4', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'CP pending lodge', 'Arusha', 'lodge', 'pending',
        array[pg_temp.url('business-extra-1700000000010.jpg')], null);
insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status, photos, is_sample)
values ('e2e2e2e2-0000-4000-8000-0000000000e2', 'c3c3c3c3-0000-4000-8000-0000000000c3', 'CP sample lodge', 'Moshi', 'lodge', 'approved',
        array['https://example.test/sample.jpg'], true);
insert into public.media (owner_id, subject_kind, subject_id, field, path, thumb_path, mime, bytes, width, height, state, consent_version, consented_at, finished_at)
select 'a1a1a1a1-0000-4000-8000-0000000000a1', 'provider', 'e3e3e3e3-0000-4000-8000-0000000000e3', 'gallery',
       'a1a1a1a1-0000-4000-8000-0000000000a1/' || x.id || '.webp', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || x.id || '-thumb.webp',
       'image/webp', 1000, 800, 600, 'live', 'photo-consent-2026-11', now(), now()
from (select gen_random_uuid() as id from generate_series(1, 12)) x;

-- 1. Lines: queued by the trigger, safe to fill twice ---------------------------------------
select private.provider_photo_copies_fill();
select private.provider_photo_copies_fill();
select pg_temp.check((select count(*) = 3 from private.provider_photo_copies where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1'),
                     'three lines for e1, filling twice adds nothing');
select pg_temp.check((select state = 'skipped' and reason = 'not_our_storage' and object_name is null from private.provider_photo_copies
                      where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and source_url = 'https://example.test/elsewhere.jpg'),
                     'a link that is not ours is skipped');
select pg_temp.check((select count(*) = 0 from private.provider_photo_copies where provider_id = 'e2e2e2e2-0000-4000-8000-0000000000e2'),
                     'sample businesses are not copied');
insert into t_lines (k, id)
select 'one', id from private.provider_photo_copies where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and position = 1
union all select 'two', id from private.provider_photo_copies where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and position = 2
union all select 'other', id from private.provider_photo_copies where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and position = 3
union all select 'full', id from private.provider_photo_copies where provider_id = 'e3e3e3e3-0000-4000-8000-0000000000e3';

-- 2. Owners add only their own links, never with tricks --------------------------------------
select set_config('request.jwt.claims', '{"sub":"a1a1a1a1-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$update public.providers set photos = photos || array['https://example.test/new.jpg'] where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'$q$,
  'owner adds a link elsewhere', 'photo_not_allowed');
select pg_temp.expect_error($q$update public.providers set photos = photos || array[pg_temp.url('business-extra-1700000000001.jpg') || '?v=1'] where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'$q$,
  'owner adds the same file with ?v=1', 'photo_not_allowed');
select pg_temp.expect_error($q$update public.providers set photo_url = 'https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/avatars/c3c3c3c3-0000-4000-8000-0000000000c3/business-1700000000000.jpg' where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'$q$,
  'owner points at another person''s folder', 'photo_not_allowed');
select pg_temp.expect_error($q$update public.providers set photos = photos || array[pg_temp.url('business-extra-1700000000003.jpg')] where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'$q$,
  'owner links a file that is not in avatars', 'photo_not_allowed');
reset role;
select pg_temp.put('avatars', 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000003.jpg', 50000, 'image/jpeg');
select pg_temp.put('avatars', 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000001.jpg', 50000, 'image/jpeg');
set local role authenticated;
-- Keeping the old links and adding a correct one works; the new photo is queued at once.
update public.providers set photos = photos || array[pg_temp.url('business-extra-1700000000003.jpg')] where id = 'e1e1e1e1-0000-4000-8000-0000000000e1';
reset role;
select pg_temp.check((select state = 'waiting' from private.provider_photo_copies
                      where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and object_name like '%1700000000003.jpg'), 'a new photo is queued at once');
insert into t_lines (k, id) select 'three', id from private.provider_photo_copies
where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and object_name like '%1700000000003.jpg';

-- Files the Edge Function would write for 'one' (fine), 'two' (thumbnail too big), 'full'.
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '.jpg', 50000, 'image/jpeg') from t_lines where k in ('one', 'full');
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '-thumb.jpg', 50000, 'image/jpeg') from t_lines where k in ('one', 'full');
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '.jpg', 400000, 'image/jpeg') from t_lines where k = 'two';
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '-thumb.jpg', 400000, 'image/jpeg') from t_lines where k = 'two';

-- 3. The service: lease, copy, skip, try again ---------------------------------------------
set local role service_role;
select pg_temp.check((select count(*) = 4 from public.svc_provider_photo_copy_list(20) l where l.copy_id in (select id from t_lines)),
                     'waiting lines of e1 and e3 are leased (other links never)');
select pg_temp.check((select count(*) = 0 from public.svc_provider_photo_copy_list(20) l where l.copy_id in (select id from t_lines)),
                     'a second run does not get leased lines');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'one') = 'copied', 'first photo copied');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'one') = 'not_waiting', 'copying again does nothing');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'two') = 'thumb_too_big', 'thumbnail over 300 KB is skipped');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'full') = 'too_many', 'never more than 12 gallery photos');
-- No files: a write failure is tried again (stays waiting), the third failure skips.
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'three') = 'write_failed', 'no stored files');
select pg_temp.check((select public.svc_provider_photo_copy_fail(id, 'download_failed') from t_lines where k = 'three') = 'waiting', 'second failure still waiting');
select pg_temp.check((select public.svc_provider_photo_copy_fail(id, 'download_failed') from t_lines where k = 'three') = 'skipped', 'third failure skips');
select pg_temp.expect_error($q$select public.svc_provider_photo_copy_fail((select id from t_lines where k = 'three'), 'download_failed')$q$, 'fail a line that is not waiting', 'not waiting');
select pg_temp.expect_error($q$select public.svc_provider_photo_copy_fail((select id from t_lines where k = 'one'), 'made_up')$q$, 'unknown reason', 'Unknown reason');
reset role;

select pg_temp.check((select state = 'live' and is_main and field = 'gallery' and subject_kind = 'provider' from public.media
                      where id = (select media from t_lines where k = 'one')), 'copied photo is a live gallery photo and the main one');
select pg_temp.check((select reason = 'thumb_too_big' from private.provider_photo_copies where id = (select id from t_lines where k = 'two')), 'reason recorded');
select pg_temp.check((select tries = 3 and reason = 'download_failed' from private.provider_photo_copies where id = (select id from t_lines where k = 'three')), 'three tries recorded');
select pg_temp.check((select not (pg_temp.url('business-extra-1700000000001.jpg') = any (photos)) and pg_temp.url('business-extra-1700000000002.jpg') = any (photos)
                      from public.providers where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'), 'a copied link leaves providers.photos; others stay');

-- 4. Admin: status needs a two-step session; try again; hide --------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.expect_error($q$select * from public.admin_provider_photo_copy_status()$q$, 'anon reads the copy status');
reset role;
select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select * from public.admin_provider_photo_copy_status()$q$, 'admin without two-step session', 'forbidden');
reset role;
select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.check((select copied >= 1 and skipped >= 4 from public.admin_provider_photo_copy_status()), 'status counts');
select pg_temp.check((select count(*) >= 4 from public.admin_provider_photo_lines('skipped', 500) l where l.id in (select id from t_lines)), 'skipped lines listed');
select public.admin_provider_photo_retry(id) from t_lines where k = 'two';
select pg_temp.expect_error($q$select public.admin_provider_photo_retry((select id from t_lines where k = 'other'))$q$, 'a link that is not ours cannot be tried again', 'cannot be tried again');
insert into t_out (k, v) select 'hidden', public.admin_provider_photo_hide(id) from t_lines where k = 'other';
reset role;
select pg_temp.check((select state = 'waiting' and tries = 0 from private.provider_photo_copies where id = (select id from t_lines where k = 'two')), 'try again makes it waiting');
select pg_temp.check((select not ('https://example.test/elsewhere.jpg' = any (photos)) from public.providers where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'),
                     'hide takes the link off the page');

-- 5. Removed everywhere (H1, H2) -------------------------------------------------------------
-- The main photo (photo_url) is the same file as 'one' for this check.
update public.providers set photo_url = pg_temp.url('business-extra-1700000000001.jpg') where id = 'e1e1e1e1-0000-4000-8000-0000000000e1';
select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.check((select cardinality(paths) = 2 from public.admin_check_media((select media from t_lines where k = 'one'), 'removed', 'admin')), 'admin removes the copied photo');
insert into t_out (k, v) select 'original', public.admin_media_original(media) from t_lines where k = 'one';
reset role;
select pg_temp.check((select v = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000001.jpg' from t_out where k = 'original'), 'the original''s name comes back for deleting');
select pg_temp.check(exists (select 1 from private.blocked_avatar_objects where name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000001.jpg'), 'the original is blocked');
select pg_temp.check((select photo_url is null from public.providers where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'), 'the main photo link to it is gone too');

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check((select count(*) = 0 from public.media where id = (select media from t_lines where k = 'one')), 'the removed copied photo is not public');
select pg_temp.check((select not (pg_temp.url('business-extra-1700000000001.jpg') = any (photos)) from public.providers where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'),
                     'the old link is not on the page either');
reset role;

select set_config('request.jwt.claims', '{"sub":"a1a1a1a1-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$update public.providers set photos = photos || array[pg_temp.url('business-extra-1700000000001.jpg')] where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'$q$,
  'owner adds the removed photo again', 'photo_not_allowed');
select pg_temp.expect_error($q$update public.providers set photo_url = pg_temp.url('business-extra-1700000000001.jpg') where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'$q$,
  'owner makes the removed photo the main photo', 'photo_not_allowed');
reset role;

-- Even when a trusted writer puts the blocked object back on another business, the copier skips it.
insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status, photos)
values ('e5e5e5e5-0000-4000-8000-0000000000e5', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'CP second lodge', 'Arusha', 'lodge', 'approved',
        array[pg_temp.url('business-extra-1700000000001.jpg')]);
select pg_temp.check((select state = 'skipped' and reason = 'blocked' from private.provider_photo_copies where provider_id = 'e5e5e5e5-0000-4000-8000-0000000000e5'),
                     'a blocked object is never queued');
set local role service_role;
select pg_temp.check((select count(*) = 0 from public.svc_provider_photo_copy_list(20) l where l.provider_id = 'e5e5e5e5-0000-4000-8000-0000000000e5'),
                     'the copier never gets a blocked object');
reset role;

select 'all passed';

rollback;
