-- STATUS: NOT APPLIED anywhere. Walter pastes live SQL himself; run it on a test project first, then
-- supabase/checks/marketplace_item_reports_tests.sql.
--
-- Slice S13 (marketplace screens): "Report this item" on the item page. S6's report check reads an item
-- as reportable when it is published and its BUSINESS is approved. Since S12 an item can also be sold by
-- a guide, and is shown only when it is approved, published and its seller is shown
-- (private.listing_public). This file re-creates private.report_subject_ok with only the 'listing' branch
-- changed to private.listing_public, so travellers can report exactly the items they can see. Nothing
-- else changes: no table, column, policy or data.
--
-- Needs (all before this file):
--   20261203000000_content_reports.sql       private.report_subject_ok (re-created here)
--   20261203020000_marketplace_listings.sql  private.listing_public
--   20261203020100_marketplace_listings_fixes.sql (applied with the file above)
--
-- Undo: re-create private.report_subject_ok exactly as in 20261203000000_content_reports.sql section 2,
-- with its revoke line.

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
    -- S13: shown items of any seller (business or guide), as private.listing_public decides.
    when 'listing' then private.listing_public(p_id)
    when 'review' then (select not r.hidden and g.verification_status = 'approved'
                        from public.guide_reviews r join public.guides g on g.id = r.guide_id where r.id = p_id)
    when 'profile' then exists (select 1 from public.guides g where g.id = p_id and g.verification_status = 'approved')
                     or exists (select 1 from public.providers p where p.id = p_id and p.verification_status = 'approved')
    -- 'crew' and 'team': S16 adds the tables and the lookups here.
  end, false);
$$;

revoke execute on function private.report_subject_ok(text, uuid) from public, anon, authenticated;
