-- Tests for migration 20261203000100_copy_provider_photos.sql (slice S6: copying old business photos
-- into `media`, and "removed everywhere"). Run ONLY on a local or test project, after the S4 media
-- migration and both S6 migrations, in the SQL editor or psql as postgres.
-- Everything runs in one transaction that ends with ROLLBACK. Any failure stops the script with
-- "FAIL: ...". The last line prints "all passed". Storage objects are rows with made-up sizes.
-- QA H1: ids from the private copy table are read into temp tables as postgres first; the service and
-- client roles never read private tables. QA M8: every count is limited to the made-up ids.
-- The storage address is set to a made-up one for this run only (rolled back at the end).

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

-- An `avatars` link of owner a1 in the form the website and app write, at the made-up address.
create function pg_temp.url(p_file text) returns text language sql immutable as $$
  select 'https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/avatars/a1a1a1a1-0000-4000-8000-0000000000a1/' || p_file;
$$;

-- line ids and the media ids the test "writes" for them (filled as postgres)
create temp table t_lines (k text primary key, id uuid, media uuid default gen_random_uuid()) on commit drop;
grant all on t_lines to anon, authenticated, service_role;
create temp table t_out (k text primary key, v text) on commit drop;
grant all on t_out to anon, authenticated, service_role;
-- line ids the service has leased in this run
create temp table t_leased (id uuid primary key) on commit drop;
grant all on t_leased to service_role;

-- QA N3: leases (as the service) until every line in p_keys is leased; other lines on a test project
-- may come first. Lines in p_keys are first forgotten, so a line can be leased again after a failure.
create function pg_temp.lease(p_keys text[]) returns void language plpgsql as $$
declare
  v_got int;
  v_rounds int := 0;
begin
  delete from t_leased where id in (select l.id from t_lines l where l.k = any (p_keys));
  loop
    exit when not exists (select 1 from t_lines l where l.k = any (p_keys) and l.id not in (select id from t_leased));
    with got as (select x.copy_id from public.svc_provider_photo_copy_list(20) x),
         ins as (insert into t_leased (id) select copy_id from got on conflict do nothing)
    select count(*) into v_got from got;
    v_rounds := v_rounds + 1;
    if v_got = 0 or v_rounds > 500 then
      raise exception 'FAIL: could not lease %', p_keys;
    end if;
  end loop;
end $$;

grant execute on function pg_temp.expect_error(text, text, text) to anon, authenticated, service_role;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;
grant execute on function pg_temp.url(text) to anon, authenticated, service_role;
grant execute on function pg_temp.lease(text[]) to service_role;

update private.settings set value = 'https://abcdefghijklmnopqrst.supabase.co' where key = 'storage_public_url';

insert into auth.users (id, email, aud, role, raw_user_meta_data)
values ('a1a1a1a1-0000-4000-8000-0000000000a1', 'cp-owner@example.test', 'authenticated', 'authenticated', '{}'),
       ('c3c3c3c3-0000-4000-8000-0000000000c3', 'cp-admin@example.test', 'authenticated', 'authenticated', '{}');
update public.profiles set onboarded_at = now()
where id in ('a1a1a1a1-0000-4000-8000-0000000000a1', 'c3c3c3c3-0000-4000-8000-0000000000c3');
update public.profiles set role = 'admin' where id = 'c3c3c3c3-0000-4000-8000-0000000000c3';

-- Shape --------------------------------------------------------------------------------------
select pg_temp.check(private.avatars_object_name(pg_temp.url('business-extra-1700000000001.jpg'), 'a1a1a1a1-0000-4000-8000-0000000000a1')
                         = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000001.jpg', 'object name of an own link');
select pg_temp.check(private.avatars_object_name(pg_temp.url('business-extra-1700000000001.jpg') || '?v=1', 'a1a1a1a1-0000-4000-8000-0000000000a1') is null, 'a query string is not our form');
select pg_temp.check(private.avatars_object_name(pg_temp.url('business-extra-1700000000001.jpg'), 'c3c3c3c3-0000-4000-8000-0000000000c3') is null, 'another person''s folder');
select pg_temp.check(private.avatars_object_name('https://abcdefghijklmnopqrst.supabase.co/storage/v1/object/public/sample-media/x.jpg', 'a1a1a1a1-0000-4000-8000-0000000000a1') is null, 'another bucket');
select pg_temp.check(private.avatars_object_name(replace(pg_temp.url('business-extra-1700000000001.jpg'), 'abcdefghijklmnopqrst', 'otherprojectrefxxxxx'), 'a1a1a1a1-0000-4000-8000-0000000000a1') is null,
                     'another project''s address (N2)');
select pg_temp.check(public.storage_public_url() = 'https://abcdefghijklmnopqrst.supabase.co', 'storage_public_url gives the set address');
select pg_temp.check(has_function_privilege('anon', 'public.storage_public_url()', 'execute'), 'screens may read the address');
select pg_temp.check(not has_function_privilege('anon', 'public.svc_provider_photo_copy_list(int)', 'execute')
                     and not has_function_privilege('authenticated', 'public.svc_provider_photo_copy_done(uuid, uuid, text, int, int)', 'execute')
                     and not has_function_privilege('authenticated', 'public.svc_provider_photo_copy_fail(uuid, text)', 'execute')
                     and not has_function_privilege('authenticated', 'public.svc_media_sweep_list(int)', 'execute'),
                     'only the service runs svc_ functions');
select pg_temp.check(not has_function_privilege('authenticated', 'private.avatars_object_name(text, uuid)', 'execute')
                     and not has_function_privilege('authenticated', 'private.avatar_object_exists(text)', 'execute')
                     and not has_function_privilege('authenticated', 'private.avatar_object_blocked(text)', 'execute')
                     and has_function_privilege('authenticated', 'private.provider_photo_link_ok(text, uuid, boolean)', 'execute')
                     and has_function_privilege('authenticated', 'private.provider_photo_object_blocked(text)', 'execute')
                     and not has_function_privilege('anon', 'private.provider_photo_link_ok(text, uuid, boolean)', 'execute'),
                     'signed-in users get only the two yes/no helpers (N6)');
select pg_temp.check(not has_table_privilege('authenticated', 'private.provider_photo_copies', 'select')
                     and not has_table_privilege('authenticated', 'private.blocked_avatar_objects', 'select')
                     and not has_table_privilege('authenticated', 'private.settings', 'select'), 'private tables closed');

-- Businesses: e1 (approved, three old photos: two of ours and one other link, and a main photo),
-- e2 (sample), e3 (approved, already 12 gallery photos, no main photo), e4 (pending).
-- Made as postgres (trusted, guard passes).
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
-- QA N1: the row id is the id in its path.
insert into public.media (id, owner_id, subject_kind, subject_id, field, path, thumb_path, mime, bytes, width, height, state, consent_version, consented_at, finished_at)
select x.id, 'a1a1a1a1-0000-4000-8000-0000000000a1', 'provider', 'e3e3e3e3-0000-4000-8000-0000000000e3', 'gallery',
       'a1a1a1a1-0000-4000-8000-0000000000a1/' || x.id || '.webp', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || x.id || '-thumb.webp',
       'image/webp', 1000, 800, 600, 'live', 'photo-consent-2026-11', now(), now()
from (select gen_random_uuid() as id from generate_series(1, 12)) x;

-- 1. Lines: queued by the trigger, safe to fill twice ---------------------------------------
select private.provider_photo_copies_fill();
select private.provider_photo_copies_fill();
select pg_temp.check((select count(*) = 4 from private.provider_photo_copies where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1'),
                     'four lines for e1 (three photos and the main photo), filling twice adds nothing');
select pg_temp.check((select state = 'skipped' and reason = 'not_our_storage' and object_name is null from private.provider_photo_copies
                      where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and source_url = 'https://example.test/elsewhere.jpg'),
                     'a link that is not ours is skipped');
select pg_temp.check((select state = 'main' and reason is null from private.provider_photo_copies
                      where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and position = 0),
                     'the main photo is a ''main'' line, never copied (QA N5)');
select pg_temp.check((select count(*) = 0 from private.provider_photo_copies where provider_id = 'e2e2e2e2-0000-4000-8000-0000000000e2'),
                     'sample businesses are not copied');
insert into t_lines (k, id)
select 'one', id from private.provider_photo_copies where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and position = 1
union all select 'two', id from private.provider_photo_copies where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and position = 2
union all select 'other', id from private.provider_photo_copies where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and position = 3
union all select 'main', id from private.provider_photo_copies where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and position = 0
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
-- N1: with no main photo (photo_url null from the start) the checks still run.
select pg_temp.expect_error($q$update public.providers set photos = photos || array['https://example.test/new.jpg'] where id = 'e3e3e3e3-0000-4000-8000-0000000000e3'$q$,
  'owner adds a link elsewhere on a business with no main photo', 'photo_not_allowed');
select pg_temp.expect_error($q$update public.providers set photo_url = pg_temp.url('business-1700000000077.jpg') where id = 'e3e3e3e3-0000-4000-8000-0000000000e3'$q$,
  'owner sets a main photo that is not in avatars', 'photo_not_allowed');
-- Links already there may stay (none of them is blocked yet).
update public.providers set photos = photos where id = 'e3e3e3e3-0000-4000-8000-0000000000e3';
reset role;
select pg_temp.put('avatars', 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000001.jpg', 50000, 'image/jpeg');
select pg_temp.put('avatars', 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000003.jpg', 50000, 'image/jpeg');
select pg_temp.put('avatars', 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000004.jpg', 50000, 'image/jpeg');
-- The main photo's file exists too, so refusing it later is about the block, not a missing file.
select pg_temp.put('avatars', 'a1a1a1a1-0000-4000-8000-0000000000a1/business-1700000000000.jpg', 50000, 'image/jpeg');
set local role authenticated;
-- Keeping the old links and adding correct ones works; the new photos are queued at once.
update public.providers set photos = photos || array[pg_temp.url('business-extra-1700000000003.jpg'), pg_temp.url('business-extra-1700000000004.jpg')]
where id = 'e1e1e1e1-0000-4000-8000-0000000000e1';
reset role;
select pg_temp.check((select count(*) = 2 from private.provider_photo_copies
                      where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and state = 'waiting'
                        and (object_name like '%1700000000003.jpg' or object_name like '%1700000000004.jpg')), 'new photos are queued at once');
insert into t_lines (k, id) select 'three', id from private.provider_photo_copies
where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and object_name like '%1700000000003.jpg';
insert into t_lines (k, id) select 'four', id from private.provider_photo_copies
where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and object_name like '%1700000000004.jpg';

-- Files the Edge Function would write for 'one' and 'four' (fine), 'two' (thumbnail too big), 'full'.
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '.jpg', 50000, 'image/jpeg') from t_lines where k in ('one', 'four', 'full');
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '-thumb.jpg', 50000, 'image/jpeg') from t_lines where k in ('one', 'four', 'full');
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '.jpg', 400000, 'image/jpeg') from t_lines where k = 'two';
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '-thumb.jpg', 400000, 'image/jpeg') from t_lines where k = 'two';
-- For 'two' later: files named .webp that are really JPEGs.
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '.webp', 50000, 'image/jpeg') from t_lines where k = 'two';
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '-thumb.webp', 50000, 'image/jpeg') from t_lines where k = 'two';

-- 3. The service: lease, copy, skip, try again ---------------------------------------------
set local role service_role;
select pg_temp.lease(array['one', 'two', 'full', 'three', 'four']);
select pg_temp.check((select count(*) = 0 from t_leased where id in (select id from t_lines where k in ('other', 'main'))),
                     'other links and the main photo are never leased');
select pg_temp.check((select count(*) = 0 from public.svc_provider_photo_copy_list(20) l where l.copy_id in (select id from t_lines)),
                     'a second run does not get leased lines');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'one') = 'copied', 'first photo copied');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'one') = 'not_waiting', 'copying again does nothing');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'four') = 'copied', 'second photo copied');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'two') = 'thumb_too_big', 'thumbnail over 300 KB is skipped');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'full') = 'too_many', 'never more than 12 gallery photos');
-- No files: a write failure is tried again (stays waiting, lease ends), the third failure skips.
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'three') = 'write_failed', 'no stored files');
select pg_temp.expect_error($q$select public.svc_provider_photo_copy_fail((select id from t_lines where k = 'three'), 'download_failed')$q$,
  'fail a waiting line that is not leased (N6, QA N7)', 'not leased');
select pg_temp.lease(array['three']);
select pg_temp.check((select public.svc_provider_photo_copy_fail(id, 'download_failed') from t_lines where k = 'three') = 'waiting', 'second failure still waiting');
select pg_temp.lease(array['three']);
select pg_temp.check((select public.svc_provider_photo_copy_fail(id, 'download_failed') from t_lines where k = 'three') = 'skipped', 'third failure skips');
select pg_temp.expect_error($q$select public.svc_provider_photo_copy_fail((select id from t_lines where k = 'three'), 'download_failed')$q$, 'fail a line that is not waiting', 'not waiting');
select pg_temp.expect_error($q$select public.svc_provider_photo_copy_fail((select id from t_lines where k = 'one'), 'made_up')$q$, 'unknown reason', 'Unknown reason');
reset role;

select pg_temp.check((select state = 'live' and is_main and field = 'gallery' and subject_kind = 'provider'
                             and consent_version = 'import-provider-photos-2026-12' from public.media
                      where id = (select media from t_lines where k = 'one')), 'copied photo is a live gallery photo and the main one');
select pg_temp.check((select state = 'live' and not is_main from public.media where id = (select media from t_lines where k = 'four')),
                     'the second copied photo is not the main one');
select pg_temp.check((select reason = 'thumb_too_big' from private.provider_photo_copies where id = (select id from t_lines where k = 'two')), 'reason recorded');
select pg_temp.check((select tries = 3 and reason = 'download_failed' from private.provider_photo_copies where id = (select id from t_lines where k = 'three')), 'three tries recorded');
select pg_temp.check((select not (pg_temp.url('business-extra-1700000000001.jpg') = any (photos)) and pg_temp.url('business-extra-1700000000002.jpg') = any (photos)
                      from public.providers where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'), 'a copied link leaves providers.photos; others stay');
select pg_temp.check((select photo_url = pg_temp.url('business-1700000000000.jpg') from public.providers where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'),
                     'copying never clears the main photo (N5)');

-- 4. Admin: status needs a two-step session; lists; try again; hide --------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.expect_error($q$select * from public.admin_provider_photo_copy_status()$q$, 'anon reads the copy status');
reset role;
select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.expect_error($q$select * from public.admin_provider_photo_copy_status()$q$, 'admin without two-step session', 'forbidden');
reset role;
-- QA small risk: the lists are oldest first with a limit, so the made-up lines are dated 2000-01-01
-- (rolled back) to come first however many lines the project has; then they are looked up by id.
update private.provider_photo_copies set updated_at = '2000-01-01T00:00:00Z'
where id in (select id from t_lines where k in ('other', 'two', 'full', 'three', 'main'));
select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.check((select copied >= 2 and skipped >= 4 from public.admin_provider_photo_copy_status()), 'status counts');
select pg_temp.check((select count(*) = 4 from public.admin_provider_photo_lines('skipped', 4) l
                      where l.id in (select id from t_lines where k in ('other', 'two', 'full', 'three'))), 'skipped lines listed');
select pg_temp.check(exists (select 1 from public.admin_provider_photo_lines('main', 1) l where l.id = (select id from t_lines where k = 'main')),
                     'the main photo is listed for the admin (QA N5)');
select pg_temp.expect_error($q$select * from public.admin_provider_photo_lines('made_up', 10)$q$, 'unknown state (N6)', 'Unknown state');
select public.admin_provider_photo_retry(id) from t_lines where k = 'two';
select pg_temp.expect_error($q$select public.admin_provider_photo_retry((select id from t_lines where k = 'other'))$q$, 'a link that is not ours cannot be tried again', 'cannot be tried again');
select pg_temp.expect_error($q$select public.admin_provider_photo_hide((select id from t_lines where k = 'one'))$q$, 'a copied photo is not hidden here', 'cannot be hidden now');
insert into t_out (k, v) select 'hidden_other', coalesce(public.admin_provider_photo_hide(id), '(null)') from t_lines where k = 'other';
insert into t_out (k, v) select 'hidden_main', public.admin_provider_photo_hide(id) from t_lines where k = 'main';
reset role;
select pg_temp.check((select state = 'waiting' and tries = 0 from private.provider_photo_copies where id = (select id from t_lines where k = 'two')), 'try again makes it waiting');
select pg_temp.check((select not ('https://example.test/elsewhere.jpg' = any (photos)) from public.providers where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'),
                     'hide takes the link off the page');
select pg_temp.check((select v = '(null)' from t_out where k = 'hidden_other'), 'hiding a link that is not ours gives no object to delete');
select pg_temp.check((select v = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-1700000000000.jpg' from t_out where k = 'hidden_main'),
                     'hiding our own object gives its name to delete');
select pg_temp.check((select photo_url is null from public.providers where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'), 'hiding the main photo clears photo_url');
select pg_temp.check(exists (select 1 from private.blocked_avatar_objects
                             where name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-1700000000000.jpg' and reason = 'hidden'), 'a hidden object is blocked');
select pg_temp.check((select state = 'hidden' from private.provider_photo_copies where id = (select id from t_lines where k = 'main')), 'the main line is hidden');

-- 4b. Bad size and wrong type on copy; a file type skip cannot be tried again (QA N9) ---------
set local role service_role;
select pg_temp.lease(array['two']);
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 0, 800) from t_lines where k = 'two') = 'bad_size', 'width 0 is skipped');
reset role;
select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select public.admin_provider_photo_retry(id) from t_lines where k = 'two';
reset role;
set local role service_role;
select pg_temp.lease(array['two']);
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 5000) from t_lines where k = 'two') = 'bad_size', 'height over 4000 is skipped');
reset role;
set local role authenticated;
select public.admin_provider_photo_retry(id) from t_lines where k = 'two';
reset role;
set local role service_role;
select pg_temp.lease(array['two']);
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'webp', 1200, 800) from t_lines where k = 'two') = 'file_type', 'a .webp file that is a JPEG is skipped');
reset role;
set local role authenticated;
select pg_temp.expect_error($q$select public.admin_provider_photo_retry((select id from t_lines where k = 'two'))$q$, 'a file type skip cannot be tried again', 'cannot be tried again');
reset role;
select pg_temp.check((select count(*) = 0 from public.media where id = (select media from t_lines where k = 'two')), 'no media row for a skipped photo');

-- 4c. Security L-a: a main photo whose object is later added to photos is listed and copied ----
insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status, photos, photo_url)
values ('e6e6e6e6-0000-4000-8000-0000000000e6', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'CP main-only lodge', 'Arusha', 'lodge', 'approved',
        '{}', pg_temp.url('business-1700000000066.jpg'));
insert into t_lines (k, id) select 'promoted', id from private.provider_photo_copies
where provider_id = 'e6e6e6e6-0000-4000-8000-0000000000e6' and object_name like '%1700000000066.jpg';
select pg_temp.check((select state = 'main' and position = 0 from private.provider_photo_copies where id = (select id from t_lines where k = 'promoted')),
                     'a main photo alone is a ''main'' line');
select pg_temp.put('avatars', 'a1a1a1a1-0000-4000-8000-0000000000a1/business-1700000000066.jpg', 50000, 'image/jpeg');
select set_config('request.jwt.claims', '{"sub":"a1a1a1a1-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
update public.providers set photos = array[pg_temp.url('business-1700000000066.jpg')] where id = 'e6e6e6e6-0000-4000-8000-0000000000e6';
reset role;
select pg_temp.check((select count(*) = 1 from private.provider_photo_copies where provider_id = 'e6e6e6e6-0000-4000-8000-0000000000e6'),
                     'still one line for the object');
select pg_temp.check((select state = 'waiting' and position = 1 and reason is null from private.provider_photo_copies
                      where id = (select id from t_lines where k = 'promoted')), 'the main line becomes a waiting photos line (L-a)');
select private.provider_photo_copies_fill('e6e6e6e6-0000-4000-8000-0000000000e6');
select pg_temp.check((select state = 'waiting' and position = 1 from private.provider_photo_copies where id = (select id from t_lines where k = 'promoted')),
                     'filling again leaves it waiting');
set local role service_role;
select pg_temp.lease(array['promoted']);
reset role;
-- A copied, skipped or hidden line is never turned back into waiting by this (only 'main' lines are).
update public.providers set photos = photos || array[pg_temp.url('business-1700000000000.jpg')] where id = 'e1e1e1e1-0000-4000-8000-0000000000e1';
select pg_temp.check((select state = 'hidden' from private.provider_photo_copies where id = (select id from t_lines where k = 'main')),
                     'a hidden main line stays hidden when its object is added to photos');
select private.provider_photo_unlink('e1e1e1e1-0000-4000-8000-0000000000e1', 'a1a1a1a1-0000-4000-8000-0000000000a1/business-1700000000000.jpg', false);

-- 5. Removed everywhere (H1, H2, N3) ---------------------------------------------------------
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

-- The owner removes the other copied photo: blocked, unlinked, and the original's name comes back.
update public.providers set photos = photos || array[pg_temp.url('business-extra-1700000000004.jpg')] where id = 'e1e1e1e1-0000-4000-8000-0000000000e1';
select set_config('request.jwt.claims', '{"sub":"a1a1a1a1-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.check((select public.my_media_original(media) is null from t_lines where k = 'four'), 'no original before the photo is removed');
select pg_temp.check((select cardinality(r.paths) = 2 from t_lines l cross join lateral public.remove_my_media(l.media) r where l.k = 'four'),
                     'owner removes a copied photo');
insert into t_out (k, v) select 'my_original', public.my_media_original(media) from t_lines where k = 'four';
reset role;
select pg_temp.check((select v = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000004.jpg' from t_out where k = 'my_original'),
                     'the owner gets the original''s name to delete (N3)');
select pg_temp.check(exists (select 1 from private.blocked_avatar_objects
                             where name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000004.jpg' and reason = 'removed'),
                     'the owner''s removed original is blocked');
select pg_temp.check((select not (pg_temp.url('business-extra-1700000000004.jpg') = any (photos)) from public.providers where id = 'e1e1e1e1-0000-4000-8000-0000000000e1'),
                     'every link to the owner''s removed photo is gone');
select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.check((select public.my_media_original(media) is null from t_lines where k = 'four'), 'my_media_original gives nothing to other people');
reset role;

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
select pg_temp.expect_error($q$update public.providers set photos = photos || array[pg_temp.url('business-extra-1700000000001.jpg')] where id = 'e3e3e3e3-0000-4000-8000-0000000000e3'$q$,
  'owner adds the removed photo on a business with no main photo (N1)', 'photo_not_allowed');
select pg_temp.expect_error($q$update public.providers set photo_url = pg_temp.url('business-1700000000000.jpg') where id = 'e3e3e3e3-0000-4000-8000-0000000000e3'$q$,
  'owner uses a hidden photo as a main photo', 'photo_not_allowed');
reset role;

-- A trusted writer that leaves a blocked link in place: the owner's next change is refused until it goes.
update public.providers set photos = photos || array[pg_temp.url('business-extra-1700000000001.jpg')] where id = 'e3e3e3e3-0000-4000-8000-0000000000e3';
set local role authenticated;
select pg_temp.expect_error($q$update public.providers set photos = photos where id = 'e3e3e3e3-0000-4000-8000-0000000000e3'$q$,
  'a blocked link that is already there may not stay (N1)', 'photo_not_allowed');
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

-- 6. Blocked originals are deleted from avatars (N3) -----------------------------------------
-- The hourly sweep lists blocked originals still in avatars, and only those.
select pg_temp.check((select count(*) = 2 from public.svc_media_sweep_list(1000) s
                      where s.bucket_id = 'avatars' and s.reason = 'blocked'
                        and s.name in ('a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000001.jpg',
                                       'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000004.jpg')),
                     'the sweep lists both blocked originals');
select pg_temp.check((select count(*) = 0 from public.svc_media_sweep_list(1000) s
                      where s.bucket_id = 'avatars' and s.name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000003.jpg'),
                     'the sweep leaves an original that is not blocked');
reset role;
-- The admin delete policy (SQL cannot delete storage rows directly, so the policy and its helper).
select pg_temp.check((select cmd = 'DELETE' and roles = array['authenticated']::name[]
                             and qual like '%is_admin%' and qual like '%provider_photo_object_blocked%' and qual like '%avatars%'
                      from pg_policies where schemaname = 'storage' and tablename = 'objects'
                        and policyname = 'Avatars: admins delete blocked originals'),
                     'admins may delete only blocked avatars objects');
select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal2"}', true);
set local role authenticated;
select pg_temp.check(private.provider_photo_object_blocked('a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000001.jpg')
                     and not private.provider_photo_object_blocked('a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000003.jpg'),
                     'the policy helper says yes only for a blocked object');
reset role;

-- 6b. Originals of copied photos: deleted 7 days after the copy, never while linked (Walter 2026-11-28)
insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status, photos)
values ('e7e7e7e7-0000-4000-8000-0000000000e7', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'CP copied lodge', 'Arusha', 'lodge', 'approved',
        array[pg_temp.url('business-extra-1700000000070.jpg')]);
select pg_temp.put('avatars', 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000070.jpg', 50000, 'image/jpeg');
insert into t_lines (k, id) select 'seventy', id from private.provider_photo_copies
where provider_id = 'e7e7e7e7-0000-4000-8000-0000000000e7' and object_name like '%1700000000070.jpg';
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '.jpg', 50000, 'image/jpeg') from t_lines where k in ('seventy', 'promoted');
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '-thumb.jpg', 50000, 'image/jpeg') from t_lines where k in ('seventy', 'promoted');
set local role service_role;
select pg_temp.lease(array['seventy']);
-- 'promoted' is still leased from 4c (now() does not move inside this transaction).
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'seventy') = 'copied', 'photo 70 copied');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'promoted') = 'copied',
                     'the photo that is also the main photo is copied');
select pg_temp.check((select count(*) = 0 from public.svc_media_sweep_list(1000) s
                      where s.bucket_id = 'avatars' and s.reason = 'copied_original'
                        and s.name in ('a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000070.jpg',
                                       'a1a1a1a1-0000-4000-8000-0000000000a1/business-1700000000066.jpg')),
                     'within 7 days of the copy no original is listed');
reset role;
select pg_temp.check((select bool_and(copied_at is not null) and count(*) = 2 from private.provider_photo_copies
                      where id in (select id from t_lines where k in ('seventy', 'promoted'))), 'the copy time is recorded');
select pg_temp.check((select photo_url = pg_temp.url('business-1700000000066.jpg') from public.providers where id = 'e6e6e6e6-0000-4000-8000-0000000000e6'),
                     'the main photo link stays after the copy (N5)');
update private.provider_photo_copies set copied_at = now() - interval '8 days'
where id in (select id from t_lines where k in ('seventy', 'promoted'));
set local role service_role;
select pg_temp.check(exists (select 1 from public.svc_media_sweep_list(1000) s
                             where s.bucket_id = 'avatars' and s.reason = 'copied_original'
                               and s.name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000070.jpg'),
                     'after 7 days the copied original is listed for deleting');
select pg_temp.check(not exists (select 1 from public.svc_media_sweep_list(1000) s
                                 where s.bucket_id = 'avatars' and s.name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-1700000000066.jpg'),
                     'an original that is still the main photo is kept');
select pg_temp.check(not exists (select 1 from public.svc_media_sweep_list(1000) s
                                 where s.bucket_id = 'avatars' and s.name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000003.jpg'),
                     'an original that was never copied is kept');
reset role;
-- M1d: with a wrong address setting the still linked main photo is kept (links are matched on the path);
-- with no address set nothing is listed at all.
update private.settings set value = 'https://otherprojectrefxxxxx.supabase.co' where key = 'storage_public_url';
set local role service_role;
select pg_temp.check(not exists (select 1 from public.svc_media_sweep_list(1000) s
                                 where s.bucket_id = 'avatars' and s.name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-1700000000066.jpg'),
                     'with a wrong address a linked main photo is still kept (M1)');
select pg_temp.check(exists (select 1 from public.svc_media_sweep_list(1000) s
                             where s.bucket_id = 'avatars' and s.reason = 'copied_original'
                               and s.name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000070.jpg'),
                     'with a wrong address an unlinked original is still found');
reset role;
delete from private.settings where key = 'storage_public_url';
set local role service_role;
select pg_temp.check(not exists (select 1 from public.svc_media_sweep_list(1000) s where s.reason = 'copied_original'),
                     'with no address set no copied original is listed (M1)');
reset role;
insert into private.settings (key, value) values ('storage_public_url', 'https://abcdefghijklmnopqrst.supabase.co');
-- Another business still links to photo 70: kept. The main photo changes: photo 66 may go.
insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status, photos)
values ('e8e8e8e8-0000-4000-8000-0000000000e8', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'CP linking lodge', 'Arusha', 'lodge', 'approved',
        array[pg_temp.url('business-extra-1700000000070.jpg')]);
update public.providers set photo_url = null where id = 'e6e6e6e6-0000-4000-8000-0000000000e6';
set local role service_role;
select pg_temp.check(not exists (select 1 from public.svc_media_sweep_list(1000) s
                                 where s.bucket_id = 'avatars' and s.name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000070.jpg'),
                     'an original another business still links to is kept');
select pg_temp.check(exists (select 1 from public.svc_media_sweep_list(1000) s
                             where s.bucket_id = 'avatars' and s.reason = 'copied_original'
                               and s.name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-1700000000066.jpg'),
                     'once it is no longer the main photo, that original is listed too');
reset role;
-- L2: e8's copy of photo 70 is new, so the original waits 7 days from that copy too.
insert into t_lines (k, id) select 'e8', id from private.provider_photo_copies
where provider_id = 'e8e8e8e8-0000-4000-8000-0000000000e8' and object_name like '%1700000000070.jpg';
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '.jpg', 50000, 'image/jpeg') from t_lines where k = 'e8';
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '-thumb.jpg', 50000, 'image/jpeg') from t_lines where k = 'e8';
set local role service_role;
select pg_temp.lease(array['e8']);
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_lines where k = 'e8') = 'copied', 'e8''s copy of photo 70');
select pg_temp.check(not exists (select 1 from public.svc_media_sweep_list(1000) s
                                 where s.bucket_id = 'avatars' and s.name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000070.jpg'),
                     'a newer copy of the same object keeps the original (L2)');
reset role;
update private.provider_photo_copies set copied_at = now() - interval '8 days' where id = (select id from t_lines where k = 'e8');
-- L1: a link outside providers (here a guide photo) keeps it too.
insert into public.guides (id, owner_id, slug, display_name, base_region, verification_status, photo_url)
values ('97979797-0000-4000-8000-0000000000c7', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'cp-test-guide', 'CP Test Guide', 'Arusha', 'approved',
        pg_temp.url('business-extra-1700000000070.jpg'));
set local role service_role;
select pg_temp.check(not exists (select 1 from public.svc_media_sweep_list(1000) s
                                 where s.bucket_id = 'avatars' and s.name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000070.jpg'),
                     'a guide photo linking the object keeps it (L1)');
reset role;
update public.guides set photo_url = null where id = '97979797-0000-4000-8000-0000000000c7';
set local role service_role;
select pg_temp.check(exists (select 1 from public.svc_media_sweep_list(1000) s
                             where s.bucket_id = 'avatars' and s.reason = 'copied_original'
                               and s.name = 'a1a1a1a1-0000-4000-8000-0000000000a1/business-extra-1700000000070.jpg'),
                     'with every copy over 7 days old and no link left, the original is listed');
reset role;

select 'all passed';

rollback;
