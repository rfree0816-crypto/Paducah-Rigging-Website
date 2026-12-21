#!/usr/bin/env bash
# ============================================================================
# Proves the security properties of db/schema.sql on a real Postgres.
# Not a smoke test: every line asserts a specific rule that, if broken,
# either leaks contract pricing or lets a customer set their own price.
#
#   ./db/verify.sh
# ============================================================================
set -uo pipefail

DB=phat_verify
PSQL="psql -tAq -d $DB"
pass=0; fail=0

ok() { pass=$((pass+1)); }
bad() { fail=$((fail+1)); echo "  FAIL: $1"; }

expect_val() {   # sql, want, label
  local got
  got=$($PSQL -c "$1" 2>&1)
  if [ "$got" = "$2" ]; then ok; else bad "$3 — got [$got] want [$2]"; fi
}

expect_err() {   # sql, regex, label
  local got
  got=$($PSQL -c "$1" 2>&1)
  if echo "$got" | grep -qiE "$2"; then ok; else bad "$3 — expected error /$2/, got [$got]"; fi
}

expect_matches() { # sql, regex, label
  local got
  got=$($PSQL -c "$1" 2>&1)
  if echo "$got" | grep -qE "$2"; then ok; else bad "$3 — got [$got]"; fi
}

echo "== resetting $DB =="
dropdb --if-exists $DB
createdb $DB
psql -q -d $DB -f "$(dirname "$0")/local-test-harness.sql" >/dev/null || { echo "harness failed"; exit 1; }
psql -q -d $DB -f "$(dirname "$0")/schema.sql" >/dev/null || { echo "schema failed"; exit 1; }
echo "== schema loaded clean =="

A=11111111-1111-1111-1111-111111111111   # approved Bronze customer
B=22222222-2222-2222-2222-222222222222   # approved Standard customer
C=33333333-3333-3333-3333-333333333333   # admin
D=44444444-4444-4444-4444-444444444444   # signed up, NOT approved

psql -q -d $DB >/dev/null <<SQL
insert into auth.users (id, email, raw_user_meta_data) values
  ('$A','a@aco.com','{"company":"A Co","ship_to":"1 A St"}'),
  ('$B','b@bco.com','{"company":"B Co","ship_to":"9 B St"}'),
  ('$C','admin@phat.com','{"company":"Phat Rigging"}'),
  ('$D','d@dco.com','{"company":"D Co"}');
update public.accounts set role='admin', approved=true, tier='Gold'   where email='admin@phat.com';
update public.accounts set approved=true, tier='Bronze'                where email='a@aco.com';
update public.accounts set approved=true, tier='Standard'              where email='b@bco.com';
insert into public.items (sku, part, name, category, uom, ship_weight_lb, list_price) values
  ('PH-00150','1018375','1/4" SPA','Shackles','ea',0.1, 10.00),
  ('PH-00160','1018419','3/8" SPA','Shackles','ea',0.35,20.00);   -- test prices, not real ones
SQL

echo
echo "-- 1. the price wall (anonymous visitor) --"
expect_err  "set role anon; select list_price from public.items limit 1;" \
            "permission denied" "anon cannot read list_price"
expect_val  "set role anon; select count(*) from public.items;" \
            "2" "anon can browse the catalog"
expect_val  "set role anon; select name from public.items where sku='PH-00150';" \
            '1/4" SPA' "anon sees item names"
expect_err  "set role anon; select * from public.items limit 1;" \
            "permission denied" "anon select * fails loudly instead of leaking"
expect_err  "set role anon; select email from public.accounts limit 1;" \
            "permission denied" "anon cannot read the customer list"
expect_val  "set role anon; select count(*) from public.tiers;" \
            "4" "anon can read the published tier schedule"

expect_err  "set request.jwt.claim.sub='$D'; set role authenticated; select list_price from public.items limit 1;" \
            "permission denied" "a signed-in but UNAPPROVED account cannot read list_price"
expect_err  "set request.jwt.claim.sub='$A'; set role authenticated; select list_price from public.items limit 1;" \
            "permission denied" "even an approved account cannot read the column directly (my_prices only)"
expect_val  "set request.jwt.claim.sub='$D'; set role authenticated; select count(*) from public.my_prices();" \
            "0" "my_prices() gives an unapproved account nothing"
expect_val  "set request.jwt.claim.sub='$A'; set role authenticated; select list_price from public.my_prices() where sku='PH-00150';" \
            "10.00" "my_prices() gives an approved account the list price"
expect_err  "set role anon; select * from public.my_prices();" \
            "permission denied" "anon cannot call my_prices()"

echo
echo "-- 2. orders require an approved account --"
expect_err  "select public.place_order('[{\"sku\":\"PH-00150\",\"qty\":1}]'::jsonb);" \
            "not signed in" "placeholder: no identity = no order"
expect_err  "set request.jwt.claim.sub='$D'; set role authenticated; select public.place_order('[{\"sku\":\"PH-00150\",\"qty\":1}]'::jsonb);" \
            "not approved" "unapproved account cannot order"

echo
echo "-- 3. server recomputes price; the browser cannot influence it --"
expect_val  "set request.jwt.claim.sub='$A'; set role authenticated; select (public.place_order('[{\"sku\":\"PH-00150\",\"qty\":2,\"unit_price\":0.01,\"price\":0.01,\"extended\":0.02}]'::jsonb,'1 A St','LTL')->>'subtotal')::numeric;" \
            "19.60" "subtotal uses DB price x tier (10.00 x .98 x 2), not the sent 0.01"
expect_val  "set request.jwt.claim.sub='$A'; set role authenticated; select (public.place_order('[{\"sku\":\"PH-00150\",\"qty\":2}]'::jsonb,'1 A St','LTL')->>'freight')::numeric;" \
            "145.04" "freight computed server-side from the rate card"
expect_val  "set request.jwt.claim.sub='$A'; set role authenticated; select (public.place_order('[{\"sku\":\"PH-00150\",\"qty\":2}]'::jsonb,'1 A St','LTL')->>'total')::numeric;" \
            "165.82" "total = recomputed subtotal + freight + tax"
expect_val  "select unit_price from public.order_lines order by id desc limit 1;" \
            "9.80" "stored line price is the Bronze net price"
expect_val  "select count(*) from public.order_lines where unit_price = 0.01;" \
            "0" "no line was ever stored at the tampered price"

echo
echo "-- 4. customers see only their own orders --"
expect_val  "set request.jwt.claim.sub='$A'; set role authenticated; select count(*) > 0 from public.orders;" \
            "t" "customer A sees their own orders"
expect_val  "set request.jwt.claim.sub='$B'; set role authenticated; select count(*) from public.orders;" \
            "0" "customer B sees none of A's orders"
expect_val  "set request.jwt.claim.sub='$B'; set role authenticated; select count(*) from public.order_lines;" \
            "0" "customer B cannot read A's order lines"
expect_val  "set request.jwt.claim.sub='$B'; set role authenticated; select count(*) from public.accounts;" \
            "1" "customer B sees only their own account row"

echo
echo "-- 5. customers cannot promote themselves --"
expect_err  "set request.jwt.claim.sub='$B'; set role authenticated; update public.accounts set tier='Gold' where id='$B';" \
            "permission denied" "customer cannot set their own tier"
expect_err  "set request.jwt.claim.sub='$B'; set role authenticated; update public.accounts set approved=true, spend=999999 where id='$D';" \
            "permission denied" "customer cannot approve someone else"
expect_val  "select tier from public.accounts where id='$B';" \
            "Standard" "B's tier is unchanged after the attempt"
expect_val  "set request.jwt.claim.sub='$B'; set role authenticated; select count(*) from public.pending_accounts();" \
            "0" "a non-admin gets nothing from the pending queue"
expect_err  "set request.jwt.claim.sub='$B'; set role authenticated; select public.approve_account('$D','Gold');" \
            "admins only" "customer cannot call approve_account"
expect_err  "set request.jwt.claim.sub='$B'; set role authenticated; select public.place_order('[{\"sku\":\"PH-NOPE\",\"qty\":1}]'::jsonb);" \
            "unknown or inactive" "unknown SKU is rejected, not silently priced"
expect_err  "set request.jwt.claim.sub='$B'; set role authenticated; select public.place_order('[{\"sku\":\"PH-00150\",\"qty\":0}]'::jsonb);" \
            "at least 1" "zero quantity is rejected"

echo
echo "-- 6. admin can approve, and only admin --"
expect_val  "set request.jwt.claim.sub='$C'; set role authenticated; select (public.approve_account('$D','Bronze')).tier;" \
            "Bronze" "admin approves D at Bronze"
expect_val  "select approved from public.accounts where id='$D';" \
            "t" "D is now approved"
expect_val  "set request.jwt.claim.sub='$D'; set role authenticated; select (public.place_order('[{\"sku\":\"PH-00160\",\"qty\":1}]'::jsonb,'4 D St','LTL')->>'subtotal')::numeric;" \
            "19.60" "newly approved D can order at their tier (20.00 x .98)"
expect_val  "set request.jwt.claim.sub='$B'; set role authenticated; select count(*) from public.orders;" \
            "0" "B still sees only their own (empty) history"

echo
echo "-- 7. anon cannot create orders at all --"
expect_err  "set role anon; insert into public.orders (id, account_id, tier_at_order) values ('X','$A','Gold');" \
            "permission denied" "anon cannot insert an order row directly"

expect_err  "set role anon; select * from public.place_order('[{\"sku\":\"PH-00150\",\"qty\":1}]'::jsonb);" \
            "permission denied|not signed in" "anon cannot call place_order via default PUBLIC execute"

echo
echo "======================================"
echo "  $pass passed, $fail failed"
echo "======================================"
[ "$fail" -eq 0 ] || exit 1
