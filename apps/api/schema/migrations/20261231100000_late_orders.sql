-- A payment that arrives after its checkout was closed becomes a normal order
-- when the items are still in stock. Otherwise it is left to a person, who can
-- still turn it into that order once there is stock.
begin;

-- Unchanged except that a checkout closed without the provider's final answer
-- keeps everything its order needs. It goes when the name and email go.
create or replace function public.finance_keep_unpaid_order()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.unpaid_order := jsonb_build_object(
    'customer_name', old.checkout_payload->'order'->'customer_name',
    'customer_email', old.checkout_payload->'order'->'customer_email',
    'items', old.checkout_payload->'order'->'items');
  if old.payable_until is not null then
    new.unpaid_order := new.unpaid_order || jsonb_build_object('checkout', jsonb_build_object(
      'payload', old.checkout_payload, 'products', old.products, 'discount_id', old.discount_id));
  end if;
  return new;
end;
$$;

-- Holds a closed checkout's stock and discount again, all of it or nothing, so
-- that the payment the API has just verified settles like any other. The API
-- settles it next. If that fails, the attempt is open and still says that it was
-- paid late, so the scheduled check settles it or lists it again. Money that a
-- person already looks at only becomes an order when `p_actor` decides so.
create or replace function public.finance_reopen_checkout(p_site_key text, p_id uuid, p_reference text, p_actor text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  attempt public.finance_checkout_attempts%rowtype;
  checkout jsonb;
  line jsonb;
begin
  select * into attempt from public.finance_checkout_attempts where id = p_id and site_key = p_site_key for update;
  if not found then
    raise sqlstate 'PT404' using message = 'Finance attempt not found.';
  end if;
  checkout := attempt.unpaid_order->'checkout';
  if attempt.status not in ('failed', 'expired') or checkout is null
    or (attempt.late_payment_at is not null and (p_actor is null or attempt.recovery_issue is distinct from 'late_payment'))
    or exists (select from public.finance_checkout_attempts
      where provider = attempt.provider and provider_reference = p_reference and id <> p_id)
  then
    return to_jsonb(attempt);
  end if;

  begin
    for line in
      select item from jsonb_array_elements(checkout->'products') as item
        where not (item->>'preorder')::boolean order by item->>'id'
    loop
      -- The product's stock trigger brings its live copy and availability along.
      update public.products set inventory = inventory - (line->>'quantity')::numeric
        where id = (line->>'id')::uuid and inventory >= (line->>'quantity')::numeric;
      if not found then
        raise no_data_found;
      end if;
    end loop;
  exception when no_data_found then
    return to_jsonb(attempt);
  end;
  -- The customer paid the reduced price, so the code counts even if it has ended or run out.
  update public.discount_codes set times_used = coalesce(times_used, 0) + 1
    where id = (checkout->>'discount_id')::uuid;

  update public.finance_checkout_attempts set
    status = 'pending', provider_reference = coalesce(provider_reference, p_reference),
    checkout_payload = checkout->'payload', products = checkout->'products', discount_id = (checkout->>'discount_id')::uuid,
    unpaid_order = null, payable_until = null, recovery_after = null, updated_at = now(),
    late_payment_at = null, recovery_issue = 'late_payment', late_payment_handled_by = p_actor
  where id = p_id returning * into attempt;
  return to_jsonb(attempt);
end;
$$;

-- Unchanged except that a failed check doesn't forget that the money is there.
create or replace function public.finance_defer_recovery(
  p_site_key text, p_id uuid, p_lease uuid, p_issue text, p_hold interval
) returns void language sql security definer set search_path = '' as $$
  update public.finance_checkout_attempts
  set recovery_lease = null,
      recovery_issue = case when recovery_issue = 'late_payment' then recovery_issue
        when p_issue in ('credentials', 'mismatch', 'unavailable') then p_issue end,
      recovery_after = least(
        now() + case
          when p_issue is null then interval '5 minutes'
          when p_issue in ('credentials', 'mismatch') then interval '1 hour'
          else least(interval '1 hour', interval '5 minutes' * (2 ^ least(4, recovery_count - 1))) end,
        case when created_at + p_hold > now() then created_at + p_hold else now() + interval '5 minutes' end)
  where site_key = p_site_key and id = p_id and recovery_lease = p_lease
    and status in ('reserved', 'pending');
$$;

revoke all on function public.finance_reopen_checkout(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.finance_reopen_checkout(text, uuid, text, text) to service_role;

commit;
