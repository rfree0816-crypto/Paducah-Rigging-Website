-- ============================================================================
-- Chain cleanup — run once in the Supabase SQL Editor (New query → Run)
-- Safe to re-run.
--   1. removes PH-00597 (1/16" GR100) — not a real chain size
--   2. corrects per-foot weights from the Tulsa Chain Grade 100 / 120 charts
--   3. adds the Grade 120 working load limits (3/8 = 10,600 lb, 1/2 = 17,900 lb)
--   4. clears chain part numbers that were shared across several sizes
-- Left for you: the 1/4" GR100 row (PH-00590). Standard Grade 100 sizes are
-- 7/32 (3,100 lb, 0.60 lb/ft) and 9/32 ("1/4", 4,300 lb, ~0.72 lb/ft) —
-- tell us which one it is and we will set its weight and rating.
-- ============================================================================
begin;

delete from public.items where sku = 'PH-00597';

update public.items set ship_weight_lb = 1.06 where sku = 'PH-00591';  -- 5/16 GR100
update public.items set ship_weight_lb = 1.52 where sku = 'PH-00592';  -- 3/8 GR100
update public.items set ship_weight_lb = 2.72 where sku = 'PH-00593';  -- 1/2 GR100
update public.items set ship_weight_lb = 3.72 where sku = 'PH-00594';  -- 5/8 GR100
update public.items set ship_weight_lb = 5.78 where sku = 'PH-00595';  -- 3/4 GR100
update public.items set ship_weight_lb = 7.32 where sku = 'PH-00596';  -- 7/8 GR100
update public.items set ship_weight_lb = 3.09 where sku = 'PH-00599';  -- 1/2 GR120 (was 1.75)

update public.items set cap_rating = '10,600 lb' where sku = 'PH-00598';  -- 3/8 GR120
update public.items set cap_rating = '17,900 lb' where sku = 'PH-00599';  -- 1/2 GR120

update public.items set part = '' where sku in
  ('PH-00590','PH-00591','PH-00593','PH-00594','PH-00595','PH-00596','PH-00598','PH-00599');

-- what chain looks like now (12 rows)
select sku, part, name, ship_weight_lb, cap_rating from public.items where category = 'Chain' order by grp, sku;
-- should print 371
select count(*) as items_loaded from public.items;

commit;
