-- A product has one stock count. Sales, cancelled orders and restocks change
-- it at once, on the live copy too, and it never waits for a publish. In stock,
-- low stock and out of stock follow it. Pre-order and discontinued are chosen
-- by staff and still wait for a publish.
begin;
create or replace function public.cms_product_stock()
returns trigger language plpgsql set search_path = '' as $$
declare
  state text;
begin
  new.inventory := coalesce(new.inventory, 0);
  -- LOW_STOCK_UNITS in src/contracts/commerce/presentation.ts is the same number.
  state := case when new.inventory = 0 then 'out_of_stock' when new.inventory <= 5 then 'low_stock' else 'in_stock' end;
  if coalesce(new.availability, '') not in ('preorder', 'discontinued') then
    new.availability := state;
  end if;
  if new.published_data is not null then
    new.published_data := new.published_data || jsonb_build_object('inventory', new.inventory, 'availability',
      case when new.published_data->>'availability' in ('preorder', 'discontinued') then new.published_data->>'availability' else state end);
  end if;
  -- An edit gives its own time. A sale doesn't, so it can't make someone's open
  -- editor or reviewed publish out of date.
  if tg_op = 'UPDATE' and (new.updated_at is distinct from old.updated_at
    or to_jsonb(new) - array['inventory', 'availability', 'published_data'] is distinct from to_jsonb(old) - array['inventory', 'availability', 'published_data']
    or new.published_data - array['inventory', 'availability'] is distinct from old.published_data - array['inventory', 'availability'])
  then
    new.updated_at := now();
  end if;
  return new;
end $$;
revoke all on function public.cms_product_stock() from public;
do $$
declare
  caller text;
begin
  for caller in select rolname from pg_roles where rolname in ('anon', 'authenticated') loop
    execute format('revoke all on function public.cms_product_stock() from %I', caller);
  end loop;
  if exists (select from pg_roles where rolname = 'service_role') then
    grant execute on function public.cms_product_stock() to service_role;
  end if;
end $$;
drop trigger if exists cms_product_stock on public.products;
create trigger cms_product_stock before insert or update on public.products
  for each row execute function public.cms_product_stock();
drop trigger if exists trg_products_updated_at on public.products;
drop function if exists public.set_products_updated_at();

-- Until now the lower of the saved and the published count could be sold.
update public.products set inventory = case
    when published_data->>'availability' in ('in_stock', 'low_stock') and jsonb_typeof(published_data->'inventory') = 'number'
      then least(inventory, (published_data->>'inventory')::numeric)
    else inventory end
  where id is not null;
commit;
