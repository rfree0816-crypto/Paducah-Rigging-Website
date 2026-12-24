-- ============================================================================
-- Phatrigging — Lighting (Dec 24): 15 Glamox marine light SKUs, quoted only.
-- Run once in the Supabase SQL Editor (New query).
--
-- Why: "Request a quote" (db/dec21-quotes-status.sql) only accepts SKUs that exist in
-- public.items, so a cart holding a light needs these rows to send a quote request.
--
-- These lights have NO online price. list_price is set to 0.00 as a placeholder because
-- the column is NOT NULL. The site marks every Lighting SKU quote-only in its own ITEMS
-- data ("quote": true), so a price is never shown or used for them — do not enter one.
--
-- Idempotent: re-running updates the descriptive fields, never list_price.
-- ============================================================================
insert into public.items (sku, part, name, category, grp, uom, ship_weight_lb, weight_estimated, list_price, active)
values
  ('PH-00600', 'LN1000021',     'RLX C G2 floodlight — 80W, 100–277 VAC, wide beam',      'Lighting', 'Floodlights',      'ea', 13.23, false, 0, true),
  ('PH-00601', 'LN1001200',     'RLX C G2 floodlight — 80W, 24 VDC, 40° beam',          'Lighting', 'Floodlights',      'ea', 14.20, false, 0, true),
  ('PH-00602', 'LN1002654',     'RLX D G3 floodlight — 240W, 100–277 VAC, wide beam',   'Lighting', 'Floodlights',      'ea', 31.31, false, 0, true),
  ('PH-00603', 'LNSLS-11011-BG', 'SL1 LED searchlight — black, with grid',              'Lighting', 'Searchlights',     'ea', 50.71, false, 0, true),
  ('PH-00604', 'LNSLS-21011-W', 'SL2 LED searchlight — white',                          'Lighting', 'Searchlights',     'ea', 101.41, false, 0, true),
  ('PH-00605', '3666003000',    'Series 60 — masthead white 225°, 24 VDC',              'Lighting', 'Navigation lights', 'ea', 3.31, false, 0, true),
  ('PH-00606', '3666005000',    'Series 60 — masthead white 225°, 115/230 VAC',         'Lighting', 'Navigation lights', 'ea', 4.19, false, 0, true),
  ('PH-00607', '3667703000',    'Series 60 — stern white 135°, 24 VDC',                 'Lighting', 'Navigation lights', 'ea', 3.31, false, 0, true),
  ('PH-00608', '3668103000',    'Series 60 — starboard green 112.5°, 24 VDC',           'Lighting', 'Navigation lights', 'ea', 3.31, false, 0, true),
  ('PH-00609', '3669203000',    'Series 60 — port red 112.5°, 24 VDC',                  'Lighting', 'Navigation lights', 'ea', 3.31, false, 0, true),
  ('PH-00610', '3671003000',    'Series 61 — masthead white 225°, 24 VDC',              'Lighting', 'Navigation lights', 'ea', 3.31, false, 0, true),
  ('PH-00611', '3673103000',    'Series 61 — starboard green 112.5°, 24 VDC',           'Lighting', 'Navigation lights', 'ea', 3.31, false, 0, true),
  ('PH-00612', '3674203000',    'Series 61 — port red 112.5°, 24 VDC',                  'Lighting', 'Navigation lights', 'ea', 3.31, false, 0, true),
  ('PH-00613', 'LN1002267',     'RLX CxZ1.21 floodlight — 80W, 100–277 VAC, Zone 1',    'Lighting', 'Hazardous area',   'ea', 21.16, false, 0, true),
  ('PH-00614', 'LN1002390',     'RLX DxZ1.21 floodlight — 160W, 100–277 VAC, Zone 1',   'Lighting', 'Hazardous area',   'ea', 31.44, false, 0, true)
on conflict (sku) do update set
  part            = excluded.part,
  name            = excluded.name,
  category        = excluded.category,
  grp             = excluded.grp,
  uom             = excluded.uom,
  ship_weight_lb  = excluded.ship_weight_lb,
  weight_estimated = excluded.weight_estimated,
  active          = excluded.active;

-- sanity: should print 15
select count(*) as lighting_items from public.items where category = 'Lighting';
