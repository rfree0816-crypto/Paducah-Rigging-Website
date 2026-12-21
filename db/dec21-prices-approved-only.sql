-- ===========================================================================
-- Dec 21: prices only for APPROVED accounts.
-- Run once in the Supabase SQL Editor (New query -> paste -> Run). Safe to re-run.
--
-- Before: any signed-in account could read items.list_price — and anyone can
-- create an account through the site's request form, so a stranger could sign up
-- and read the whole price list before the shop approved them.
-- After: list_price is unreadable to anon AND to signed-in accounts; the page asks
-- my_prices(), which returns prices only when the caller's account is approved.
-- place_order() is security definer, so ordering is unaffected.
-- The page already calls my_prices() first and falls back to the old read only if
-- this file has not been run yet.
-- ===========================================================================
begin;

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

revoke select (list_price) on public.items from anon, authenticated;

commit;

-- check (should be 0 for an anonymous run in the SQL editor, which has no user):
select count(*) as prices_visible_without_an_approved_account from public.my_prices();
