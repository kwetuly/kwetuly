-- STATUS: NOT APPLIED anywhere. Walter pastes live SQL himself; run it on a test project first, then
-- supabase/checks/guide_submit_vip_tests.sql, then the security advisors.
-- RELEASE ORDER: apply 20261203010000, 20261203010100 (only once Walter approves the copy) and this
-- file BEFORE deploying the website or releasing the app built from this branch. (The website and app
-- fall back to the old "Send for checking" if submit_guide_for_checking is missing, but their admin
-- and step-3 screens need the columns from 20261203010000.)
-- Needs (all before this file): 20261012000200_guides.sql, 20261016000100_guide_packages.sql,
-- 20261031214101_feature_switches.sql (private.feature_on), 20261101000100_host_package_kinds.sql
-- (kind personal_host), 20261122000000_person_documents_identifiers.sql and
-- 20261203010000_guide_documents_public.sql (person_documents, person_document_checks).
--
-- Slice S8 follow-ups (Walter, yes; built on the S9 branch, which carries S8):
--   1. guide_private.submitted_at: when the guide last pressed "Send for checking" (sign-up step 4).
--      On guide_private, not guides, so it is never public (guide_private is read only by its owner
--      and admins). Set only by public.submit_guide_for_checking(), which checks steps 1 to 4 on the
--      server; a guard keeps clients from setting or changing it any other way. Shown to admins in
--      /admin/review.
--      Backfill: guides already waiting for approval whose steps 1 to 4 are done when this runs get
--      submitted_at = now(), so the review page does not call them unfinished (they sent their
--      profile before this was recorded). Guides whose steps are not done stay empty.
--   2. VIP hosting stays closed while the switch is off: a guide (or anyone not trusted) cannot add a
--      personal_host package that is not a draft, or move one out of draft, while
--      private.feature_on('service_concierge') is false. Hiding one (back to draft) always works.
--      The website and app hide the switch too; this is the server rule behind them.
--
-- Nothing here deletes data.
--
-- Undo:
--   drop trigger guide_packages_vip_guard on public.guide_packages;
--   drop function private.guard_vip_package();
--   drop function public.submit_guide_for_checking();
--   drop function private.guide_steps_done(uuid);
--   drop function private.guide_document_sent(uuid, public.person_document_kind, text);
--   drop trigger guide_private_submitted_guard on public.guide_private;
--   drop function private.guard_submitted_at();
--   alter table public.guide_private drop column submitted_at;

-- ---------------------------------------------------------------------------
-- 1. submitted_at
-- ---------------------------------------------------------------------------
alter table public.guide_private add column submitted_at timestamptz;

comment on column public.guide_private.submitted_at is
  'When the guide last pressed "Send for checking" with steps 1 to 4 done (or the backfill when 20261203010200 ran). Set only by submit_guide_for_checking().';

-- Not security definer. Clients (anon, authenticated, also admins on the website) cannot write it.
-- Only the security definer function below (role postgres), migrations and service_role can.
create or replace function private.guard_submitted_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.submitted_at is not null then
      raise exception 'Use "Send for checking"' using errcode = '42501';
    end if;
  elsif new.submitted_at is distinct from old.submitted_at then
    raise exception 'Use "Send for checking"' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_submitted_at() from public, anon, authenticated;

create trigger guide_private_submitted_guard
  before insert or update on public.guide_private
  for each row execute function private.guard_submitted_at();

-- Whether a document of this kind counts as sent (the same rule as guideDocumentsDone in
-- packages/shared/src/guide-documents.ts): a waiting row, an accepted row whose check is current, or
-- an old guide_private path that has no row, or whose copied row is still waiting or accepted.
create or replace function private.guide_document_sent(p_user uuid, p_kind public.person_document_kind, p_legacy_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
           select 1 from public.person_documents d
           where d.user_id = p_user and d.provider_id is null and d.kind = p_kind
             and (d.review_state = 'waiting'
                  or (d.review_state = 'accepted' and exists (
                        select 1 from public.person_document_checks c
                        where c.document_id = d.id and c.ended_at is null))))
      or (p_legacy_path is not null and not exists (
            select 1 from public.person_documents d
            where d.path = regexp_replace(p_legacy_path, '^verification/', '')
              and d.review_state not in ('waiting', 'accepted')));
$$;

revoke execute on function private.guide_document_sent(uuid, public.person_document_kind, text) from public, anon, authenticated;

-- Steps 1 to 4 of the guide sign-up (the same rules as guideStepsDone in packages/shared/src/steps.ts):
-- about you, what you do, documents (ID and guide licence sent), at least one trip sent or approved.
create or replace function private.guide_steps_done(p_guide uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select nullif(btrim(coalesce(g.display_name, '')), '') is not null
       and g.base_region is not null
       and coalesce(cardinality(g.languages), 0) > 0
       and g.photo_url is not null
       and nullif(btrim(coalesce(g.headline, '')), '') is not null
       and coalesce(cardinality(g.specialties), 0) > 0
       and private.guide_document_sent(g.owner_id, 'identity', p.id_document_path)
       and private.guide_document_sent(g.owner_id, 'guide_licence', p.license_document_path)
       and exists (select 1 from public.guide_packages k where k.guide_id = g.id and k.status in ('pending', 'approved'))
    from public.guides g
    left join public.guide_private p on p.guide_id = g.id
    where g.id = p_guide), false);
$$;

revoke execute on function private.guide_steps_done(uuid) from public, anon, authenticated;

-- Step 4 "Send for checking". The caller's own guide, still waiting for approval, with steps 1 to 4
-- done (checked here again: never trust the screen). Returns the time recorded.
create or replace function public.submit_guide_for_checking()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.guides;
  v_now timestamptz := now();
begin
  if (select auth.uid()) is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  select * into g from public.guides where owner_id = (select auth.uid()) for update;
  if not found then
    raise exception 'No guide profile yet' using errcode = 'P0002';
  end if;
  if g.verification_status <> 'pending' then
    raise exception 'Only a profile waiting for approval can be sent for checking' using errcode = '23514';
  end if;
  if not private.guide_steps_done(g.id) then
    raise exception 'Please finish steps 1 to 4 first' using errcode = '23514';
  end if;
  insert into public.guide_private (guide_id, submitted_at)
  values (g.id, v_now)
  on conflict (guide_id) do update set submitted_at = excluded.submitted_at;
  return v_now;
end;
$$;

revoke all on function public.submit_guide_for_checking() from public, anon;
grant execute on function public.submit_guide_for_checking() to authenticated;

-- Backfill (see the header): guides already waiting, with steps 1 to 4 done.
insert into public.guide_private (guide_id, submitted_at)
select g.id, now()
from public.guides g
where g.verification_status = 'pending'
  and not g.is_sample
  and private.guide_steps_done(g.id)
on conflict (guide_id) do update set submitted_at = coalesce(public.guide_private.submitted_at, excluded.submitted_at);

-- ---------------------------------------------------------------------------
-- 2. VIP hosting (personal_host) only while feature.service_concierge is on
-- ---------------------------------------------------------------------------
-- Runs after guide_packages_guard (triggers fire in name order), so it sees the status that guard
-- settled on (for example an edited approved package sent back to 'pending').
create or replace function private.guard_vip_package()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.is_trusted() then
    return new;
  end if;
  if new.kind = 'personal_host' and new.status <> 'draft'
     and (tg_op = 'INSERT' or new.status is distinct from old.status or new.kind is distinct from old.kind)
     and not private.feature_on('service_concierge') then
    raise exception 'VIP hosting is not open yet' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function private.guard_vip_package() from public, anon, authenticated;

create trigger guide_packages_vip_guard
  before insert or update on public.guide_packages
  for each row execute function private.guard_vip_package();
