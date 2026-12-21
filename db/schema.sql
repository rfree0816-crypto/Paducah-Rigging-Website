-- ============================================================================
-- Phatrigging order portal — server schema
-- Target: Supabase (Postgres 15+).
-- Runs unchanged on plain Postgres if local-test-harness.sql is loaded first.
--
-- Four rules this file enforces, in order of how badly they bite:
--   1. An anonymous visitor can browse the catalog but CANNOT read a price.
--      Column-level grants, not RLS, because RLS is row-level and price is a column.
--   2. Prices are never trusted from the browser. place_order() recomputes every
--      line from items.list_price and the caller's own tier.
--   3. A customer can only see their own account and their own orders.
--   4. Only an admin can approve an account, change a tier, or set spend.
--
-- Nothing here is destructive: every statement is idempotent (create if not
-- exists / create or replace) so it can be re-run against the same project.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Roles. Supabase creates anon / authenticated / service_role for you; this
-- block is a no-op there and creates them on a bare Postgres.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end $$;

grant usage on schema public to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Reference data: volume tiers and the freight rate card.
-- Both are published in the UI already, so they are readable by everyone.
-- ---------------------------------------------------------------------------
create table if not exists public.tiers (
  name              text primary key,
  min_spend         numeric(12,2) not null,
  product_discount  numeric(5,4)  not null check (product_discount between 0 and 1),
  freight_discount  numeric(5,4)  not null default 0 check (freight_discount between 0 and 1),
  rig_credit        numeric(5,4)  not null default 0,
  pts               numeric(6,3)  not null default 0
);

insert into public.tiers (name, min_spend, product_discount, freight_discount, rig_credit, pts) values
  ('Standard',      0, 0.00, 0.00, 0.0000, 0.500),
  ('Bronze',   150000, 0.02, 0.00, 0.0000, 1.000),
  ('Silver',   300000, 0.04, 0.03, 0.0000, 1.250),
  ('Gold',     500000, 0.06, 0.05, 0.0000, 1.500)
on conflict (name) do update set
  min_spend = excluded.min_spend,
  product_discount = excluded.product_discount,
  freight_discount = excluded.freight_discount,
  rig_credit = excluded.rig_credit,
  pts = excluded.pts;

-- LTL rate card. per_cwt = dollars per hundredweight; accessorials are the
-- flat handling charges that actually dominate a small order (see the freight
-- math in the offer analysis: a $250 basket carries ~$39-42 of real cost).
create table if not exists public.freight_rates (
  mode        text primary key,
  per_cwt     numeric(8,2) not null,
  min_charge  numeric(8,2) not null,
  accessorial numeric(8,2) not null default 0
);

insert into public.freight_rates (mode, per_cwt, min_charge, accessorial) values
  ('LTL',     19.00, 0.00, 145.00),
  ('Courier', 42.00, 0.00,  18.00)
on conflict (mode) do update set
  per_cwt = excluded.per_cwt,
  min_charge = excluded.min_charge,
  accessorial = excluded.accessorial;

-- ---------------------------------------------------------------------------
-- Accounts. One row per auth user, created by trigger on signup.
-- tier / approved / spend / role are admin-controlled (see grants at the end).
-- ---------------------------------------------------------------------------
create table if not exists public.accounts (
  id             uuid primary key references auth.users(id) on delete cascade,
  email          text not null,
  company        text,
  contact_name   text,
  phone          text,
  ship_to        text,
  ship_to_2      text,
  tier           text not null default 'Standard' references public.tiers(name),
  approved       boolean not null default false,
  role           text not null default 'customer' check (role in ('customer','admin')),
  spend          numeric(12,2) not null default 0,
  created_at     timestamptz not null default now()
);

create index if not exists accounts_email_idx on public.accounts (lower(email));

-- Signup creates the account row from whatever metadata the form supplied.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.accounts (id, email, company, contact_name, phone, ship_to, ship_to_2)
  values (
    new.id,
    coalesce(new.email, ''),
    nullif(new.raw_user_meta_data->>'company', ''),
    nullif(new.raw_user_meta_data->>'contact_name', ''),
    nullif(new.raw_user_meta_data->>'phone', ''),
    nullif(new.raw_user_meta_data->>'ship_to', ''),
    nullif(new.raw_user_meta_data->>'ship_to_2', '')
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Admin check, used by RLS policies below. Security definer so the policy can
-- read accounts without recursing through accounts' own RLS.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select role = 'admin' from public.accounts where id = auth.uid()), false);
$$;

-- ---------------------------------------------------------------------------
-- Items. list_price lives here and is kept away from anon by column grants.
-- stock_on_hand stays null until the count sheet is filled in; null means
-- "unknown", which the UI must render as a calm statement, not a warning.
-- ---------------------------------------------------------------------------
create table if not exists public.items (
  sku               text primary key,
  part              text,
  name              text not null,
  category          text not null,
  grp               text,
  uom               text not null default 'ea' check (uom in ('ea','ft')),
  ship_weight_lb    numeric(10,3),
  weight_estimated  boolean not null default true,
  wll_vertical      numeric(12,2),
  wll_choker        numeric(12,2),
  wll_basket        numeric(12,2),
  cap_rating        text,
  list_price        numeric(10,2) not null check (list_price >= 0),
  stock_on_hand     integer,
  active            boolean not null default true
);

create index if not exists items_category_idx on public.items (category, grp);
create index if not exists items_part_idx on public.items (part);

-- ---------------------------------------------------------------------------
-- Orders and their lines. Lines snapshot name/part/price at time of sale so a
-- later price change never rewrites history.
-- ---------------------------------------------------------------------------
create sequence if not exists public.order_seq start 1000;

create table if not exists public.orders (
  id           text primary key,
  account_id   uuid not null references public.accounts(id) on delete restrict,
  placed_at    timestamptz not null default now(),
  status       text not null default 'pending_payment'
                 check (status in ('pending_payment','paid','picking','shipped','cancelled')),
  tier_at_order text not null references public.tiers(name),
  ship_to      text,
  freight_mode text not null default 'LTL',
  weight_lb    numeric(10,2) not null default 0,
  subtotal     numeric(12,2) not null default 0,
  freight      numeric(10,2) not null default 0,
  tax          numeric(12,2) not null default 0,
  total        numeric(12,2) not null default 0,
  stripe_payment_intent text,
  card_last4   text
);

create index if not exists orders_account_idx on public.orders (account_id, placed_at desc);
alter table public.orders add column if not exists tax numeric(12,2) not null default 0;

create table if not exists public.order_lines (
  id             bigserial primary key,
  order_id       text not null references public.orders(id) on delete cascade,
  sku            text not null,
  name_snapshot  text not null,
  part_snapshot  text,
  qty            integer not null check (qty > 0),
  uom            text not null,
  unit_price     numeric(10,2) not null check (unit_price >= 0),
  extended       numeric(12,2) not null check (extended >= 0)
);

create index if not exists order_lines_order_idx on public.order_lines (order_id);

-- ---------------------------------------------------------------------------
-- place_order: the only way an order can be created.
-- Takes the client's cart as sku/qty pairs ONLY and ignores anything else the
-- browser sends. Every price, the discount, and the freight are recomputed here.
-- The client cannot supply a price even if it tries.
-- ---------------------------------------------------------------------------
create or replace function public.place_order(
  p_lines        jsonb,
  p_ship_to      text default null,
  p_freight_mode text default 'LTL'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_acct    public.accounts;
  v_tier    public.tiers;
  v_rate    public.freight_rates;
  v_line    jsonb;
  v_item    public.items;
  v_qty     integer;
  v_price   numeric(10,2);
  v_sub     numeric(12,2) := 0;
  v_wt      numeric(10,2) := 0;
  v_freight numeric(10,2);
  v_tax     numeric(12,2) := 0;
  v_order   text;
begin
  if v_uid is null then
    raise exception 'Not signed in.' using errcode = '28000';
  end if;

  select * into v_acct from public.accounts where id = v_uid;
  if not found then
    raise exception 'No account on file.' using errcode = '28000';
  end if;
  if not v_acct.approved then
    raise exception 'This account is not approved for ordering yet.'
      using errcode = '42501';
  end if;

  select * into v_tier from public.tiers where name = v_acct.tier;

  select * into v_rate from public.freight_rates
   where mode = coalesce(p_freight_mode, 'LTL');
  if not found then
    raise exception 'Unknown freight mode %.', p_freight_mode;
  end if;

  if p_lines is null or jsonb_array_length(p_lines) = 0 then
    raise exception 'Cart is empty.';
  end if;

  v_order := 'PR-' || to_char(now(), 'YYMMDD') || '-' ||
             lpad(nextval('public.order_seq')::text, 5, '0');

  insert into public.orders (id, account_id, tier_at_order, ship_to, freight_mode)
  values (v_order, v_uid, v_tier.name, coalesce(p_ship_to, v_acct.ship_to), v_rate.mode);

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_qty := coalesce((v_line->>'qty')::integer, 0);
    if v_qty < 1 then
      raise exception 'Quantity must be at least 1 for %.', v_line->>'sku';
    end if;

    select * into v_item from public.items
     where sku = (v_line->>'sku') and active;
    if not found then
      raise exception 'Unknown or inactive item %.', v_line->>'sku';
    end if;

    -- the browser's price is never read; this is the only price that counts
    v_price := round(v_item.list_price * (1 - v_tier.product_discount), 2);

    insert into public.order_lines
      (order_id, sku, name_snapshot, part_snapshot, qty, uom, unit_price, extended)
    values
      (v_order, v_item.sku, v_item.name, v_item.part, v_qty, v_item.uom,
       v_price, round(v_price * v_qty, 2));

    v_sub := v_sub + round(v_price * v_qty, 2);
    v_wt  := v_wt + coalesce(v_item.ship_weight_lb, 0) * v_qty;
  end loop;

  v_freight := greatest(
    v_rate.min_charge,
    round((v_wt / 100.0) * v_rate.per_cwt, 2)
  ) + v_rate.accessorial;
  v_freight := round(v_freight * (1 - v_tier.freight_discount), 2);
  v_tax := round(v_sub * 0.06, 2);

  update public.orders set
    weight_lb = round(v_wt, 2),
    subtotal  = v_sub,
    freight   = v_freight,
    tax       = v_tax,
    total     = round(v_sub + v_freight + v_tax, 2)
  where id = v_order;

  return (select to_jsonb(o) from public.orders o where o.id = v_order);
end $$;

-- ---------------------------------------------------------------------------
-- Admin actions. All security definer + self-guarding, so a customer calling
-- them directly gets a permission error rather than a silent write.
-- ---------------------------------------------------------------------------
create or replace function public.approve_account(p_account uuid, p_tier text default 'Standard')
returns public.accounts
language plpgsql security definer set search_path = public
as $$
declare v_row public.accounts;
begin
  if not public.is_admin() then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.tiers where name = p_tier) then
    raise exception 'Unknown tier %.', p_tier;
  end if;
  update public.accounts
     set approved = true, tier = p_tier
   where id = p_account
  returning * into v_row;
  if not found then raise exception 'No such account.'; end if;
  return v_row;
end $$;

create or replace function public.set_account_tier(p_account uuid, p_tier text)
returns public.accounts
language plpgsql security definer set search_path = public
as $$
declare v_row public.accounts;
begin
  if not public.is_admin() then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.tiers where name = p_tier) then
    raise exception 'Unknown tier %.', p_tier;
  end if;
  update public.accounts set tier = p_tier where id = p_account
  returning * into v_row;
  if not found then raise exception 'No such account.'; end if;
  return v_row;
end $$;

-- Atomic approval of the pending-account queue, used by the admin screen.
create or replace function public.pending_accounts()
returns setof public.accounts
language plpgsql security definer set search_path = public
as $$
begin
  -- a non-admin gets an empty queue, never the customer list
  if not public.is_admin() then
    return;
  end if;
  return query
    select * from public.accounts
     where approved = false
     order by created_at;
end $$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.items         enable row level security;
alter table public.accounts      enable row level security;
alter table public.orders        enable row level security;
alter table public.order_lines   enable row level security;
alter table public.tiers         enable row level security;
alter table public.freight_rates enable row level security;

drop policy if exists items_read on public.items;
create policy items_read on public.items for select using (active);

drop policy if exists tiers_read on public.tiers;
create policy tiers_read on public.tiers for select using (true);

drop policy if exists rates_read on public.freight_rates;
create policy rates_read on public.freight_rates for select using (true);

drop policy if exists accounts_self on public.accounts;
create policy accounts_self on public.accounts for select
  using (id = auth.uid() or public.is_admin());

drop policy if exists orders_self on public.orders;
create policy orders_self on public.orders for select
  using (account_id = auth.uid() or public.is_admin());

drop policy if exists order_lines_self on public.order_lines;
create policy order_lines_self on public.order_lines for select
  using (exists (select 1 from public.orders o
                  where o.id = order_lines.order_id
                    and (o.account_id = auth.uid() or public.is_admin())));

-- ---------------------------------------------------------------------------
-- Grants. This block is the actual price wall: anon gets every catalog column
-- EXCEPT list_price. A `select *` by an anonymous visitor errors instead of
-- leaking, which is the behaviour we want — it fails loudly.
-- ---------------------------------------------------------------------------
revoke all on public.items         from anon, authenticated;
revoke all on public.accounts      from anon, authenticated;
revoke all on public.orders        from anon, authenticated;
revoke all on public.order_lines   from anon, authenticated;
revoke all on public.tiers         from anon, authenticated;
revoke all on public.freight_rates from anon, authenticated;

-- catalog: browse freely, no prices
grant select (sku, part, name, category, grp, uom, ship_weight_lb,
              weight_estimated, wll_vertical, wll_choker, wll_basket,
              cap_rating, stock_on_hand, active)
  on public.items to anon, authenticated;

-- Prices: NOT granted to authenticated. Anyone can create an account through the
-- request form, so "signed in" is not enough — prices go only to APPROVED accounts,
-- through my_prices() below. place_order() is security definer and still reads
-- list_price itself. (Dec 21; was: grant select (list_price) to authenticated.)
revoke select (list_price) on public.items from anon, authenticated;

grant select on public.tiers         to anon, authenticated;
grant select on public.freight_rates to anon, authenticated;

grant select on public.accounts    to authenticated;
grant select on public.orders      to authenticated;
grant select on public.order_lines to authenticated;

-- a customer may correct their own contact details, but nothing that changes
-- what they pay: tier, approved, spend and role are not in this grant list
grant update (contact_name, phone, ship_to, ship_to_2)
  on public.accounts to authenticated;

grant execute on function public.place_order(jsonb, text, text)      to authenticated;
grant execute on function public.is_admin()                          to authenticated, anon;
grant execute on function public.approve_account(uuid, text)         to authenticated;
grant execute on function public.set_account_tier(uuid, text)        to authenticated;
grant execute on function public.pending_accounts()                  to authenticated;

-- Postgres grants EXECUTE on every new function to PUBLIC by default, which
-- would make these callable by anon regardless of the grants above. Take that
-- back so the API surface is exactly the roles named here.
revoke all on function public.place_order(jsonb, text, text) from public;
revoke all on function public.approve_account(uuid, text)        from public;
revoke all on function public.set_account_tier(uuid, text)       from public;
revoke all on function public.pending_accounts()                 from public;
revoke all on function public.is_admin()                         from public;

-- ---------------------------------------------------------------------------
-- my_prices(): the only way the page gets list prices. Approved accounts get
-- every active item's list price (the tier discount is applied in the page and
-- re-applied by place_order on the server). Unapproved, unknown or anonymous
-- callers get zero rows, never an error that hints at what exists.
-- ---------------------------------------------------------------------------
create or replace function public.my_prices()
returns table (sku text, list_price numeric)
language sql stable security definer set search_path = public
as $$
  select i.sku, i.list_price
    from public.items i
   where i.active
     and exists (select 1 from public.accounts a where a.id = auth.uid() and a.approved);
$$;
revoke all on function public.my_prices() from public;
grant execute on function public.my_prices() to authenticated;

-- no insert/update/delete on orders for anyone but the definer functions
grant usage on sequence public.order_seq to service_role;
