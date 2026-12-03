-- STATUS: NOT APPLIED anywhere. Walter pastes live SQL himself; run it on a test project first, then
-- supabase/checks/content_reports_tests.sql, then the security advisors.
-- Needs: 20261126000100_media_uploads.sql (public.media, admin_check_media, private.media_subject_public),
-- 20261016001400_admin_two_step_business_gate_deposits_leads.sql (private.is_admin with the two-step
-- session), 20261013000200_guide_reviews.sql, 20261016000200_business_listings.sql.
--
-- Slice S6 (docs/team/wave2-briefs.md, design docs/team/design-2026-11-24.md sections 5 and 9.2):
-- one report table for photos, products, reviews, profiles, crew and teams.
--   public.report_content(kind, id, reason, note)  signed-in people only; at most 10 reports per
--     person per 24 hours ('rate_limited', P0001, like the enquiry limit); one open report per
--     person per thing (a second one gives back the first one's id and does not count).
--   public.admin_reports(status, limit)            admins with a two-step session, oldest first.
--   public.admin_resolve_report(id, status)        'actioned' or 'dismissed'; an 'actioned' report
--     also closes the other open reports about the same thing.
-- Photo actions (mark checked, remove with reason 'admin' or 'report') stay in
-- public.admin_check_media() from S4: it keeps the row as 'removed' and returns the file names, and
-- the admin server action deletes the files through the Storage API (SQL may not delete storage
-- objects).
-- Crew and team reports are allowed by the table but refused by report_content until S16 adds the
-- crew tables and extends private.report_subject_ok().
--
-- Retention (Walter approved 2026-11-28 for the note, 2026-12-03 for the reporter): 12 months after a
-- report is closed (actioned or dismissed), its note (free text that may hold personal details) and who
-- sent it (reporter_id) are cleared. The kind, thing reported, reason, status, who handled it and the
-- times stay, for the record of what was done. public.svc_content_reports_retention() does it; the
-- hourly media-sweep Edge Function calls it. Open reports are never cleared. A cleared report no longer
-- shows to its reporter ("Reporters read their own reports" needs reporter_id); the admin screen lists
-- open reports only and never shows the reporter.
-- FOR LEGAL (security review L5): the privacy page (apps/web/src/app/[lang]/privacy/page.tsx, around
-- lines 92 and 101) says admins read messages and requests to "deal with reports", but says nothing
-- about how long reports are kept. Suggested points for the privacy notice:
--   - 12 months after a report is closed (actioned or dismissed), its note and who sent it (reporter_id)
--     are cleared by the hourly sweep. Open reports keep both until an admin closes them. Who sent a
--     report is also cleared at once when that person deletes their account.
--   - The rest of the report (what was reported, the reason, status, who handled it and when) is kept
--     with no end date, as the record of what was done.
--   - Cleared notes and reporters stay in database backups until those backups expire (the backup period).
--   - The person reported is not told who reported.
--
-- Undo (only before real reports exist; dropping the table deletes them):
--   drop function public.svc_content_reports_retention(),
--     public.admin_resolve_report(uuid, text), public.admin_reports(text, int),
--     public.report_content(text, uuid, text, text), private.report_subject_ok(text, uuid);
--   drop table public.content_reports;

-- ---------------------------------------------------------------------------
-- 1. Table (reasons mirrored in packages/shared/src/reports.ts; reports.test.ts compares them)
-- ---------------------------------------------------------------------------
create table public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references public.profiles (id) on delete set null,
  subject_kind text not null check (subject_kind in ('photo', 'listing', 'review', 'profile', 'crew', 'team')),
  subject_id uuid not null,
  reason text not null check (reason in ('privacy', 'offensive', 'misleading', 'not_theirs', 'unsafe', 'spam', 'other')),
  note text check (char_length(note) <= 500),
  status text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  handled_by uuid references public.profiles (id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  constraint content_reports_handled check ((status = 'open') = (handled_at is null))
);

comment on table public.content_reports is
  'Reports about photos, products, reviews, profiles, crew and teams (S6). Written only by public.report_content; handled by admins through admin_reports and admin_resolve_report.';

create index content_reports_open_idx on public.content_reports (status, created_at);
create index content_reports_subject_idx on public.content_reports (subject_kind, subject_id);
create index content_reports_reporter_idx on public.content_reports (reporter_id, created_at);
-- One open report per person per thing.
create unique index content_reports_one_open on public.content_reports (reporter_id, subject_kind, subject_id)
  where status = 'open';

alter table public.content_reports enable row level security;

-- Reporters see their own reports (for "You reported this"); admins read through admin_reports().
create policy "Reporters read their own reports" on public.content_reports
  for select to authenticated
  using (reporter_id = (select auth.uid()));

-- Nobody writes directly: report_content and admin_resolve_report are the only ways in.
revoke all on public.content_reports from public, anon, authenticated;
grant select (id, subject_kind, subject_id, reason, note, status, created_at) on public.content_reports to authenticated;

-- ---------------------------------------------------------------------------
-- 2. What may be reported: something people can see now.
-- Security definer: answers yes or no about one id.
-- ---------------------------------------------------------------------------
create or replace function private.report_subject_ok(p_kind text, p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(case p_kind
    when 'photo' then (select m.state in ('live', 'checked') and private.media_subject_public(m.subject_kind, m.subject_id)
                       from public.media m where m.id = p_id)
    when 'listing' then (select l.is_published and p.verification_status = 'approved'
                         from public.listings l join public.providers p on p.id = l.provider_id where l.id = p_id)
    when 'review' then (select not r.hidden and g.verification_status = 'approved'
                        from public.guide_reviews r join public.guides g on g.id = r.guide_id where r.id = p_id)
    when 'profile' then exists (select 1 from public.guides g where g.id = p_id and g.verification_status = 'approved')
                     or exists (select 1 from public.providers p where p.id = p_id and p.verification_status = 'approved')
    -- 'crew' and 'team': S16 adds the tables and the lookups here.
  end, false);
$$;

revoke execute on function private.report_subject_ok(text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Report something
-- ---------------------------------------------------------------------------
create or replace function public.report_content(p_subject_kind text, p_subject_id uuid, p_reason text, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_id uuid;
  v_count int;
begin
  if v_uid is null then
    raise exception 'report:sign_in' using errcode = '42501';
  end if;
  if p_subject_kind is null or p_subject_kind not in ('photo', 'listing', 'review', 'profile', 'crew', 'team') then
    raise exception 'report:unknown_subject' using errcode = '22023';
  end if;
  if p_reason is null or p_reason not in ('privacy', 'offensive', 'misleading', 'not_theirs', 'unsafe', 'spam', 'other') then
    raise exception 'report:reason' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'report:note_too_long' using errcode = '22023';
  end if;
  if p_subject_id is null or not private.report_subject_ok(p_subject_kind, p_subject_id) then
    raise exception 'report:unknown_subject' using errcode = '22023';
  end if;

  -- One report at a time per person, so the count below cannot be raced.
  perform pg_advisory_xact_lock(hashtext('content-report:' || v_uid::text));

  select r.id into v_id from public.content_reports r
  where r.reporter_id = v_uid and r.subject_kind = p_subject_kind and r.subject_id = p_subject_id and r.status = 'open';
  if found then
    return v_id;
  end if;

  select count(*) into v_count from public.content_reports r
  where r.reporter_id = v_uid and r.created_at > now() - interval '24 hours';
  if v_count >= 10 then
    raise exception 'rate_limited' using errcode = 'P0001',
      hint = 'Too many reports in the last day. Please try again later.';
  end if;

  insert into public.content_reports (reporter_id, subject_kind, subject_id, reason, note)
  values (v_uid, p_subject_kind, p_subject_id, p_reason, v_note)
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.report_content(text, uuid, text, text) from public, anon;
grant execute on function public.report_content(text, uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Admin queue (two-step session: private.is_admin checks aal2)
-- ---------------------------------------------------------------------------
-- Oldest first. For photos, the photo's files, state and owner subject come along so the queue can
-- show the picture and link to the page.
create or replace function public.admin_reports(p_status text default 'open', p_limit int default 100)
returns table (
  id uuid, reporter_id uuid, subject_kind text, subject_id uuid, reason text, note text, status text,
  handled_by uuid, handled_at timestamptz, created_at timestamptz,
  photo_path text, photo_thumb_path text, photo_state public.media_state,
  photo_subject_kind public.media_subject_kind, photo_subject_id uuid,
  open_reports_on_subject int
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('open', 'actioned', 'dismissed') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  return query
    select r.id, r.reporter_id, r.subject_kind, r.subject_id, r.reason, r.note, r.status,
           r.handled_by, r.handled_at, r.created_at,
           m.path, m.thumb_path, m.state, m.subject_kind, m.subject_id,
           (select count(*)::int from public.content_reports o
            where o.subject_kind = r.subject_kind and o.subject_id = r.subject_id and o.status = 'open')
    from public.content_reports r
    left join public.media m on r.subject_kind = 'photo' and m.id = r.subject_id
    where r.status = p_status
    order by r.created_at
    limit greatest(1, least(coalesce(p_limit, 100), 500));
end;
$$;

-- Closes a report. 'actioned' (something was done, for example the photo was removed) also closes
-- the other open reports about the same thing. Returns how many reports were closed.
create or replace function public.admin_resolve_report(p_id uuid, p_status text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.content_reports;
  v_count int;
begin
  if not (select private.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('actioned', 'dismissed') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  select * into r from public.content_reports c where c.id = p_id for update;
  if not found or r.status <> 'open' then
    raise exception 'This report is already closed' using errcode = '23514';
  end if;
  update public.content_reports c
  set status = p_status, handled_by = (select auth.uid()), handled_at = now()
  where c.status = 'open'
    and (c.id = p_id
         or (p_status = 'actioned' and c.subject_kind = r.subject_kind and c.subject_id = r.subject_id));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.admin_reports(text, int) from public, anon;
revoke all on function public.admin_resolve_report(uuid, text) from public, anon;
grant execute on function public.admin_reports(text, int) to authenticated;
grant execute on function public.admin_resolve_report(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Retention: note and reporter of reports closed more than 12 months ago are cleared (service only)
-- ---------------------------------------------------------------------------
create or replace function public.svc_content_reports_retention()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  update public.content_reports r
  set note = null, reporter_id = null
  where r.status in ('actioned', 'dismissed')
    and r.handled_at < now() - interval '12 months'
    and (r.note is not null or r.reporter_id is not null);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.svc_content_reports_retention() from public, anon, authenticated;
grant execute on function public.svc_content_reports_retention() to service_role;
