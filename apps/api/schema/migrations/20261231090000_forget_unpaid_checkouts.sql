-- Clears who an ended, unpaid checkout was for when that person's details are
-- deleted, before its 30 days are over. A payment that somebody still has to
-- look at keeps them. The API may only read this table, so it calls this.
begin;

create or replace function public.finance_forget_unpaid_orders(p_site_key text, p_email text)
returns integer language sql security definer set search_path = '' as $$
  with cleared as (
    update public.finance_checkout_attempts set unpaid_order = null
    where site_key = p_site_key and status in ('failed', 'expired') and recovery_issue is null
      and lower(btrim(unpaid_order->>'customer_email')) = lower(btrim(p_email))
    returning 1
  ) select count(*)::integer from cleared;
$$;

revoke all on function public.finance_forget_unpaid_orders(text, text) from public, anon, authenticated;
grant execute on function public.finance_forget_unpaid_orders(text, text) to service_role;

commit;
