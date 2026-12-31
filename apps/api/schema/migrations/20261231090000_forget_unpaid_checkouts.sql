-- Clears what orders and checkouts hold beyond a sales record when a person's
-- details are deleted: who an ended, unpaid checkout was for, before its 30 days
-- are over, and the ads and pages that brought them. A payment that somebody
-- still has to look at keeps what its order needs. The API may only read payments,
-- so it calls this.
begin;

create or replace function public.finance_forget_person(p_site_key text, p_email text)
returns void language sql security definer set search_path = '' as $$
  -- Payments before orders, as settling one does. One that settles meanwhile leaves no source for its order.
  update public.finance_checkout_attempts set checkout_payload = checkout_payload #- '{order,visit_source}',
      unpaid_order = unpaid_order #- '{checkout,payload,order,visit_source}'
    where site_key = p_site_key and lower(btrim(coalesce(unpaid_order->>'customer_email', checkout_payload#>>'{order,customer_email}'))) = lower(btrim(p_email));
  update public.finance_checkout_attempts set unpaid_order = null
    where site_key = p_site_key and status in ('failed', 'expired') and recovery_issue is null
      and lower(btrim(unpaid_order->>'customer_email')) = lower(btrim(p_email));
  update public.orders set visit_source = null
    where visit_source is not null and lower(btrim(customer_email)) = lower(btrim(p_email));
$$;

-- What brought the buyer is no part of the sale, so a paid order can lose it. Any other change still meets the guard.
drop trigger if exists finance_guard_paid_order on public.orders;
create trigger finance_guard_paid_order before insert or delete on public.orders
  for each row execute function public.finance_guard_paid_order();
drop trigger if exists finance_guard_paid_order_update on public.orders;
create trigger finance_guard_paid_order_update before update on public.orders
  for each row when (new.visit_source is not null or (to_jsonb(new) - 'visit_source') is distinct from (to_jsonb(old) - 'visit_source'))
  execute function public.finance_guard_paid_order();

revoke all on function public.finance_forget_person(text, text) from public, anon, authenticated;
grant execute on function public.finance_forget_person(text, text) to service_role;

commit;
