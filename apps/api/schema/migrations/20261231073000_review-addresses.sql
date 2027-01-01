-- A review names its product by web address. When a live product is published
-- under another address, its reviews move with it, in the same transaction. All
-- moves in one publish apply at once, so two products can swap. The API keeps
-- the address of a product that has reviews while it is off the website.
begin;
create or replace function public.cms_move_product_reviews()
returns trigger language plpgsql security invoker set search_path = ''
-- The changed rows have no statistics, so Postgres would compare every one with every other.
set enable_nestloop = off as $$
begin
  -- Every sale updates products. Only a changed address goes further.
  if not exists (
    select from before_change old_row join after_change new_row using (id)
      where old_row.published_data->>'slug' <> new_row.published_data->>'slug'
  ) then
    return null;
  end if;
  update public.product_reviews review set product = moved.address
    from (
      select old_row.published_data->>'slug' as previous, new_row.published_data->>'slug' as address
        from before_change old_row join after_change new_row using (id)
    ) moved
    where review.product = moved.previous and moved.previous <> '' and moved.address <> '' and moved.address <> moved.previous;
  return null;
end $$;
revoke all on function public.cms_move_product_reviews() from public;
do $$
declare
  caller text;
begin
  for caller in select rolname from pg_roles where rolname in ('anon', 'authenticated') loop
    execute format('revoke all on function public.cms_move_product_reviews() from %I', caller);
  end loop;
  if exists (select from pg_roles where rolname = 'service_role') then
    grant execute on function public.cms_move_product_reviews() to service_role;
  end if;
end $$;
drop trigger if exists cms_move_product_reviews on public.products;
create trigger cms_move_product_reviews after update on public.products
  referencing old table as before_change new table as after_change
  for each statement execute function public.cms_move_product_reviews();
notify pgrst, 'reload schema';
commit;
