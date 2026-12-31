-- A review names its product by web address. When a product goes live under
-- another address, its reviews move with it, in the same transaction. Before
-- the first publish, and after a product is taken down, the saved address
-- counts. All moves in one statement apply at once, so two products can swap.
begin;
create or replace function public.cms_move_product_reviews()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  -- Every sale updates products. Only a changed address goes further.
  if not exists (
    select from before_change old_row join after_change new_row using (id)
      where coalesce(old_row.published_data->>'slug', old_row.slug) is distinct from coalesce(new_row.published_data->>'slug', new_row.slug)
  ) then
    return null;
  end if;
  update public.product_reviews review set product = moved.address
    from (
      select coalesce(old_row.published_data->>'slug', old_row.slug) as previous,
          coalesce(new_row.published_data->>'slug', new_row.slug) as address
        from before_change old_row join after_change new_row using (id)
        -- An item that was never live leaves the reviews of a product that goes by the same address.
        where (old_row.published_data is not null or not exists (
          select from public.products other where other.id <> old_row.id
            and coalesce(other.published_data->>'slug', other.slug) = coalesce(old_row.published_data->>'slug', old_row.slug)))
          -- Taken down with another product's address waiting to go live: its reviews stay apart from that product's.
          and not exists (
            select from public.products other where other.id <> new_row.id
              and coalesce(other.published_data->>'slug', other.slug) = coalesce(new_row.published_data->>'slug', new_row.slug))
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
