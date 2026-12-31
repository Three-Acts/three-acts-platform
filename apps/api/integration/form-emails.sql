-- Who still has to hear about a submission, as the API's own role.
do $$
declare function_name constant text := 'public.source_form_emails(text,text,text,jsonb)';
begin
  if has_table_privilege('service_role','source_private.form_emails','select') or has_function_privilege('anon',function_name,'execute')
     or has_function_privilege('authenticated',function_name,'execute') then raise exception 'Wrong grants'; end if;
end $$;
begin;
do $$
declare
  ws text; website text; other text; x jsonb; n int;
  first_lease constant text := '11111111-1111-4111-8111-111111111111'; second_lease constant text := '22222222-2222-4222-8222-222222222222';
begin
  select s.workspace, min(s.slug), max(s.slug) into ws, website, other from source_private.sites s where active group by 1 having count(*)>1 limit 1;
  if ws is null then raise exception 'The fixture needs a workspace with two websites'; end if;
  for i in 1..4 loop
    perform public.source_form_submit(ws,website,jsonb_build_object('id','m'||i,'receipt','m'||i,'record',jsonb_build_object('id','m'||i,
      'createdAt','2026-12-01T10:00:0'||i||'.000Z','values',jsonb_build_object('form','contact','submissionId','m'||i,'message','Private '||i))));
  end loop;

  -- The first one opens the wait. The others join it.
  x := public.source_form_emails(ws,website,'hold','{"id":"m2","recipients":["a@x.test","b@x.test"],"seconds":180}');
  if x<>'{"opened":true}' then raise exception 'opened: %', x; end if;
  x := public.source_form_emails(ws,website,'hold','{"id":"m1","recipients":["a@x.test"],"seconds":180}');
  if x<>'{"opened":false}' then raise exception 'joined: %', x; end if;
  perform public.source_form_emails(ws,website,'hold','{"id":"m1","recipients":["a@x.test"],"seconds":180}');
  if (select count(*)<>3 or count(distinct due)<>1 or min(due)<>now()+interval '180 seconds' from source_private.form_emails) then raise exception 'One wait for all'; end if;
  begin
    perform public.source_form_emails(ws,website,'hold','{"id":"missing","recipients":["a@x.test"],"seconds":180}');
    raise exception 'A submission that was never stored was held';
  exception when foreign_key_violation then null; end;

  -- Nothing before its time, and never through another website.
  if public.source_form_emails(ws,website,'claim',jsonb_build_object('lease',first_lease,'limit',10))<>'[]' then raise exception 'Early'; end if;
  update source_private.form_emails set due=now();
  if public.source_form_emails(ws,other,'claim',jsonb_build_object('lease',first_lease,'limit',10))<>'[]' then raise exception 'Another website'; end if;
  x := public.source_form_emails(ws,website,'claim',jsonb_build_object('lease',first_lease,'limit',1));
  if jsonb_array_length(x)<>1 or x#>>'{0,record,id}'<>'m1' then raise exception 'Oldest first, a page at a time: %', x; end if;
  x := public.source_form_emails(ws,website,'claim',jsonb_build_object('lease',first_lease,'limit',10));
  if x#>>'{0,record,values,message}'<>'Private 2' or x#>'{0,recipients}'<>'["a@x.test","b@x.test"]' then raise exception 'Second page: %', x; end if;
  -- Someone else can't take or finish what is being sent.
  if public.source_form_emails(ws,website,'claim',jsonb_build_object('lease',second_lease,'limit',10))<>'[]' then raise exception 'Taken twice'; end if;
  if public.source_form_emails(ws,website,'sent',jsonb_build_object('lease',second_lease,'recipient','a@x.test','submissions','["m1"]'::jsonb))<>'0' then raise exception 'Wrong lease'; end if;
  if public.source_form_emails(ws,website,'sent',jsonb_build_object('lease',first_lease,'recipient','a@x.test','submissions','["m1","m2"]'::jsonb))<>'2' then raise exception 'Sent'; end if;

  -- A new wait doesn't depend on one that is being tried again.
  perform public.source_form_emails(ws,website,'release',jsonb_build_object('lease',first_lease));
  if (select due<>now()+interval '1 minute' or lease is not null from source_private.form_emails) then raise exception 'Retry later'; end if;
  x := public.source_form_emails(ws,website,'hold','{"id":"m3","recipients":["a@x.test"],"seconds":180}');
  if x<>'{"opened":true}' then raise exception 'A retry closed the wait'; end if;

  -- A sender that disappeared: its lease ends and another one takes over.
  update source_private.form_emails set due=now() where submission='m2';
  perform public.source_form_emails(ws,website,'claim',jsonb_build_object('lease',first_lease,'limit',10));
  update source_private.form_emails set due=now() where submission='m2';
  x := public.source_form_emails(ws,website,'claim',jsonb_build_object('lease',second_lease,'limit',10));
  if x#>>'{0,record,id}'<>'m2' then raise exception 'Lost with its sender'; end if;
  perform public.source_form_emails(ws,website,'release',jsonb_build_object('lease',second_lease));
  for i in 4..13 loop
    update source_private.form_emails set due=now() where submission='m2';
    perform public.source_form_emails(ws,website,'claim',jsonb_build_object('lease',first_lease,'limit',10));
    x := public.source_form_emails(ws,website,'release',jsonb_build_object('lease',first_lease));
    if x<>to_jsonb(case i when 13 then 1 else 0 end) then raise exception 'Attempt % gave up on %', i, x; end if;
  end loop;

  -- A deleted submission takes its waiting email along, and spam never goes out.
  select count(*) into n from source_private.form_emails;
  delete from source_private.form_submissions f where f.workspace=ws and f.site=website and f.id='m3';
  if n<>1 or exists(select from source_private.form_emails) then raise exception 'Deleted submissions still wait'; end if;
  perform public.source_form_emails(ws,website,'hold','{"id":"m4","recipients":["a@x.test"],"seconds":0}');
  update source_private.form_submissions set payload=jsonb_set(payload,'{values,spam}','"yes"') where id='m4';
  if public.source_form_emails(ws,website,'claim',jsonb_build_object('lease',first_lease,'limit',10))<>'[]' then raise exception 'Spam went out'; end if;
  begin
    perform public.source_form_emails(ws,website,'read','{}');
    raise exception 'Unknown operation';
  exception when sqlstate 'PT403' then null; end;
end $$;
rollback;
