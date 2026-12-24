# Supabase setup — phase 1

Real accounts, server-side pricing, and orders that reach an inbox. **The custom
domain stays unconnected** — everything below points at the GitHub Pages URL.

---

## Why Supabase and not something else

The site is one static file on GitHub Pages. Pages can't run a server, so the
backend has to be a hosted service the page calls directly. Supabase gives us
Postgres, real authentication, and row-level security — which is what makes it
safe to ship a public page that holds the *only* copy of your contract pricing.

Rule that makes it work: **the anon key is public and that's fine.** It's a
public identifier, not a password. What protects the data is the SQL in
`schema.sql` — column grants and RLS. The `service_role` key is a master key and
must never appear in the page, in the repo, or in a screenshot.

---

## 1. Create the project

1. Sign up at [supabase.com](https://supabase.com) — free tier is enough to build and test.
2. **New project.** Name it `PhatRigging`.
3. **Region.** The dropdown shows `Americas`; click "Need a specific region?" and pick **East US (North Virginia)** — closest to Paducah.
4. **GitHub (optional):** leave it blank. Not needed.
5. **Database password:** save it in a password manager. You won't need it for the site.
6. **Data access** — the three checkboxes:

| Checkbox | Set it to | Why |
|---|---|---|
| Enable Data API | **ON** | The page talks to Postgres through this |
| Grant API access to new tables automatically | **OFF** | Auto-grant hands `anon` table-level SELECT, which includes `list_price` — that undoes the column-level price wall in `schema.sql` |
| Enable RLS on new tables automatically | **ON** (optional) | Harmless safety net; `schema.sql` already enables RLS on every table it creates |

## 2. Collect two values

**Settings → API Keys** (Supabase has no separate "Settings → API" page now; the **Connect** dialog also shows both):

| Value | Goes where | Secret? |
|---|---|---|
| Project URL (`https://xxxx.supabase.co`) | `SUPABASE_URL` in the page | No |
| **Publishable** key (`sb_publishable_...`) | `SUPABASE_KEY` in the page | No |

Send me those two and I'll wire the client. Use the **publishable** key, not a long `eyJ...` string — the legacy `anon` and `service_role` keys are being deprecated in early 2027, and `eyJ...` means you copied a legacy key.

Never send the **secret** key (`sb_secret_...`) or the legacy `service_role` key.

## 3. Run the schema

SQL Editor → New query → paste all of `db/schema.sql` → **Run**.

Creates: `accounts`, `items`, `orders`, `order_lines`, `tiers`, `freight_rates`,
plus the functions `place_order`, `approve_account`, `set_account_tier`,
`pending_accounts`, and the price-hiding grants.

Re-running it is safe — every statement is idempotent.

## 4. Point auth at the Pages URL (not the domain)

Authentication → URL Configuration:

- **Site URL:** `https://rfree0816.github.io/Paducah-Rigging-Website/`
- **Redirect URLs:** add the same URL, plus `https://rfree0816.github.io/Paducah-Rigging-Website/**`

For a prototype, turn **Confirm email** off (Authentication → Providers → Email).
Otherwise every test signup needs a real inbox click, and the built-in email
sender is rate-limited to a handful per hour.

**When you later connect the domain**, this is the only place that changes: set
Site URL to the new domain and add it to Redirect URLs. Nothing in the code.

## 5. Make yourself the admin

Sign up once through the site, then in the SQL editor:

```sql
update public.accounts
   set role = 'admin', approved = true, tier = 'Gold'
 where email = 'ryan@phatrigging.com';   -- your address
```

You now have the approval queue. Everyone else who signs up lands in it as
unapproved and can browse but not order.

## 6. Load the catalog

`items` is the price list. **Prices are never committed to this repo** — it is public,
and GitHub Pages serves every file in it. `db/items-seed.sql` loads names, part numbers,
weights and ratings only; it updates rows that already exist and does not touch
`list_price`. Enter or change prices in Supabase (Table Editor → `items` → `list_price`),
or import a CSV kept off GitHub.

## 6b. Prices only for approved accounts (Dec 21)

Run `db/dec21-prices-approved-only.sql` once. Anyone can create an account through the
request form, so "signed in" is not enough: after this file, `list_price` can't be read
directly by anyone, and the page gets prices from `my_prices()`, which returns them only
to **approved** accounts.

## 6c. Order status and quote requests (Dec 21; added to this guide Dec 22)

Run `db/dec21-quotes-status.sql` once. It adds:

- `set_order_status()`: the **Status** dropdown on each order under Approvals → Recent orders
  (Received / Confirmed / In production / Shipped / **Cancelled**). Only admins can use it.
- `request_quote()` and the `quotes` / `quote_lines` tables: the **Request a quote** button.

Without this file, both of those fail on the live site. It drops nothing and is safe to run again.

## 7. Verify before trusting it

```bash
./db/verify.sh
```

Runs against a real Postgres and asserts, among other things:

- an anonymous visitor **cannot read `list_price`** — a naked `select *` errors rather than leaking
- a cart claiming `"unit_price": 0.01` is still billed at the database price
- one customer cannot read another's orders
- a customer cannot raise their own tier or approve themselves
- an unapproved account cannot place an order

Last run: **29 passed, 0 failed.**

---

## What changes on the site

| Today | After |
|---|---|
| `SEED_ACCOUNTS` array with `pw: 'demo'` in the page source | Supabase Auth, hashed passwords |
| Prices embedded in `ITEMS` for all 372 items | Prices in Postgres, unreadable without sign-in |
| `localStorage` per browser | Real rows, same on every device |
| Formspree (50 submissions/month) | Database record + email to `orders@` |
| Anyone sees every tier's discount off list | Only their own tier's net price |

## Order of work

1. Schema + verify ← **done**
2. Client wiring: sign-in, sign-up, catalog from DB, order via `place_order()`
3. Admin screen: pending queue, one-click approve at a tier
4. Email on new order (Resend or Postmark — not Formspree)
5. Stripe payment links, once freight weights are real

## Not in phase 1

- **Card payments.** Waiting on real weights; freight is still estimated, so a charged total would be a guess. Order → rep confirms freight → payment link is the honest path.
- **The custom domain.** Deliberately deferred.

### 6d. Lighting items (Dec 24)

Run `db/dec24-lighting.sql` once in the SQL Editor (New query). It adds the 15 Lighting SKUs
(PH-00600 … PH-00614) that the site lists in its Lighting category. `request_quote()` only accepts
SKUs that exist in `public.items`, so without this step "Request a quote" on a cart holding a light
fails. `list_price` is a 0.00 placeholder (the column is NOT NULL) and is never shown: the site
treats every Lighting SKU as quote-only. Do not enter prices for them.
