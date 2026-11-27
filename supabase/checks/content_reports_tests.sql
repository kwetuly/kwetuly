-- Tests for migrations 20261203000000_content_reports.sql and 20261203000100_copy_provider_photos.sql
-- (slice S6: reports, the admin photo queue, copying old business photos into `media`).
-- Run ONLY on a local or test project, after both migrations, in the SQL editor or psql as postgres.
-- Everything runs in one transaction that ends with ROLLBACK: the made-up users, photos and reports
-- below never stay. Any failure stops the script with "FAIL: ...". The last line prints "all passed".
-- No real photo is used; storage objects are rows with made-up sizes.

begin;

-- Helpers -------------------------------------------------------------------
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

grant execute on function pg_temp.expect_error(text, text, text) to anon, authenticated, service_role;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;

create temp table t_photos (n int primary key, id uuid) on commit drop;
grant all on t_photos to anon, authenticated, service_role;
create temp table t_reports (k text primary key, id uuid) on commit drop;
grant all on t_reports to anon, authenticated, service_role;

-- Made-up accounts: guide owner (a1), reporter (b2), second reporter (d4), admin (c3) ---------
insert into auth.users (id, email, aud, role, raw_user_meta_data)
values ('a1a1a1a1-0000-4000-8000-0000000000a1', 'cr-owner@example.test', 'authenticated', 'authenticated', '{}'),
       ('b2b2b2b2-0000-4000-8000-0000000000b2', 'cr-reporter@example.test', 'authenticated', 'authenticated', '{}'),
       ('d4d4d4d4-0000-4000-8000-0000000000d4', 'cr-reporter2@example.test', 'authenticated', 'authenticated', '{}'),
       ('c3c3c3c3-0000-4000-8000-0000000000c3', 'cr-admin@example.test', 'authenticated', 'authenticated', '{}');
update public.profiles set onboarded_at = now()
where id in ('a1a1a1a1-0000-4000-8000-0000000000a1', 'b2b2b2b2-0000-4000-8000-0000000000b2',
             'd4d4d4d4-0000-4000-8000-0000000000d4', 'c3c3c3c3-0000-4000-8000-0000000000c3');
update public.profiles set role = 'admin' where id = 'c3c3c3c3-0000-4000-8000-0000000000c3';

insert into public.guides (id, owner_id, slug, display_name, base_region, verification_status)
values ('97979797-0000-4000-8000-000000000097', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'cr-test-guide', 'CR Test Guide', 'Arusha', 'approved');

-- Twelve shown gallery photos, made as postgres (stands in for the media-finish function).
insert into t_photos (n, id) select g, gen_random_uuid() from generate_series(1, 12) g;
insert into public.media (id, owner_id, subject_kind, subject_id, field, path, thumb_path, mime, bytes, width, height,
                          state, consent_version, consented_at, finished_at)
select t.id, 'a1a1a1a1-0000-4000-8000-0000000000a1', 'guide', '97979797-0000-4000-8000-000000000097', 'gallery',
       'a1a1a1a1-0000-4000-8000-0000000000a1/' || t.id || '.webp', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || t.id || '-thumb.webp',
       'image/webp', 1000, 1600, 1200, 'live', 'photo-consent-2026-11', now(), now()
from t_photos t order by t.n;

-- Shape (as postgres) ------------------------------------------------------------------------
select pg_temp.check((select relrowsecurity from pg_class where oid = 'public.content_reports'::regclass), 'row level security on');
select pg_temp.check(not has_function_privilege('anon', 'public.report_content(text, uuid, text, text)', 'execute'), 'anon cannot report');
select pg_temp.check(not has_table_privilege('authenticated', 'public.content_reports', 'insert'), 'no direct insert');
select pg_temp.check(not has_table_privilege('authenticated', 'public.content_reports', 'update'), 'no direct update');
select pg_temp.check(not has_column_privilege('authenticated', 'public.content_reports', 'handled_by', 'select'), 'handled_by hidden');
select pg_temp.check((select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc
                      where oid in ('public.report_content(text, uuid, text, text)'::regprocedure,
                                    'public.admin_reports(text, int)'::regprocedure,
                                    'public.admin_resolve_report(uuid, text)'::regprocedure,
                                    'private.report_subject_ok(text, uuid)'::regprocedure)),
                     'definer functions pin an empty search_path');

-- 1. Signed out ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_photos where n = 1), 'privacy')$q$, 'signed-out report');
reset role;

-- 2. Reporter: limits ----------------------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"b2b2b2b2-0000-4000-8000-0000000000b2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;

select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_photos where n = 1), 'bad_reason')$q$, 'unknown reason', 'report:reason');
select pg_temp.expect_error($q$select public.report_content('photo', gen_random_uuid(), 'privacy')$q$, 'unknown photo', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('crew', gen_random_uuid(), 'privacy')$q$, 'crew not reportable before S16', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_photos where n = 1), 'other', repeat('x', 501))$q$, 'note over 500', 'report:note_too_long');

insert into t_reports (k, id) select 'p1', public.report_content('photo', (select id from t_photos where n = 1), 'privacy', 'Shows my child');
select pg_temp.check((select public.report_content('photo', (select id from t_photos where n = 1), 'offensive')) = (select id from t_reports where k = 'p1'),
                     'a second report about the same photo gives back the open one');
select pg_temp.check((select count(*) = 1 from public.content_reports), 'reporter sees only their own one report');

select public.report_content('photo', t.id, 'spam') from t_photos t where t.n between 2 and 10;
select pg_temp.check((select count(*) = 10 from public.content_reports), 'ten reports made');
select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_photos where n = 11), 'spam')$q$, 'eleventh report in a day', 'rate_limited');
select pg_temp.check((select public.report_content('photo', (select id from t_photos where n = 1), 'spam')) = (select id from t_reports where k = 'p1'),
                     'a repeat of an open report still answers at the limit');

-- 3. Second reporter on the same photo -----------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal1"}', true);
insert into t_reports (k, id) select 'p1b', public.report_content('photo', (select id from t_photos where n = 1), 'privacy');
select pg_temp.check((select count(*) = 1 from public.content_reports), 'second reporter sees only their own report');

-- 4. Only admins with a two-step session resolve ---------------------------------------------
select pg_temp.expect_error($q$select public.admin_resolve_report((select id from t_reports where k = 'p1'), 'dismissed')$q$, 'reporter resolves', 'forbidden');
select pg_temp.expect_error($q$select * from public.admin_reports('open', 10)$q$, 'reporter lists reports', 'forbidden');

select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal1"}', true);
select pg_temp.expect_error($q$select public.admin_resolve_report((select id from t_reports where k = 'p1'), 'actioned')$q$, 'admin without two-step session', 'forbidden');

select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal2"}', true);
select pg_temp.check((select count(*) = 11 from public.admin_reports('open', 100)), 'admin sees all eleven open reports');
select pg_temp.check((select open_reports_on_subject = 2 and photo_state = 'live' from public.admin_reports('open', 100) r
                      where r.id = (select id from t_reports where k = 'p1')), 'queue shows the photo and two reports on it');
select pg_temp.expect_error($q$select public.admin_resolve_report((select id from t_reports where k = 'p1'), 'open')$q$, 'resolve back to open', 'Unknown status');

-- Remove the photo (S4 admin_check_media, reason 'report'), then close the report.
select pg_temp.check((select cardinality(paths) = 2 from public.admin_check_media((select id from t_photos where n = 1), 'removed', 'report')),
                     'removing gives back both files to delete');
select pg_temp.check((select public.admin_resolve_report((select id from t_reports where k = 'p1'), 'actioned')) = 2,
                     'actioned closes both reports on the photo');
select pg_temp.expect_error($q$select public.admin_resolve_report((select id from t_reports where k = 'p1b'), 'dismissed')$q$, 'resolve a closed report', 'already closed');
select pg_temp.check((select public.admin_resolve_report(r.id, 'dismissed') = 1 from public.admin_reports('open', 1) r), 'dismiss closes one');
reset role;

select pg_temp.check((select state = 'removed' and removed_reason = 'report' from public.media where id = (select id from t_photos where n = 1)),
                     'removed photo keeps its row');

-- 5. Removed photos are never public -------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check((select count(*) = 0 from public.media where id = (select id from t_photos where n = 1)), 'anon cannot see the removed photo');
select pg_temp.check((select count(*) = 11 from public.media where subject_id = '97979797-0000-4000-8000-000000000097'), 'anon sees the other eleven');
reset role;
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.check((select count(*) = 0 from public.media where id = (select id from t_photos where n = 1)), 'other people cannot see the removed photo');
select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_photos where n = 1), 'privacy')$q$, 'report a removed photo', 'report:unknown_subject');
reset role;

-- 6. Copying old business photos -----------------------------------------------------------
insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status, photos)
values ('e1e1e1e1-0000-4000-8000-0000000000e1', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'CR test lodge', 'Arusha', 'lodge', 'approved',
        array['https://example.test/storage/v1/object/public/avatars/a1/one.jpg', 'https://example.test/storage/v1/object/public/avatars/a1/two.jpg']);
insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status, photos, is_sample)
values ('e2e2e2e2-0000-4000-8000-0000000000e2', 'c3c3c3c3-0000-4000-8000-0000000000c3', 'CR sample lodge', 'Moshi', 'lodge', 'approved',
        array['https://example.test/sample.jpg'], true);

select private.provider_photo_copies_fill();
select private.provider_photo_copies_fill();
select pg_temp.check((select count(*) = 2 from private.provider_photo_copies where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1'),
                     'filling twice makes each photo once');
select pg_temp.check((select count(*) = 0 from private.provider_photo_copies where provider_id = 'e2e2e2e2-0000-4000-8000-0000000000e2'),
                     'sample businesses are not copied');
select pg_temp.check(not has_function_privilege('authenticated', 'public.svc_provider_photo_copy_done(uuid, uuid, text, int, int)', 'execute'),
                     'signed-in people cannot finish a copy');

create temp table t_copy (id uuid, media uuid) on commit drop;
grant all on t_copy to service_role;
insert into t_copy select c.id, gen_random_uuid() from private.provider_photo_copies c
where c.provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and c.position = 1;
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '.jpg', 50000, 'image/jpeg') from t_copy;
select pg_temp.put('media', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || media || '-thumb.jpg', 50000, 'image/jpeg') from t_copy;

set local role service_role;
select pg_temp.check((select count(*) = 2 from public.svc_provider_photo_copy_list(10)), 'two photos waiting (list fills again, no doubles)');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_copy) = 'copied', 'first photo copied');
select pg_temp.check((select public.svc_provider_photo_copy_done(id, media, 'jpg', 1200, 800) from t_copy) = 'not_waiting', 'copying again does nothing');
select pg_temp.check((select public.svc_provider_photo_copy_done(c.id, gen_random_uuid(), 'jpg', 1200, 800)
                      from private.provider_photo_copies c
                      where c.provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1' and c.position = 2) = 'write_failed',
                     'no stored files: skipped');
reset role;

select pg_temp.check((select state = 'live' and is_main and field = 'gallery' and subject_kind = 'provider' from public.media where id = (select media from t_copy)),
                     'copied photo is a live gallery photo and the main one');
select pg_temp.check((select count(*) = 1 from public.media where subject_id = 'e1e1e1e1-0000-4000-8000-0000000000e1'), 'one media row for the business');
select private.provider_photo_copies_fill();
select pg_temp.check((select count(*) = 2 from private.provider_photo_copies where provider_id = 'e1e1e1e1-0000-4000-8000-0000000000e1'),
                     'filling after the copy adds nothing');

select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check((select public.provider_photos_not_copied('e1e1e1e1-0000-4000-8000-0000000000e1'))
                     = array['https://example.test/storage/v1/object/public/avatars/a1/two.jpg'], 'pages still get the photo not copied');
select pg_temp.check(cardinality(public.provider_photos_not_copied('e2e2e2e2-0000-4000-8000-0000000000e2')) = 1, 'samples keep their old photos');
select pg_temp.expect_error($q$select * from public.admin_provider_photo_copy_status()$q$, 'anon reads the copy status');
reset role;

select 'all passed';

rollback;
