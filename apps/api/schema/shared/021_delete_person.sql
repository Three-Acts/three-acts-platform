-- Deletes what one website holds under an email address, all of it or nothing:
-- the submissions with their bookings and private PDF, the reviews, the profile
-- with its sign-in and saved cart, and what notifications still had to send.
-- Orders and payments stay. They only lose the link to the profile, and the ads
-- and pages that brought the person.
-- Safe to run again.
begin;
create or replace function public.source_delete_person(ws text, website text, actor_id text, session_nonce text, input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  address text := lower(btrim(coalesce(input->>'email','')));
  reviewed jsonb := coalesce(input->'submissions','{}');
  people text[] := array(select jsonb_object_keys(coalesce(input->'customers','{}')));
  gone jsonb; shop text; same boolean; part record;
begin
  -- The API verifies the session and the role. Both are checked again here.
  if actor_id is null then raise sqlstate 'PT403' using message='Administrator required'; end if;
  perform public.source_cms(ws,website,actor_id,session_nonce,'revision','{}');
  if not exists (
    select from source_private.people p
    left join source_private.members m on m.workspace=ws and m.person=p.id
    where p.id=actor_id and (p.agency_role in ('owner','admin') or m.role='admin')
  ) then raise sqlstate 'PT403' using message='Administrator required'; end if;
  if address='' then raise sqlstate 'PT400' using message='An address is required'; end if;

  -- No submission arrives between this check and the delete.
  perform source_private.lock_forms(ws,website);
  with deleted as (
    delete from source_private.form_submissions
      where workspace=ws and site=website and id in (select jsonb_object_keys(reviewed))
        and lower(btrim(payload#>>'{values,email}'))=address
      returning id, payload->>'modifiedAt' as modified
  ) select coalesce(jsonb_object_agg(id,modified),'{}') into gone from deleted;
  -- Exactly what somebody was shown, or nothing.
  if gone is distinct from reviewed or exists (
    select from source_private.form_submissions
      where workspace=ws and site=website and lower(btrim(payload#>>'{values,email}'))=address
  ) then raise sqlstate 'PT409' using message='Details changed'; end if;

  -- A website without a shop sends no `customers`.
  if input ? 'customers' then
    shop := source_private.shop_schema(ws,website,actor_id,session_nonce);
    -- Triggers without their own search path see this shop and nothing else.
    perform set_config('search_path',shop,true);
    -- Payments first, as settling one does. One that settles meanwhile leaves no source for its order.
    execute format('update %I.finance_checkout_attempts set checkout_payload=checkout_payload #- ''{order,visit_source}'',
        unpaid_order=unpaid_order #- ''{checkout,payload,order,visit_source}''
      where lower(btrim(coalesce(unpaid_order->>''customer_email'',checkout_payload#>>''{order,customer_email}'')))=$1',shop) using address;
    for part in select * from (values ('customers','email','customers'),('product_reviews','customer_email','reviews')) as parts(source,held,shown) loop
      execute format('with found as (select id::text as id, updated_at from %I.%I where lower(btrim(%I))=$1 for update)
        select not exists (select from found full join jsonb_each_text($2) as seen(id,modified) using (id)
          where updated_at is null or modified is null or updated_at<>modified::timestamptz)',shop,part.source,part.held)
        into same using address, coalesce(input->part.shown,'{}');
      if not same then raise sqlstate 'PT409' using message='Details changed'; end if;
    end loop;
    execute format('select not exists (select from (select id::text as id from %I.shop_identities where lower(btrim(email))=$1 for update) as found
      full join jsonb_array_elements_text($2) as seen(id) using (id) where found.id is null or seen.id is null)',shop)
      into same using address, coalesce(input->'accounts','[]');
    if not same then raise sqlstate 'PT409' using message='Details changed'; end if;

    execute format('delete from %I.product_reviews where lower(btrim(customer_email))=$1',shop) using address;
    -- The saved cart goes with the sign-in, and both go with the profile.
    execute format('delete from %I.shop_identities where lower(btrim(email))=$1',shop) using address;
    execute format('delete from %I.customers where lower(btrim(email))=$1',shop) using address;
    -- Who an unpaid checkout was for. One with a payment that somebody has to look at keeps it.
    execute format('update %I.finance_checkout_attempts set unpaid_order=null
      where lower(btrim(unpaid_order->>''customer_email''))=$1 and status in (''failed'',''expired'') and recovery_issue is null',shop) using address;
    execute format('update %I.orders set visit_source=null where visit_source is not null and lower(btrim(customer_email))=$1',shop) using address;
  end if;

  -- A copy waiting to be sent, or kept after it failed. A paid order's belongs to the order.
  update source_private.automation_events set payload=null, lease=null,
      state=case when state='pending' then 'failed' else state end
    where workspace=ws and site=website and payload is not null and event<>'order.paid'
      and (source_id in (select jsonb_object_keys(reviewed)) or source_id=any(people) or lower(btrim(payload->>'email'))=address);
  return '{"deleted":true}';
end $$;
revoke all on function public.source_delete_person(text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.source_delete_person(text,text,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
