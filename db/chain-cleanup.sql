-- ============================================================================
-- Chain cleanup v3 — run in the Supabase SQL Editor (New query → Run). Safe to re-run.
--
-- Naming (per the shop): "1/16" = 7/32 chain, "1/4" = 9/32 chain.
--   1. restores PH-00597 (shop "1/16" = 7/32 GR100) with the real 7/32 figures
--   2. sets PH-00590 (shop "1/4" = 9/32 GR100) to the real 9/32 figures
--   3. names both rows with the actual diameter in brackets
--   4. corrects GR100 / GR120 per-foot weights from the Tulsa Chain charts
--   5. adds the GR120 working load limits (3/8 = 10,600 lb, 1/2 = 17,900 lb)
--   6. loads the shop's barrel codes for the 8 rows that were blank
-- ============================================================================
begin;

-- 1 + 3. shop "1/16" row is 7/32 chain: 3,100 lb WLL, 0.60 lb/ft
insert into public.items
  (sku, part, name, category, grp, uom, ship_weight_lb, weight_estimated,
   wll_vertical, wll_choker, wll_basket, cap_rating, list_price)
values
  ('PH-00597', 'CHAIN1002401', '1/16" (7/32") GR100 Alloy Chain — cut to length', 'Chain', 'GR100', 'ft', 0.60, false, null, null, null, '3,100 lb', 5.4337)
on conflict (sku) do update set
  part = excluded.part, name = excluded.name, category = excluded.category, grp = excluded.grp, uom = excluded.uom,
  ship_weight_lb = excluded.ship_weight_lb, weight_estimated = excluded.weight_estimated,
  wll_vertical = excluded.wll_vertical, wll_choker = excluded.wll_choker, wll_basket = excluded.wll_basket,
  cap_rating = excluded.cap_rating, list_price = excluded.list_price;

-- 2 + 3. shop "1/4" row is 9/32 chain: 4,300 lb WLL, 0.73 lb/ft
update public.items set name = '1/4" (9/32") GR100 Alloy Chain — cut to length', ship_weight_lb = 0.73, cap_rating = '4,300 lb', part = ''
 where sku = 'PH-00590';

-- 4. GR100 / GR120 weights (Tulsa Chain Grade 100 / 120 specification charts)
update public.items set ship_weight_lb = 1.06 where sku = 'PH-00591';  -- 5/16 GR100
update public.items set ship_weight_lb = 1.52 where sku = 'PH-00592';  -- 3/8 GR100
update public.items set ship_weight_lb = 2.72 where sku = 'PH-00593';  -- 1/2 GR100
update public.items set ship_weight_lb = 3.72 where sku = 'PH-00594';  -- 5/8 GR100
update public.items set ship_weight_lb = 5.78 where sku = 'PH-00595';  -- 3/4 GR100
update public.items set ship_weight_lb = 7.32 where sku = 'PH-00596';  -- 7/8 GR100
update public.items set ship_weight_lb = 1.747 where sku = 'PH-00598'; -- 3/8 GR120
update public.items set ship_weight_lb = 3.091 where sku = 'PH-00599'; -- 1/2 GR120

-- 5. GR120 working load limits
update public.items set cap_rating = '10,600 lb' where sku = 'PH-00598';
update public.items set cap_rating = '17,900 lb' where sku = 'PH-00599';

-- 6. barrel codes from the shop: CHAIN + grade + year + barrel number
update public.items set part = 'CHAIN1002601' where sku in ('PH-00590','PH-00591','PH-00595');
update public.items set part = 'CHAIN1002603' where sku in ('PH-00593','PH-00594');
update public.items set part = 'CHAIN1002501' where sku = 'PH-00596';
update public.items set part = 'CHAIN1202601' where sku = 'PH-00598';
update public.items set part = 'CHAIN1202501' where sku = 'PH-00599';

-- check: 13 chain rows
select sku, part, name, ship_weight_lb, cap_rating from public.items where category = 'Chain' order by grp, sku;
-- should print 372
select count(*) as items_loaded from public.items;

commit;
