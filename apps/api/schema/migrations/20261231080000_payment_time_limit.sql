-- A checkout that nobody paid ends by itself. The API decides when, and gives
-- the time its stock is held as `p_hold`, so the limit is written in one place.
-- Ending it is the same close as by hand. No payment rule changes.
begin;

-- Unchanged except that an attempt without a reference is due once its time is
-- over, that a closed attempt waits ten minutes for its next turn, now that
-- closing is routine, and that one run takes up to ten.
drop function if exists public.finance_claim_recovery(text);
create or replace function public.finance_claim_recovery(p_site_key text, p_hold interval)
returns table(attempt_id uuid, provider_name text, lease_id uuid)
language sql security definer set search_path = '' as $$
  update public.finance_checkout_attempts set unpaid_order = null
  where id in (
    select id from public.finance_checkout_attempts
    where site_key = p_site_key and unpaid_order is not null and recovery_issue is null
      and updated_at < now() - interval '30 days'
    order by updated_at limit 100 for update skip locked
  );
  with due as (
    select id from public.finance_checkout_attempts
    where site_key = p_site_key and (recovery_after is null or recovery_after <= now())
      and (payable_until > now() or (status in ('reserved', 'pending')
        and created_at <= now() - case when provider_reference is null
          then p_hold else interval '5 minutes' end))
    order by coalesce(recovery_after, created_at), id
    limit 10 for update skip locked
  )
  update public.finance_checkout_attempts a
  set recovery_lease = gen_random_uuid(),
      recovery_count = a.recovery_count + 1,
      recovery_after = now() + case when a.payable_until is null then interval '2 minutes' else interval '10 minutes' end
  from due
  where a.id = due.id and a.site_key = p_site_key
  returning a.id, a.provider, a.recovery_lease;
$$;

-- Unchanged except that no delay goes past the moment the attempt's time is over,
-- and that ending it is tried again after five minutes.
drop function if exists public.finance_defer_recovery(text, uuid, uuid, text);
create or replace function public.finance_defer_recovery(
  p_site_key text, p_id uuid, p_lease uuid, p_issue text, p_hold interval
) returns void language sql security definer set search_path = '' as $$
  update public.finance_checkout_attempts
  set recovery_lease = null,
      recovery_issue = case when p_issue in ('credentials', 'mismatch', 'unavailable') then p_issue end,
      recovery_after = least(
        now() + case
          when p_issue is null then interval '5 minutes'
          when p_issue in ('credentials', 'mismatch') then interval '1 hour'
          else least(interval '1 hour', interval '5 minutes' * (2 ^ least(4, recovery_count - 1))) end,
        case when created_at + p_hold > now() then created_at + p_hold else now() + interval '5 minutes' end)
  where site_key = p_site_key and id = p_id and recovery_lease = p_lease
    and status in ('reserved', 'pending');
$$;

revoke all on function public.finance_claim_recovery(text, interval) from public, anon, authenticated;
grant execute on function public.finance_claim_recovery(text, interval) to service_role;
revoke all on function public.finance_defer_recovery(text, uuid, uuid, text, interval) from public, anon, authenticated;
grant execute on function public.finance_defer_recovery(text, uuid, uuid, text, interval) to service_role;

commit;
