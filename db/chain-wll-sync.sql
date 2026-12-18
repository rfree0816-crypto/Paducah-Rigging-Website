-- ============================================================================
-- Chain WLL sync — run in the Supabase SQL Editor (New query → Run). Safe to re-run.
--
-- After chain-cleanup.sql v3 the 4 rows it touched carry a cap_rating; the other
-- nine chain rows were left with cap_rating = null even though the site shows
-- their rated capacity. This sets the 9 missing ones so the database matches the
-- catalog page. Values are the published working load limits already in the
-- site's ITEMS data (NACM for Grade 70, Peerless / Tulsa Chain for Grade 100).
-- ============================================================================
begin;

update public.items set cap_rating = '4,700 lb'  where sku = 'PH-00587';  -- 5/16" GR70
update public.items set cap_rating = '6,600 lb'  where sku = 'PH-00588';  -- 3/8"  GR70
update public.items set cap_rating = '11,300 lb' where sku = 'PH-00589';  -- 1/2"  GR70
update public.items set cap_rating = '5,700 lb'  where sku = 'PH-00591';  -- 5/16" GR100
update public.items set cap_rating = '8,800 lb'  where sku = 'PH-00592';  -- 3/8"  GR100
update public.items set cap_rating = '15,000 lb' where sku = 'PH-00593';  -- 1/2"  GR100
update public.items set cap_rating = '22,600 lb' where sku = 'PH-00594';  -- 5/8"  GR100
update public.items set cap_rating = '35,300 lb' where sku = 'PH-00595';  -- 3/4"  GR100
update public.items set cap_rating = '42,700 lb' where sku = 'PH-00596';  -- 7/8"  GR100

-- check: 13 chain rows, all with a cap_rating
select sku, part, cap_rating from public.items where category = 'Chain' order by grp, sku;
-- should print 0
select count(*) as chain_rows_missing_wll from public.items where category = 'Chain' and cap_rating is null;

commit;
