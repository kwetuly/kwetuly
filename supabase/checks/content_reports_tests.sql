-- Tests for migration 20261203000000_content_reports.sql (slice S6: reports and the admin report queue).
-- The copy of old business photos is tested in copy_provider_photos_tests.sql.
-- Run ONLY on a local or test project, after the migration, in the SQL editor or psql as postgres.
-- Everything runs in one transaction that ends with ROLLBACK: the made-up users, photos and reports
-- below never stay. Any failure stops the script with "FAIL: ...". The last line prints "all passed".
-- No real photo is used. Counts are always limited to the made-up ids below (QA M8).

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

grant execute on function pg_temp.expect_error(text, text, text) to anon, authenticated, service_role;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated, service_role;

create temp table t_photos (n int primary key, id uuid) on commit drop;
grant all on t_photos to anon, authenticated, service_role;
create temp table t_reports (k text primary key, id uuid) on commit drop;
grant all on t_reports to anon, authenticated, service_role;
create temp table t_ids (k text primary key, id uuid) on commit drop;
grant all on t_ids to anon, authenticated, service_role;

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
values ('97979797-0000-4000-8000-000000000097', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'cr-test-guide', 'CR Test Guide', 'Arusha', 'approved'),
       ('96969696-0000-4000-8000-000000000096', 'd4d4d4d4-0000-4000-8000-0000000000d4', 'cr-pending-guide', 'CR Pending Guide', 'Moshi', 'pending');

-- Twelve shown gallery photos on the approved guide, made as postgres (stands in for media-finish).
insert into t_photos (n, id) select g, gen_random_uuid() from generate_series(1, 12) g;
insert into public.media (id, owner_id, subject_kind, subject_id, field, path, thumb_path, mime, bytes, width, height,
                          state, consent_version, consented_at, finished_at)
select t.id, 'a1a1a1a1-0000-4000-8000-0000000000a1', 'guide', '97979797-0000-4000-8000-000000000097', 'gallery',
       'a1a1a1a1-0000-4000-8000-0000000000a1/' || t.id || '.webp', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || t.id || '-thumb.webp',
       'image/webp', 1000, 1600, 1200, 'live', 'photo-consent-2026-11', now(), now()
from t_photos t order by t.n;

-- Photos that may not be reported: still uploading, and shown but on a guide that is not approved.
insert into t_ids (k, id) values ('uploading', gen_random_uuid()), ('pending_guide_photo', gen_random_uuid());
-- QA N2: a consent version always comes with its time (check media_consent_time).
insert into public.media (id, owner_id, subject_kind, subject_id, field, path, thumb_path, consent_version, consented_at)
select id, 'a1a1a1a1-0000-4000-8000-0000000000a1', 'guide', '97979797-0000-4000-8000-000000000097', 'cover',
       'a1a1a1a1-0000-4000-8000-0000000000a1/' || id || '.webp', 'a1a1a1a1-0000-4000-8000-0000000000a1/' || id || '-thumb.webp', 'photo-consent-2026-11', now()
from t_ids where k = 'uploading';
insert into public.media (id, owner_id, subject_kind, subject_id, field, path, thumb_path, mime, bytes, width, height,
                          state, consent_version, consented_at, finished_at)
select id, 'd4d4d4d4-0000-4000-8000-0000000000d4', 'guide', '96969696-0000-4000-8000-000000000096', 'gallery',
       'd4d4d4d4-0000-4000-8000-0000000000d4/' || id || '.webp', 'd4d4d4d4-0000-4000-8000-0000000000d4/' || id || '-thumb.webp',
       'image/webp', 1000, 800, 600, 'live', 'photo-consent-2026-11', now(), now()
from t_ids where k = 'pending_guide_photo';

-- Other kinds: a business (approved) with a published and an unpublished product, a pending business,
-- a review on the approved guide, a hidden review, a review on the pending guide.
insert into public.providers (id, owner_id, business_name, base_region, business_type, verification_status)
values ('e1e1e1e1-0000-4000-8000-0000000000e1', 'a1a1a1a1-0000-4000-8000-0000000000a1', 'CR test lodge', 'Arusha', 'lodge', 'approved'),
       ('e2e2e2e2-0000-4000-8000-0000000000e2', 'd4d4d4d4-0000-4000-8000-0000000000d4', 'CR pending lodge', 'Moshi', 'lodge', 'pending');
insert into t_ids (k, id) values ('listing_on', gen_random_uuid()), ('listing_off', gen_random_uuid()),
  ('review_ok', gen_random_uuid()), ('review_hidden', gen_random_uuid()), ('review_pending_guide', gen_random_uuid());
-- Works with and without S12 (marketplace): 'outdoor_gear' is allowed by both (before S12 category is
-- free text). With S12 a listing also has a review status and must be 'approved' to be shown and
-- reported, so the status column is set only when it exists. No S12 object is needed.
create function pg_temp.add_listing(p_id uuid, p_published boolean) returns void language plpgsql as $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'listings' and column_name = 'status') then
    execute format($i$insert into public.listings (id, provider_id, pillar, category, title, region, is_published, status)
                      values (%L, 'e1e1e1e1-0000-4000-8000-0000000000e1', 'safari', 'outdoor_gear', 'CR tent', 'Arusha', %L, %L)$i$,
                   p_id, p_published, case when p_published then 'approved' else 'draft' end);
  else
    insert into public.listings (id, provider_id, pillar, category, title, region, is_published)
    values (p_id, 'e1e1e1e1-0000-4000-8000-0000000000e1', 'safari', 'outdoor_gear', 'CR tent', 'Arusha', p_published);
  end if;
end $$;
select pg_temp.add_listing(id, k = 'listing_on') from t_ids where k in ('listing_on', 'listing_off');
insert into public.guide_reviews (id, guide_id, author_id, author_name, rating, body, hidden)
values ((select id from t_ids where k = 'review_ok'), '97979797-0000-4000-8000-000000000097', 'b2b2b2b2-0000-4000-8000-0000000000b2', 'CR B', 5, 'A made-up test review.', false),
       ((select id from t_ids where k = 'review_hidden'), '97979797-0000-4000-8000-000000000097', 'd4d4d4d4-0000-4000-8000-0000000000d4', 'CR D', 1, 'A made-up hidden review.', true),
       ((select id from t_ids where k = 'review_pending_guide'), '96969696-0000-4000-8000-000000000096', 'b2b2b2b2-0000-4000-8000-0000000000b2', 'CR B', 4, 'A made-up review, pending guide.', false);

-- An old report by b2 from 25 hours ago (outside the 24-hour window), closed.
insert into public.content_reports (reporter_id, subject_kind, subject_id, reason, status, handled_at, created_at)
values ('b2b2b2b2-0000-4000-8000-0000000000b2', 'profile', '97979797-0000-4000-8000-000000000097', 'spam', 'dismissed',
        now() - interval '25 hours', now() - interval '25 hours');

-- Shape (as postgres) ------------------------------------------------------------------------
select pg_temp.check((select relrowsecurity from pg_class where oid = 'public.content_reports'::regclass), 'row level security on');
select pg_temp.check(not has_function_privilege('anon', 'public.report_content(text, uuid, text, text)', 'execute'), 'anon cannot report');
select pg_temp.check(not has_table_privilege('anon', 'public.content_reports', 'select'), 'anon cannot read reports');
select pg_temp.check(not has_table_privilege('authenticated', 'public.content_reports', 'insert'), 'no direct insert');
select pg_temp.check(not has_table_privilege('authenticated', 'public.content_reports', 'update'), 'no direct update');
select pg_temp.check(not has_table_privilege('authenticated', 'public.content_reports', 'delete'), 'no direct delete');
select pg_temp.check(not has_column_privilege('authenticated', 'public.content_reports', 'handled_by', 'select'), 'handled_by hidden');
select pg_temp.check(not has_column_privilege('authenticated', 'public.content_reports', 'reporter_id', 'select'), 'reporter_id hidden');
select pg_temp.check(not has_function_privilege('anon', 'private.report_subject_ok(text, uuid)', 'execute')
                     and not has_function_privilege('authenticated', 'private.report_subject_ok(text, uuid)', 'execute'),
                     'nobody calls report_subject_ok directly');
select pg_temp.check((select bool_and(prosecdef and proconfig @> array['search_path=""']) from pg_proc
                      where oid in ('public.report_content(text, uuid, text, text)'::regprocedure,
                                    'public.admin_reports(text, int)'::regprocedure,
                                    'public.admin_resolve_report(uuid, text)'::regprocedure,
                                    'private.report_subject_ok(text, uuid)'::regprocedure)),
                     'definer functions pin an empty search_path');

-- Products can be reported only while the market is on (S13, 20261203080000). On for the test (rolled back).
insert into public.site_settings (key, value) values ('feature.marketplace', '{"on": true}')
on conflict (key) do update set value = excluded.value;

-- 1. Signed out ---------------------------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_photos where n = 1), 'privacy')$q$, 'signed-out report');
select pg_temp.expect_error($q$select count(*) from public.content_reports$q$, 'anon reads reports');
select pg_temp.expect_error($q$select * from public.admin_reports('open', 10)$q$, 'anon lists reports');
reset role;

-- 2. Reporter: what may be reported --------------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"b2b2b2b2-0000-4000-8000-0000000000b2","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;

select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_photos where n = 1), 'bad_reason')$q$, 'unknown reason', 'report:reason');
select pg_temp.expect_error($q$select public.report_content('thing', (select id from t_photos where n = 1), 'spam')$q$, 'unknown kind', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('photo', gen_random_uuid(), 'privacy')$q$, 'unknown photo', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_ids where k = 'uploading'), 'privacy')$q$, 'photo still uploading', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_ids where k = 'pending_guide_photo'), 'privacy')$q$, 'photo of a guide not approved', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('crew', gen_random_uuid(), 'privacy')$q$, 'crew not reportable before S16', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('team', gen_random_uuid(), 'privacy')$q$, 'team not reportable before S16', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('listing', (select id from t_ids where k = 'listing_off'), 'spam')$q$, 'unpublished product', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('review', (select id from t_ids where k = 'review_hidden'), 'spam')$q$, 'hidden review', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('review', (select id from t_ids where k = 'review_pending_guide'), 'spam')$q$, 'review on a guide not approved', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('profile', '96969696-0000-4000-8000-000000000096', 'spam')$q$, 'guide not approved', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('profile', 'e2e2e2e2-0000-4000-8000-0000000000e2', 'spam')$q$, 'business not approved', 'report:unknown_subject');
select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_photos where n = 1), 'other', repeat('x', 501))$q$, 'note over 500', 'report:note_too_long');

-- 3. Reporter: limits (10 a day; the 25-hour-old one does not count) -------------------------
insert into t_reports (k, id) select 'p1', public.report_content('photo', (select id from t_photos where n = 1), 'privacy', 'Shows my child');
select pg_temp.check((select public.report_content('photo', (select id from t_photos where n = 1), 'offensive')) = (select id from t_reports where k = 'p1'),
                     'a second report about the same photo gives back the open one');
insert into t_reports (k, id) select 'listing', public.report_content('listing', (select id from t_ids where k = 'listing_on'), 'misleading');
insert into t_reports (k, id) select 'review', public.report_content('review', (select id from t_ids where k = 'review_ok'), 'offensive');
insert into t_reports (k, id) select 'guide', public.report_content('profile', '97979797-0000-4000-8000-000000000097', 'misleading');
insert into t_reports (k, id) select 'lodge', public.report_content('profile', 'e1e1e1e1-0000-4000-8000-0000000000e1', 'misleading');
select pg_temp.check((select count(*) = 4 from t_reports where k in ('listing', 'review', 'guide', 'lodge') and id is not null),
                     'published product, review, approved guide and business can be reported');
select public.report_content('photo', t.id, 'spam') from t_photos t where t.n between 2 and 6;
select pg_temp.check((select count(*) = 11 from public.content_reports), 'reporter sees their own reports only (10 new, 1 old)');
select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_photos where n = 11), 'spam')$q$, 'eleventh report in a day', 'rate_limited');
select pg_temp.check((select public.report_content('photo', (select id from t_photos where n = 1), 'spam')) = (select id from t_reports where k = 'p1'),
                     'a repeat of an open report still answers at the limit');
select pg_temp.expect_error($q$select reporter_id from public.content_reports limit 1$q$, 'reporter reads reporter_id');

-- 4. Second reporter on the same photo -----------------------------------------------------
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal1"}', true);
insert into t_reports (k, id) select 'p1b', public.report_content('photo', (select id from t_photos where n = 1), 'privacy');
insert into t_reports (k, id) select 'p2b', public.report_content('photo', (select id from t_photos where n = 2), 'spam');
select pg_temp.check((select count(*) = 2 from public.content_reports), 'second reporter sees only their own reports');

-- 5. Only admins with a two-step session see and resolve -----------------------------------
select pg_temp.expect_error($q$select public.admin_resolve_report((select id from t_reports where k = 'p1'), 'dismissed')$q$, 'reporter resolves', 'forbidden');
select pg_temp.expect_error($q$select * from public.admin_reports('open', 10)$q$, 'reporter lists reports', 'forbidden');

select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal1"}', true);
select pg_temp.expect_error($q$select public.admin_resolve_report((select id from t_reports where k = 'p1'), 'actioned')$q$, 'admin without two-step session resolves', 'forbidden');
select pg_temp.expect_error($q$select * from public.admin_reports('open', 10)$q$, 'admin without two-step session lists', 'forbidden');

select set_config('request.jwt.claims', '{"sub":"c3c3c3c3-0000-4000-8000-0000000000c3","role":"authenticated","aal":"aal2"}', true);
select pg_temp.expect_error($q$select * from public.admin_reports('closed', 10)$q$, 'unknown status', 'Unknown status');
-- QA N4: the temp table is made as postgres (the admin's claims stay set, so admin_reports still sees an
-- admin). rn is the position in the function's own output (with ordinality), so "oldest first" tests the
-- function's order, not an order this script imposes.
reset role;
create temp table t_queue on commit drop as
  select r.*, row_number() over (order by r.ordinality) as rn
  from public.admin_reports('open', 500) with ordinality r
  where r.reporter_id in ('b2b2b2b2-0000-4000-8000-0000000000b2', 'd4d4d4d4-0000-4000-8000-0000000000d4');
grant all on t_queue to authenticated;
set local role authenticated;
select pg_temp.check((select count(*) = 12 from t_queue), 'admin sees the twelve open made-up reports');
select pg_temp.check((select bool_and(a.created_at <= b.created_at) from t_queue a join t_queue b on b.rn = a.rn + 1), 'oldest first');
select pg_temp.check((select count(*) = 1 from public.admin_reports('open', 1)), 'limit is kept');
select pg_temp.check((select count(*) >= 1 from public.admin_reports('dismissed', 500) r where r.reporter_id = 'b2b2b2b2-0000-4000-8000-0000000000b2'),
                     'closed reports are listed by status');
select pg_temp.check((select open_reports_on_subject = 2 and photo_state = 'live' and photo_subject_id = '97979797-0000-4000-8000-000000000097'
                      from t_queue where id = (select id from t_reports where k = 'p1')), 'queue shows the photo and two reports on it');
select pg_temp.expect_error($q$select public.admin_resolve_report((select id from t_reports where k = 'p1'), 'open')$q$, 'resolve back to open', 'Unknown status');

-- Dismiss closes only that report.
select pg_temp.check((select public.admin_resolve_report((select id from t_reports where k = 'p2b'), 'dismissed')) = 1, 'dismiss closes one');

-- Remove the photo (S4 admin_check_media, reason 'report'), then close the report.
select pg_temp.check((select cardinality(paths) = 2 from public.admin_check_media((select id from t_photos where n = 1), 'removed', 'report')),
                     'removing gives back both files to delete');
select pg_temp.check((select public.admin_resolve_report((select id from t_reports where k = 'p1'), 'actioned')) = 2,
                     'actioned closes both reports on the photo');
select pg_temp.expect_error($q$select public.admin_resolve_report((select id from t_reports where k = 'p1b'), 'dismissed')$q$, 'resolve a closed report', 'already closed');
reset role;

select pg_temp.check((select state = 'removed' and removed_reason = 'report' from public.media where id = (select id from t_photos where n = 1)),
                     'removed photo keeps its row');
select pg_temp.check((select handled_by = 'c3c3c3c3-0000-4000-8000-0000000000c3' and handled_at is not null
                      from public.content_reports where id = (select id from t_reports where k = 'p1')), 'who and when are recorded');

-- 6. Removed photos are never public -------------------------------------------------------
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select pg_temp.check((select count(*) = 0 from public.media where id = (select id from t_photos where n = 1)), 'anon cannot see the removed photo');
select pg_temp.check((select count(*) = 11 from public.media where subject_id = '97979797-0000-4000-8000-000000000097' and field = 'gallery'), 'anon sees the other eleven');
reset role;
select set_config('request.jwt.claims', '{"sub":"d4d4d4d4-0000-4000-8000-0000000000d4","role":"authenticated","aal":"aal1"}', true);
set local role authenticated;
select pg_temp.check((select count(*) = 0 from public.media where id = (select id from t_photos where n = 1)), 'other people cannot see the removed photo');
select pg_temp.expect_error($q$select public.report_content('photo', (select id from t_photos where n = 1), 'privacy')$q$, 'report a removed photo', 'report:unknown_subject');
-- After a report is closed, the same person may report the same thing again (a new report).
select pg_temp.check((select public.report_content('photo', (select id from t_photos where n = 2), 'spam')) <> (select id from t_reports where k = 'p2b'),
                     're-report after close makes a new report');
reset role;

-- 7. Retention: note and reporter of reports closed over 12 months ago are cleared (Walter 2026-11-28, 2026-12-03)
select pg_temp.check(not has_function_privilege('anon', 'public.svc_content_reports_retention()', 'execute')
                     and not has_function_privilege('authenticated', 'public.svc_content_reports_retention()', 'execute')
                     and has_function_privilege('service_role', 'public.svc_content_reports_retention()', 'execute'),
                     'only the service clears report notes and reporters');
insert into t_ids (k, id) values ('old_closed', gen_random_uuid()), ('young_closed', gen_random_uuid()), ('old_open', gen_random_uuid()),
  ('old_no_note', gen_random_uuid());
insert into public.content_reports (id, reporter_id, subject_kind, subject_id, reason, note, status, handled_at, created_at)
values ((select id from t_ids where k = 'old_closed'), 'b2b2b2b2-0000-4000-8000-0000000000b2', 'profile', gen_random_uuid(), 'other',
        'A made-up note.', 'actioned', now() - interval '13 months', now() - interval '14 months'),
       ((select id from t_ids where k = 'young_closed'), 'b2b2b2b2-0000-4000-8000-0000000000b2', 'profile', gen_random_uuid(), 'other',
        'A made-up note.', 'dismissed', now() - interval '11 months', now() - interval '14 months'),
       ((select id from t_ids where k = 'old_open'), 'b2b2b2b2-0000-4000-8000-0000000000b2', 'profile', gen_random_uuid(), 'other',
        'A made-up note.', 'open', null, now() - interval '14 months'),
       ((select id from t_ids where k = 'old_no_note'), 'b2b2b2b2-0000-4000-8000-0000000000b2', 'profile', gen_random_uuid(), 'spam',
        null, 'dismissed', now() - interval '13 months', now() - interval '14 months');
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select pg_temp.check(public.svc_content_reports_retention() >= 2, 'retention clears at least the two made-up old reports');
select pg_temp.check(public.svc_content_reports_retention() = 0, 'a second run clears nothing');
reset role;
select pg_temp.check((select note is null and reporter_id is null and status = 'actioned' and reason = 'other' and handled_at is not null
                      from public.content_reports where id = (select id from t_ids where k = 'old_closed')),
                     'a report closed 13 months ago loses its note and reporter, the rest stays');
select pg_temp.check((select reporter_id is null from public.content_reports where id = (select id from t_ids where k = 'old_no_note')),
                     'an old closed report without a note still loses its reporter');
select pg_temp.check((select note = 'A made-up note.' and reporter_id = 'b2b2b2b2-0000-4000-8000-0000000000b2'
                      from public.content_reports where id = (select id from t_ids where k = 'young_closed')),
                     'a report closed 11 months ago keeps its note and reporter');
select pg_temp.check((select note = 'A made-up note.' and reporter_id = 'b2b2b2b2-0000-4000-8000-0000000000b2'
                      from public.content_reports where id = (select id from t_ids where k = 'old_open')),
                     'an open report keeps its note and reporter, however old');

select 'all passed';

rollback;
