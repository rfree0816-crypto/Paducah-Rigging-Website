-- ===========================================================================
-- Dec 21: admin order-status changes + customer quote requests
-- Run once in the Supabase SQL Editor (New query -> paste -> Run).
-- Safe to run again: every object is create-or-replace / if-not-exists.
-- ===========================================================================

-- 1) Admins move an order along the status chain -----------------------------
create or replace function public.set_order_status(p_order text, p_status text)
returns public.orders
language plpgsql security definer set search_path = public
as $$
declare
  v_order public.orders;
begin
  if not public.is_admin() then
    raise exception 'Only shop admins can change an order status.' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('pending_payment','paid','picking','shipped','cancelled') then
    raise exception 'Unknown order status: %', p_status;
  end if;
  update public.orders set status = p_status where id = p_order returning * into v_order;
  if not found then
    raise exception 'Order not found: %', p_order;
  end if;
  return v_order;
end $$;

revoke all on function public.set_order_status(text, text) from public;
grant execute on function public.set_order_status(text, text) to authenticated;

-- 2) Quote requests ------------------------------------------------------------
-- A quote is a request for a written price, not an order: no money, no tax, no
-- card. The shop gets it by email and answers with a quote.
create sequence if not exists public.quote_seq start 100;

create table if not exists public.quotes (
  id         text primary key,
  account_id uuid not null references public.accounts(id) on delete restrict,
  placed_at  timestamptz not null default now(),
  status     text not null default 'requested' check (status in ('requested','sent','closed')),
  ship_to    text
);
create index if not exists quotes_account_idx on public.quotes (account_id, placed_at desc);

create table if not exists public.quote_lines (
  id            bigserial primary key,
  quote_id      text not null references public.quotes(id) on delete cascade,
  sku           text not null,
  name_snapshot text not null,
  part_snapshot text,
  qty           integer not null check (qty > 0),
  uom           text not null
);
create index if not exists quote_lines_quote_idx on public.quote_lines (quote_id);

alter table public.quotes      enable row level security;
alter table public.quote_lines enable row level security;

revoke all on public.quotes      from anon, authenticated;
revoke all on public.quote_lines from anon, authenticated;

drop policy if exists quotes_self on public.quotes;
create policy quotes_self on public.quotes for select
  using (account_id = auth.uid() or public.is_admin());

drop policy if exists quote_lines_self on public.quote_lines;
create policy quote_lines_self on public.quote_lines for select
  using (exists (select 1 from public.quotes q
                  where q.id = quote_lines.quote_id
                    and (q.account_id = auth.uid() or public.is_admin())));

grant select on public.quotes      to authenticated;
grant select on public.quote_lines to authenticated;

create or replace function public.request_quote(p_lines jsonb, p_ship_to text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_acct public.accounts;
  v_id   text;
  v_line jsonb;
  v_item public.items;
  v_qty  integer;
begin
  if v_uid is null then
    raise exception 'Not signed in.' using errcode = '28000';
  end if;

  select * into v_acct from public.accounts where id = v_uid;
  if not found then
    raise exception 'No account on file.' using errcode = '28000';
  end if;
  if not v_acct.approved then
    raise exception 'This account is not approved for ordering yet.' using errcode = '42501';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
     or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 200 then
    raise exception 'A quote request needs between 1 and 200 lines.';
  end if;

  v_id := 'Q-' || to_char(now(), 'YYMMDD') || '-' ||
          lpad(nextval('public.quote_seq')::text, 4, '0');

  insert into public.quotes (id, account_id, ship_to)
  values (v_id, v_uid, coalesce(nullif(btrim(coalesce(p_ship_to, '')), ''), v_acct.ship_to));

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_qty := coalesce((v_line->>'qty')::integer, 0);
    if v_qty < 1 then
      raise exception 'Quantity must be at least 1 for %.', v_line->>'sku';
    end if;
    select * into v_item from public.items where sku = (v_line->>'sku') and active;
    if not found then
      raise exception 'Unknown or inactive item %.', v_line->>'sku';
    end if;
    insert into public.quote_lines (quote_id, sku, name_snapshot, part_snapshot, qty, uom)
    values (v_id, v_item.sku, v_item.name, v_item.part, v_qty, v_item.uom);
  end loop;

  return jsonb_build_object('id', v_id, 'placed_at', now());
end $$;

revoke all on function public.request_quote(jsonb, text) from public;
grant execute on function public.request_quote(jsonb, text) to authenticated;
grant usage on sequence public.quote_seq to service_role;
