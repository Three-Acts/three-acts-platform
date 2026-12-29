-- Bookings on forms. The answers and the booking itself stay in the form
-- submission. This table only holds the time that is taken, so that two people
-- can't get the last slot. Safe to run again.
begin;
create table if not exists source_private.form_bookings (
  workspace text not null, site text not null, id text not null,
  form text not null,
  -- An item or a session. Empty where the form takes several bookings at once.
  resource text not null,
  -- The business's own wall-clock time, "2026-12-30T18:00". It sorts as text.
  starts text collate "C" not null check (starts ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d$'),
  until text collate "C" not null check (until ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d$' and until > starts),
  amount int not null check (amount > 0),
  primary key (workspace,site,id),
  foreign key (workspace,site,id) references source_private.form_submissions(workspace,site,id) on delete cascade
);
create index if not exists form_bookings_taken on source_private.form_bookings(workspace,site,form,until);
alter table source_private.form_bookings enable row level security;
revoke all on source_private.form_bookings from public,anon,authenticated,service_role;

-- However a submission changes (booked, moved, cancelled or restored from a
-- backup), the time it takes follows. Deleting it frees the time as well.
create or replace function source_private.track_booking() returns trigger language plpgsql set search_path='' as $$
declare booking jsonb;
begin
  delete from source_private.form_bookings where workspace=new.workspace and site=new.site and id=new.id;
  if nullif(new.payload#>>'{values,booking}','') is null then return new; end if;
  booking := (new.payload#>>'{values,booking}')::jsonb;
  if booking->>'status' is distinct from 'cancelled' then
    insert into source_private.form_bookings(workspace,site,id,form,resource,starts,until,amount)
      values(new.workspace,new.site,new.id,new.form,booking->>'resource',booking->>'start',
        coalesce(booking->>'until',booking->>'end'),(booking->>'amount')::int);
  end if;
  return new;
end $$;
revoke all on function source_private.track_booking() from public,anon,authenticated,service_role;
create or replace trigger track_booking after insert or update of payload on source_private.form_submissions
  for each row execute function source_private.track_booking();

-- The first candidate with room for the whole booking, or null. The caller
-- holds the site's form lock until the booking is stored.
create or replace function source_private.place_booking(ws text, website text, booked_form text, skip text, booking jsonb, candidates jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  candidate jsonb; taken int;
  first_moment text collate "C" := booking->>'start';
  last_moment text collate "C" := coalesce(booking->>'until',booking->>'end');
begin
  for candidate in select value from jsonb_array_elements(candidates) with ordinality order by ordinality loop
    with during as (
      select starts, until, amount from source_private.form_bookings
      where workspace=ws and site=website and form=booked_form and resource=candidate->>'resource'
        and id is distinct from skip and starts<last_moment and until>first_moment
    ), moments as (
      select first_moment as moment union select starts from during where starts>first_moment
    )
    select coalesce(max(total),0) into taken from (
      select sum(d.amount) as total from moments m join during d on d.starts<=m.moment and d.until>m.moment group by m.moment
    ) totals;
    if taken+(booking->>'amount')::int<=(candidate->>'limit')::int then
      return booking || jsonb_build_object('resource',candidate->>'resource') ||
        case when candidate ? 'item' then jsonb_build_object('item',candidate->'item') else '{}' end;
    end if;
  end loop;
  return null;
end $$;
revoke all on function source_private.place_booking(text,text,text,text,jsonb,jsonb) from public,anon,authenticated,service_role;

-- `busy` and `book` are for visitors: no actor, and never any stored answer.
-- `add`, `move` and `cancel` need an administrator of the site.
create or replace function public.source_bookings(ws text, website text, actor_id text, session_nonce text,
  operation text, input jsonb, routes jsonb default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result jsonb; stored source_private.form_submissions; item jsonb; placed jsonb; word text;
begin
  perform public.source_cms(ws,website,actor_id,session_nonce,'revision','{}');
  if operation='busy' then
    select coalesce(jsonb_agg(jsonb_build_object('resource',resource,'start',starts,'until',until,'amount',amount) order by starts,id),'[]')
      into result from source_private.form_bookings
      where workspace=ws and site=website and form=input->>'form' and until>input->>'from';
    return result;
  end if;
  if operation in ('add','move','cancel') and not exists (
    select from source_private.people p
    left join source_private.members m on m.workspace=ws and m.person=p.id
    where p.id=actor_id and (p.agency_role in ('owner','admin') or m.role='admin')
  ) then raise sqlstate 'PT403' using message='Administrator required'; end if;
  if operation not in ('book','add','move','cancel') then raise sqlstate 'PT403' using message='Operation denied'; end if;

  perform source_private.lock_forms(ws,website);
  if operation in ('book','add') then
    item := input->'record';
    if jsonb_typeof(item) is distinct from 'object' or item->>'id' is distinct from input->>'id' then
      raise sqlstate 'PT403' using message='Operation denied';
    end if;
    word := public.source_form_submit(ws,website,jsonb_build_object('id',input->>'id','receipt',input->>'receipt'));
    if word<>'missing' then return jsonb_build_object('result',word); end if;
    placed := source_private.place_booking(ws,website,item#>>'{values,form}',null,(item#>>'{values,booking}')::jsonb,input->'candidates');
    if placed is null then return '{"result":"full"}'; end if;
    item := jsonb_set(item,'{values,booking}',to_jsonb(placed::text));
    input := jsonb_build_object('id',input->>'id','receipt',input->>'receipt','record',item,'defined',input->'defined');
    word := case when routes is null then public.source_form_submit(ws,website,input)
      else public.source_form_submit_notify(ws,website,input,routes) end;
    return jsonb_build_object('result',word,'record',item);
  end if;

  select * into stored from source_private.form_submissions where workspace=ws and site=website and id=input->>'id' for update;
  if not found then return '{"result":"missing"}'; end if;
  placed := nullif(stored.payload#>>'{values,booking}','')::jsonb;
  if placed is null or placed->>'status'='cancelled' then return '{"result":"missing"}'; end if;
  if operation='cancel' then
    placed := placed || '{"status":"cancelled"}';
  else
    -- The rules were checked against this version of the form and this booking.
    if stored.payload->>'modifiedAt' is distinct from input->>'expected' then raise sqlstate 'PT409' using message='Booking changed'; end if;
    placed := source_private.place_booking(ws,website,stored.form,stored.id,input->'booking',input->'candidates');
    if placed is null then return '{"result":"full"}'; end if;
  end if;
  update source_private.form_submissions set payload=payload || jsonb_build_object(
      'values',payload->'values' || jsonb_build_object('booking',placed::text),
      'modifiedAt',to_char(greatest(clock_timestamp(),(payload->>'modifiedAt')::timestamptz + interval '1 millisecond')
        at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    where workspace=ws and site=website and id=stored.id returning payload into item;
  return jsonb_build_object('result','saved','record',item);
end $$;
revoke all on function public.source_bookings(text,text,text,text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.source_bookings(text,text,text,text,text,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
