-- STATUS: NOT APPLIED anywhere. Walter pastes live SQL himself; run it on a test project first, then
-- supabase/checks/marketplace_item_reports_tests.sql.
--
-- Slice S13 (marketplace screens): "Report this item" on the item page. S6's report check reads an item
-- as reportable when it is published and its BUSINESS is approved. Since S12 an item can also be sold by
-- a guide, and is shown only when it is approved, published and its seller is shown
-- (private.listing_public). This file re-creates private.report_subject_ok with only the 'listing' branch
-- changed to private.listing_public, so travellers can report exactly the items they can see.
--
-- It also makes the two marketplace switches hold on the server for reports and enquiries about items:
--   - private.report_subject_ok 'listing': the market switch (feature.marketplace) must be on, and for a
--     rental item also feature.marketplace_rentals.
--   - private.lead_target_ok(guide, provider, listing): same two switches for the item branch (the
--     market switch was already checked; the rentals switch is new). The other branches (enquiries that
--     name no item) are unchanged. public.report_content checks subjects only through report_subject_ok.
-- A missing switch row or a NULL counts as off (fail closed). Nothing else changes: no table, column,
-- policy or data; grants are as before.
--
-- Needs (all before this file):
--   20261203000000_content_reports.sql       private.report_subject_ok (re-created here)
--   20261203020000_marketplace_listings.sql  private.listing_public
--   20261203020100_marketplace_listings_fixes.sql (applied with the file above)
--   20261031214101_feature_switches.sql      private.feature_on
--
-- Undo: re-create private.report_subject_ok exactly as in 20261203000000_content_reports.sql section 2,
-- with its revoke line, and private.lead_target_ok(uuid, uuid, uuid) exactly as in
-- 20261203020000_marketplace_listings.sql section 9, with its revoke and grant lines.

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
    -- S13: shown items of any seller (business or guide), as private.listing_public decides, only while
    -- the market is on, and for rentals only while rentals are on.
    when 'listing' then coalesce(private.feature_on('marketplace'), false)
                        and private.listing_public(p_id)
                        and coalesce((select l.listing_type <> 'rent' or coalesce(private.feature_on('marketplace_rentals'), false)
                                      from public.listings l where l.id = p_id), false)
    when 'review' then (select not r.hidden and g.verification_status = 'approved'
                        from public.guide_reviews r join public.guides g on g.id = r.guide_id where r.id = p_id)
    when 'profile' then exists (select 1 from public.guides g where g.id = p_id and g.verification_status = 'approved')
                     or exists (select 1 from public.providers p where p.id = p_id and p.verification_status = 'approved')
    -- 'crew' and 'team': S16 adds the tables and the lookups here.
  end, false);
$$;

revoke execute on function private.report_subject_ok(text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Enquiries about an item: both marketplace switches (only the item branch changes).
-- ---------------------------------------------------------------------------
create or replace function private.lead_target_ok(p_guide uuid, p_provider uuid, p_listing uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.lead_target_ok(p_guide, p_provider)
     and (p_listing is null or (
            coalesce(private.feature_on('marketplace'), false)
            and exists (
              select 1 from public.listings l
              where l.id = p_listing and private.listing_public(l.id)
                and (l.listing_type <> 'rent' or coalesce(private.feature_on('marketplace_rentals'), false))
                and ((p_provider is not null and l.provider_id = p_provider)
                     or (p_guide is not null and l.guide_id = p_guide)))));
$$;

revoke execute on function private.lead_target_ok(uuid, uuid, uuid) from public;
grant execute on function private.lead_target_ok(uuid, uuid, uuid) to anon, authenticated;
