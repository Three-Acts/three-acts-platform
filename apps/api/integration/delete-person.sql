-- One person's details go together, or not at all. Runs as the API's own role and rolls back.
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
create function pg_temp.entry(entry text, address text, extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id',entry,'receipt',entry,'brief','private','record',jsonb_build_object('id',entry,'publishStatus','not_published',
    'createdAt','2026-12-01T10:00:00.000Z','modifiedAt','2026-12-01T10:00:00.000Z','liveValues',null,
    'values',jsonb_build_object('form','contact','submissionId',entry,'unread','yes','submittedBy','Ada','email',address) || extra));
$$;
grant execute on function pg_temp.refused(text,text), pg_temp.entry(text,text,jsonb) to service_role;

begin;
do $$ begin
  if has_function_privilege('anon','public.source_delete_person(text,text,text,text,jsonb)','execute')
     or has_function_privilege('authenticated','public.source_delete_person(text,text,text,text,jsonb)','execute') then
    raise exception 'Visitors can delete people';
  end if;
end $$;
create temp table made(customer uuid, guest uuid) on commit drop;
grant all on made to service_role;
set local role service_role;
do $$
declare
  routes jsonb := '[{"id":"sales","binding":"b","label":"Sales","fields":["email","message"]}]';
  signup jsonb := '[{"id":"welcome","binding":"b","label":"Welcome","fields":["name"]}]';
  shown jsonb := '{"mine":"2026-12-01T10:00:00.000Z","table":"2026-12-01T10:00:00.000Z"}';
  ada uuid; x jsonb; whole jsonb;
begin
  perform public.source_shop_install('one','main','owner',null);
  x := public.source_shop_notify('one','main',null,null,'call','{"name":"register_shop_customer","arguments":
    {"customer_name":"Ada","account_email":"ada@example.test","account_password_hash":"hash","customer_marketing_opt_in":true}}',signup);
  ada := (x->>'data')::uuid;
  x := public.source_shop('one','main',null,null,'call','{"name":"register_shop_customer","arguments":
    {"customer_name":"Bo","account_email":"bo@example.test","account_password_hash":"hash","customer_marketing_opt_in":false}}');
  insert into made values(ada,(x->>'data')::uuid);
  perform public.source_shop('one','main',null,null,'insert',jsonb_build_object('table','product_reviews','rows',jsonb_build_array(
    '{"id":"00000000-0000-4000-8000-000000000001","title":"Good","customer_name":"Ada","customer_email":"ADA@example.test","product":"pot","rating":"5"}'::jsonb,
    '{"id":"00000000-0000-4000-8000-000000000002","title":"Fine","customer_name":"Bo","customer_email":"bo@example.test","product":"pot","rating":"4"}'::jsonb)));
  perform public.source_shop('one','main',null,null,'insert',jsonb_build_object('table','orders','rows',jsonb_build_array(
    jsonb_build_object('order_number','A-1','customer_email','ada@example.test','customer_name','Ada','shipping_address','1 Road','customer_phone','021',
      'currency','ZAR','total',10,'subtotal',10,'status','paid','payment_status','paid','payment_method','eft','shop_customer_id',ada,'shop_ownership_required',true,'visit_source','{"pages":["/pots"]}'),
    '{"order_number":"B-1","customer_email":"bo@example.test","customer_name":"Bo","currency":"ZAR","total":10,"subtotal":10,"status":"paid","payment_status":"paid","payment_method":"eft","shop_ownership_required":false,"visit_source":"{\"pages\":[\"/\"]}"}'::jsonb)));

  perform public.source_form_submit_notify('one','main',pg_temp.entry('mine',' Ada@Example.test ','{"message":"private"}'),routes);
  perform public.source_form_submit('one','main',pg_temp.entry('table','ada@example.test',jsonb_build_object('booking',
    '{"type":"reservations","start":"2099-01-04T19:00","end":"2099-01-04T21:00","amount":1,"resource":"small"}')));
  perform public.source_form_submit('one','main',pg_temp.entry('other','bo@example.test','{"message":"I know ada@example.test"}'));
  perform public.source_form_submit('two','main',pg_temp.entry('mine','ada@example.test'));

  -- Only an administrator of this website.
  perform pg_temp.refused(format('select public.source_delete_person(''one'',''main'',null,null,%L)',jsonb_build_object('email','ada@example.test','submissions',shown)),'PT403');
  perform pg_temp.refused(format('select public.source_delete_person(''one'',''main'',''editor'',''ok'',%L)',jsonb_build_object('email','ada@example.test','submissions',shown)),'PT403');
  perform pg_temp.refused('select public.source_delete_person(''one'',''main'',''owner'',null,''{"email":" "}'')','PT400');
  -- The API sends the sign-in, profile and reviews it showed as well.
  x := public.source_shop('one','main',null,null,'select','{"table":"shop_identities","select":["id","email"]}')->'data';
  whole := jsonb_build_object('email','ada@example.test','submissions',shown,
    'accounts',(select jsonb_agg(row->'id') from jsonb_array_elements(x) row where row->>'email'='ada@example.test'),
    'customers',(select jsonb_object_agg(row->>'id',row->'updated_at') from jsonb_array_elements(public.source_shop('one','main',null,null,'select','{"table":"customers","select":["id","email","updated_at"]}')->'data') row where row->>'email'='ada@example.test'),
    'reviews',(select jsonb_object_agg(row->>'id',row->'updated_at') from jsonb_array_elements(public.source_shop('one','main',null,null,'select','{"table":"product_reviews","select":["id","customer_name","updated_at"]}')->'data') row where row->>'customer_name'='Ada'));
  -- A sign-in, profile or review that is new, changed or gone since then stops it too.
  perform pg_temp.refused(format('select public.source_delete_person(''one'',''main'',''owner'',null,%L)',whole||'{"accounts":[]}'),'PT409');
  perform pg_temp.refused(format('select public.source_delete_person(''one'',''main'',''owner'',null,%L)',whole||'{"reviews":{}}'),'PT409');
  perform pg_temp.refused(format('select public.source_delete_person(''one'',''main'',''owner'',null,%L)',whole||'{"customers":{}}'),'PT409');
  perform pg_temp.refused(format('select public.source_delete_person(''one'',''main'',''owner'',null,%L)',jsonb_set(whole,array['customers',ada::text],'"2020-01-01T00:00:00Z"')),'PT409');
  perform pg_temp.refused(format('select public.source_delete_person(''one'',''main'',''owner'',null,%L)',jsonb_set(whole,array['customers',(select guest from made)::text],'"2020-01-01T00:00:00Z"')),'PT409');
  -- One missing, one changed, one that is somebody else's: nothing goes.
  perform pg_temp.refused(format('select public.source_delete_person(''one'',''main'',''owner'',null,%L)',jsonb_build_object('email','ada@example.test','submissions',shown-'table')),'PT409');
  perform pg_temp.refused(format('select public.source_delete_person(''one'',''main'',''owner'',null,%L)',jsonb_build_object('email','ada@example.test','submissions',shown||'{"mine":"old"}')),'PT409');
  perform pg_temp.refused(format('select public.source_delete_person(''one'',''main'',''owner'',null,%L)',jsonb_build_object('email','ada@example.test','submissions',shown||'{"other":"2026-12-01T10:00:00.000Z"}')),'PT409');
  if public.source_forms('one','main','owner',null,'count','{}')<>'3' or public.source_bookings('one','main',null,null,'busy','{"form":"contact","from":"2099-01-01T00:00"}')='[]' then
    raise exception 'A refused delete removed something';
  end if;

  if public.source_delete_person('one','main','owner',null,whole||'{"email":" ADA@example.test"}')<>'{"deleted":true}' then
    raise exception 'Not deleted';
  end if;
  if public.source_forms('one','main','owner',null,'get','{"ids":["mine","table"]}')<>'{"records":[]}' or
     public.source_bookings('one','main',null,null,'busy','{"form":"contact","from":"2099-01-01T00:00"}')<>'[]' then raise exception 'Submissions left'; end if;
  if public.source_forms('one','main','owner',null,'count','{}')<>'1' or public.source_forms('two','main','owner',null,'count','{}')<>'1' then
    raise exception 'Somebody else''s submission went';
  end if;
  x := public.source_shop('one','main',null,null,'select','{"table":"customers","select":["email"]}')->'data';
  if x<>'[{"email":"bo@example.test"}]' then raise exception 'Profiles %', x; end if;
  x := public.source_shop('one','main',null,null,'select','{"table":"shop_identities","select":["email"]}')->'data';
  if x<>'[{"email":"bo@example.test"}]' then raise exception 'Sign-ins %', x; end if;
  x := public.source_shop('one','main',null,null,'select','{"table":"product_reviews","select":["customer_name"]}')->'data';
  if x<>'[{"customer_name":"Bo"}]' then raise exception 'Reviews %', x; end if;
  x := public.source_shop('one','main',null,null,'select','{"table":"orders","select":["customer_name","customer_email","shipping_address","customer_phone","shop_customer_id","visit_source"]}')->'data';
  if not x@>'[{"customer_name":"Ada","customer_email":"ada@example.test","shipping_address":"1 Road","customer_phone":"021","shop_customer_id":null,"visit_source":null}]'
     or not x@>'[{"customer_name":"Bo","visit_source":"{\"pages\":[\"/\"]}"}]' then raise exception 'Order %', x; end if;
  -- Neither notification leaves any more, and nobody can send it again.
  if public.source_automation('one','main',null,null,'claim','{}')<>'[]' then raise exception 'A notification still leaves'; end if;
  -- They can join again.
  perform public.source_shop('one','main',null,null,'call','{"name":"register_shop_customer","arguments":
    {"customer_name":"Ada","account_email":"ada@example.test","account_password_hash":"hash","customer_marketing_opt_in":false}}');
  -- A website without a shop sends no customers.
  perform public.source_delete_person('two','main','owner',null,'{"email":"ada@example.test","submissions":{"mine":"2026-12-01T10:00:00.000Z"}}');
end $$;
reset role;
do $$ begin
  if (select count(*) from source_private.automation_events where payload is not null)<>0
     or (select count(*) from source_private.automation_events where state='failed')<>2 then
    raise exception 'Details left with the notifications';
  end if;
end $$;
rollback;
\echo Passed deleting one person''s details, whole or not at all, with their orders and anyone else''s records kept
