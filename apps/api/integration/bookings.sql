-- Taking, moving, cancelling and freeing time, as the API's own role.
do $$
declare function_name constant text := 'public.source_bookings(text,text,text,text,text,jsonb,jsonb)';
begin
  if has_table_privilege('service_role','source_private.form_bookings','select') or has_function_privilege('anon',function_name,'execute')
     or has_function_privilege('authenticated',function_name,'execute') then raise exception 'Wrong grants'; end if;
end $$;
create function pg_temp.booking(id text, start text, finish text, amount int, extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id',id,'receipt',id,'candidates','[{"resource":"small","limit":2},{"resource":"large","limit":1,"item":{"id":"large","label":"Large"}}]'::jsonb,
    'record',jsonb_build_object('id',id,'publishStatus','not_published','createdAt','2026-12-01T10:00:00.000Z','modifiedAt','2026-12-01T10:00:00.000Z','liveValues',null,
      'values',jsonb_build_object('form','custom-table','submissionId',id,'unread','yes','submittedBy','Private name','email','',
        'booking',jsonb_build_object('type','reservations','start',start,'end',finish,'amount',amount)::text))) || extra;
$$;
create function pg_temp.refused(command text, code text) returns void language plpgsql as $$
begin
  begin
    execute command;
  exception when others then
    if sqlstate<>code then raise exception 'Expected % from %, got % %', code, command, sqlstate, sqlerrm; end if;
    return;
  end;
  raise exception 'Expected % from %', code, command;
end $$;
grant execute on function pg_temp.booking(text,text,text,int,jsonb), pg_temp.refused(text,text) to service_role;

begin;
set local role service_role;
do $$
declare x jsonb;
begin
  -- Two at a small table, one at the large one, then nothing until one ends.
  if public.source_bookings('one','main',null,null,'book',pg_temp.booking('b1','2026-12-30T18:00','2026-12-30T20:00',1))->>'result'<>'created' or
     public.source_bookings('one','main',null,null,'book',pg_temp.booking('b1','2026-12-30T18:00','2026-12-30T20:00',1))->>'result'<>'duplicate' or
     public.source_bookings('one','main',null,null,'book',pg_temp.booking('b1','2026-12-30T18:00','2026-12-30T20:00',1,'{"receipt":"other"}'))->>'result'<>'conflict' or
     public.source_bookings('one','main',null,null,'book',pg_temp.booking('b2','2026-12-30T19:00','2026-12-30T21:00',1))->>'result'<>'created' then
    raise exception 'Not booked';
  end if;
  x := public.source_bookings('one','main',null,null,'book',pg_temp.booking('b3','2026-12-30T19:30','2026-12-30T20:30',1));
  if (x#>>'{record,values,booking}')::jsonb#>>'{item,label}'<>'Large' then raise exception 'Expected the larger table, got %', x; end if;
  if public.source_bookings('one','main',null,null,'book',pg_temp.booking('b4','2026-12-30T19:59','2026-12-30T20:30',1))<>'{"result":"full"}' or
     public.source_forms('one','main','owner',null,'get','{"ids":["b4"]}')<>'{"records":[]}' then
    raise exception 'Booked twice';
  end if;
  -- b1 and b2 overlap this one, but never both at the same moment as another.
  if public.source_bookings('one','main',null,null,'book',pg_temp.booking('b5','2026-12-30T20:00','2026-12-30T22:00',1))->>'result'<>'created' then
    raise exception 'Refused a free table';
  end if;
  x := public.source_bookings('one','main',null,null,'busy','{"form":"custom-table","from":"2026-12-30T20:30"}');
  if x<>'[{"resource":"small","start":"2026-12-30T19:00","until":"2026-12-30T21:00","amount":1},{"resource":"small","start":"2026-12-30T20:00","until":"2026-12-30T22:00","amount":1}]' then
    raise exception 'Wrong busy times %', x;
  end if;

  perform pg_temp.refused($q$select public.source_bookings('one','main',null,null,'cancel','{"id":"b1"}')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_bookings('one','main','editor','ok','cancel','{"id":"b1"}')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_bookings('one','main','owner',null,'move','{"id":"b1","expected":"old","booking":{},"candidates":[]}')$q$,'PT409');
  perform pg_temp.refused($q$select public.source_bookings('one','main','owner',null,'erase','{}')$q$,'PT403');
  -- A booking can move within its own time.
  x := public.source_bookings('one','main','owner',null,'move','{"id":"b3","expected":"2026-12-01T10:00:00.000Z",
    "booking":{"type":"reservations","start":"2026-12-30T19:00","end":"2026-12-30T20:30","amount":1},"candidates":[{"resource":"large","limit":1}]}');
  if x->>'result'<>'saved' or x#>>'{record,modifiedAt}'='2026-12-01T10:00:00.000Z' then raise exception 'Not moved %', x; end if;
  if public.source_bookings('one','main','owner',null,'cancel','{"id":"b3"}')->>'result'<>'saved' or
     public.source_bookings('one','main','owner',null,'cancel','{"id":"b3"}')->>'result'<>'missing' or
     public.source_bookings('two','main','owner',null,'cancel','{"id":"b1"}')->>'result'<>'missing' or
     public.source_bookings('one','main',null,null,'book',pg_temp.booking('b4','2026-12-30T19:00','2026-12-30T20:30',1))->>'result'<>'created' then
    raise exception 'Cancelling did not free the table';
  end if;
  perform public.source_forms('one','main','owner',null,'delete','{"id":"b4"}');
  if public.source_bookings('one','main','owner',null,'add',pg_temp.booking('b6','2026-12-30T19:00','2026-12-30T20:30',1))->>'result'<>'created' then
    raise exception 'Deleting did not free the table';
  end if;
end $$;
rollback;
