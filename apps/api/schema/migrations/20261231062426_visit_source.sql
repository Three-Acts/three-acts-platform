-- What brought the buyer to the website, beside the order. The website sends
-- it and the API checks it. Orders without one keep an empty column.
begin;

alter table public.orders add column if not exists visit_source text;

-- A hosted payment settles from the plan kept at checkout, which settlement
-- clears afterwards. Take the source from it as the order is made, whichever
-- function makes it.
create or replace function public.finance_record_visit_source()
returns trigger language plpgsql set search_path = '' as $$
begin
  select checkout_payload#>>'{order,visit_source}' into new.visit_source
    from public.finance_checkout_attempts where id = new.payment_attempt_id;
  return new;
end;
$$;

revoke all on function public.finance_record_visit_source() from public, anon, authenticated;
drop trigger if exists finance_record_visit_source on public.orders;
create trigger finance_record_visit_source before insert on public.orders
  for each row when (new.payment_attempt_id is not null and new.visit_source is null)
  execute function public.finance_record_visit_source();

-- Unchanged except that the order keeps the source.
create or replace function public.commit_simulated_checkout(
  p_site_key text, p_key_hash text, p_request_hash text, p_order jsonb, p_receipt jsonb,
  p_products jsonb, p_discount jsonb, p_marketing_opt_in boolean, p_low_stock integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  prior public.simulated_checkouts%rowtype;
  purchase public.orders%rowtype;
  held boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('simulated:' || p_site_key || ':' || p_key_hash, 0));
  select * into prior from public.simulated_checkouts where site_key = p_site_key and key_hash = p_key_hash;
  if found then
    if prior.request_hash is distinct from p_request_hash then
      raise sqlstate 'PT422' using message = 'The checkout key belongs to a different request.';
    end if;
    return prior.receipt;
  end if;
  purchase := jsonb_populate_record(null::public.orders, p_order);
  held := purchase.payment_method = 'eft';
  if purchase.id is null or purchase.order_number is null or purchase.shop_ownership_required is distinct from true
    or purchase.order_number is distinct from p_receipt->>'orderNumber'
    or purchase.status is distinct from (case when held then 'pending' else 'paid' end)
    or purchase.payment_status is distinct from (case when held then 'awaiting' else 'paid' end)
    or jsonb_typeof(p_products) is distinct from 'array' or jsonb_array_length(p_products) not between 1 and 50
    or (select count(distinct item->>'id') from jsonb_array_elements(p_products) as item) <> jsonb_array_length(p_products)
  then
    raise sqlstate 'PT409' using message = 'Invalid simulated order.';
  end if;
  perform public.simulated_stock(p_products, p_low_stock, false);
  if p_discount is not null then
    update public.discount_codes set times_used = coalesce(times_used, 0) + 1
      where id = (p_discount->>'id')::uuid and active
        and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at >= now())
        and (coalesce(usage_limit, 0) = 0 or coalesce(times_used, 0) < usage_limit)
        and code = p_discount->>'code' and discount_type = p_discount->>'kind'
        and coalesce(amount, 0) = (p_discount->>'amount')::numeric
        and coalesce(minimum_subtotal, 0) = (p_discount->>'minimumSubtotal')::numeric;
    if not found then raise sqlstate 'PT409' using message = 'This discount is no longer available.'; end if;
  end if;
  if purchase.shop_customer_id is not null then
    update public.customers set
      total_orders = coalesce(total_orders, 0) + 1,
      lifetime_value = coalesce(lifetime_value, 0) + case when held then 0 else purchase.total end,
      first_order_at = coalesce(first_order_at, purchase.placed_at),
      last_order_at = greatest(last_order_at, purchase.placed_at),
      marketing_opt_in = coalesce(p_marketing_opt_in, marketing_opt_in),
      phone = coalesce(nullif(btrim(phone), ''), purchase.customer_phone),
      address = coalesce(nullif(btrim(address), ''), purchase.billing_address, purchase.shipping_address),
      city = coalesce(nullif(btrim(city), ''), purchase.billing_city, purchase.shipping_city),
      postal_code = coalesce(nullif(btrim(postal_code), ''), purchase.billing_postal_code, purchase.shipping_postal_code),
      country = coalesce(nullif(btrim(country), ''), purchase.billing_country, purchase.shipping_country)
    where id = purchase.shop_customer_id and lower(btrim(email)) = purchase.customer_email;
    if not found then raise sqlstate 'PT409' using message = 'The shopper account changed.'; end if;
  end if;
  insert into public.orders (
    id, order_number, customer_email, customer_name, shop_customer_id, shop_ownership_required,
    status, payment_status, payment_method, item_count, items, subtotal, discount_total,
    discount_code, tax_total, shipping_total, total, currency, placed_at, shipping_name,
    shipping_address, shipping_city, shipping_postal_code, shipping_country, customer_phone,
    billing_name, billing_address, billing_city, billing_postal_code, billing_country, tracking_number, notes, visit_source
  ) values (
    purchase.id, purchase.order_number, purchase.customer_email, purchase.customer_name, purchase.shop_customer_id, true,
    purchase.status, purchase.payment_status, purchase.payment_method, purchase.item_count, purchase.items,
    purchase.subtotal, purchase.discount_total, purchase.discount_code, purchase.tax_total, purchase.shipping_total,
    purchase.total, purchase.currency, purchase.placed_at, purchase.shipping_name, purchase.shipping_address,
    purchase.shipping_city, purchase.shipping_postal_code, purchase.shipping_country, purchase.customer_phone,
    purchase.billing_name, purchase.billing_address, purchase.billing_city, purchase.billing_postal_code,
    purchase.billing_country, '', purchase.notes, purchase.visit_source
  );
  insert into public.simulated_checkouts values (
    p_site_key, p_key_hash, p_request_hash, purchase.id, p_receipt,
    case when held then 'held' else 'settled' end,
    case when held then p_products else '[]'::jsonb end,
    case when held then (p_discount->>'id')::uuid end, p_low_stock
  );
  return p_receipt;
end;
$$;
revoke all on function public.commit_simulated_checkout(text,text,text,jsonb,jsonb,jsonb,jsonb,boolean,integer) from public, anon, authenticated;
grant execute on function public.commit_simulated_checkout(text,text,text,jsonb,jsonb,jsonb,jsonb,boolean,integer) to service_role;

commit;
