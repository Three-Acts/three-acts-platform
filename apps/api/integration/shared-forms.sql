-- Anonymous intake, private reads, totals and isolation, as the API's own role.
do $$
declare t text;
begin
  if has_table_privilege('service_role','source_private.form_submissions','select')
     or has_table_privilege('anon','source_private.form_submissions','insert') then
    raise exception 'Direct access to submissions';
  end if;
  foreach t in array array['source_form_submit(text,text,jsonb)','source_forms(text,text,text,text,text,jsonb)','source_form_not_spam(text,text,text,text,text)',
      'source_form_spam(text,text,text,text,text)','source_submission_counts(text,text,text,text,date,date,text)'] loop
    if has_function_privilege('anon','public.' || t,'execute') or has_function_privilege('authenticated','public.' || t,'execute')
       or not has_function_privilege('service_role','public.' || t,'execute') then
      raise exception 'Wrong grants on %', t;
    end if;
  end loop;
end $$;

create function pg_temp.entry(id text, form text, receipt text, extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('id',id,'receipt',receipt,'record',jsonb_build_object('id',id,'publishStatus','not_published',
    'createdAt','2026-12-01T10:00:00.000Z','modifiedAt','2026-12-01T10:00:00.000Z','liveValues',null,
    'values',jsonb_build_object('form',form,'submissionId',receipt,'unread','yes','submittedBy','Private name','email','') || extra));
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
grant execute on function pg_temp.entry(text,text,text,jsonb), pg_temp.refused(text,text) to service_role;

begin;
set local role service_role;
do $$
declare x jsonb; i int;
begin
  if public.source_form_submit('one','main','{"id":"a","receipt":"r1"}')<>'missing' or
     public.source_form_submit('one','main',pg_temp.entry('a','contact','r1'))<>'created' or
     public.source_form_submit('one','main',pg_temp.entry('a','contact','r1'))<>'duplicate' or
     public.source_form_submit('one','main','{"id":"a","receipt":"r1"}')<>'duplicate' or
     public.source_form_submit('one','main',pg_temp.entry('a','contact','r2'))<>'conflict' or
     public.source_form_submit('two','main','{"id":"a","receipt":"r1"}')<>'missing' then
    raise exception 'Wrong receipt';
  end if;
  -- "Not spam" clears only the mark, once, for someone with access to that site.
  x := pg_temp.entry('hidden','contact','r');
  x := jsonb_set(x,'{record,values}',x#>'{record,values}' || '{"spam":"yes","unread":""}');
  if public.source_form_submit('one','main',x)<>'created' then raise exception 'Possible spam was not kept'; end if;
  perform pg_temp.refused($q$select public.source_form_not_spam('one','main',null,null,'hidden')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_form_not_spam('one','main','editor','old','hidden')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_form_not_spam('two','main','editor','ok','hidden')$q$,'PT403');
  if public.source_form_not_spam('two','main','owner',null,'hidden')<>'{"records":[]}' then raise exception 'Another site was reached'; end if;
  x := public.source_form_not_spam('one','main','editor','ok','hidden');
  if x#>>'{records,0,values,spam}'<>'' or x#>>'{records,0,values,submittedBy}'<>'Private name' or
     x#>>'{records,0,modifiedAt}'<='2026-12-01T10:00:00.000Z' or
     public.source_form_not_spam('one','main','editor','ok','hidden')<>x then
    raise exception 'Wrong mark %', x;
  end if;
  -- "Mark as spam" is the way back, with the same rules.
  perform pg_temp.refused($q$select public.source_form_spam('one','main',null,null,'hidden')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_form_spam('one','main','editor','old','hidden')$q$,'PT403');
  if public.source_form_spam('two','main','owner',null,'hidden')<>'{"records":[]}' then raise exception 'Another site was reached'; end if;
  x := public.source_form_spam('one','main','editor','ok','hidden');
  if x#>>'{records,0,values,spam}'<>'yes' or x#>>'{records,0,values,unread}'<>'' or public.source_form_spam('one','main','editor','ok','hidden')<>x then
    raise exception 'Wrong mark %', x;
  end if;
  if public.source_forms('one','main','owner',null,'delete','{"id":"hidden"}')<>'true' then raise exception 'Not deleted'; end if;
  -- The reports get numbers by day, form and what the website said, in the zone they ask for.
  for i in 1..6 loop
    x := pg_temp.entry('n' || i,(array['contact','contact','contact','custom-other-forms','contact','custom-visit'])[i],'n' || i);
    x := jsonb_set(x,'{record,createdAt}','"2027-02-01T10:00:00.000Z"');
    x := jsonb_set(x,'{record,values}',x#>'{record,values}' || (array['{"analytics":"refused"}','{"spam":"yes"}','{"submittedAt":"2027-02-01T23:30:00.000Z"}',
      '{"originalForm":"custom-late"}','{"submittedAt":"not a date"}','{"analytics":"desk"}'])[i]::jsonb);
    if public.source_form_submit('one','main',x)<>'created' then raise exception 'Not stored'; end if;
  end loop;
  perform pg_temp.refused($q$select public.source_submission_counts('one','main',null,null,'2027-02-01','2027-02-28','UTC')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_submission_counts('two','main','editor','ok','2027-02-01','2027-02-28','UTC')$q$,'PT403');
  x := public.source_submission_counts('one','main','editor','ok','2027-02-01','2027-02-01','UTC');
  if x<>'[
      {"day":"2027-02-01","form":"contact","spam":false,"analytics":"","count":2},
      {"day":"2027-02-01","form":"contact","spam":false,"analytics":"refused","count":1},
      {"day":"2027-02-01","form":"contact","spam":true,"analytics":"","count":1},
      {"day":"2027-02-01","form":"custom-late","spam":false,"analytics":"","count":1}]'::jsonb
     or public.source_submission_counts('one','main','owner',null,'2027-02-02','2027-02-02','Africa/Johannesburg')<>
       '[{"day":"2027-02-02","form":"contact","spam":false,"analytics":"","count":1}]'::jsonb then
    raise exception 'Wrong counts %', x;
  end if;
  for i in 1..6 loop perform public.source_forms('one','main','owner',null,'delete',jsonb_build_object('id','n' || i)); end loop;
  perform pg_temp.refused($q$select public.source_form_submit('one','missing','{"id":"a","receipt":"r1"}')$q$,'PT404');
  perform pg_temp.refused($q$select public.source_forms('one','main',null,null,'list','{}')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_forms('one','main','editor','old','list','{}')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_forms('one','hidden','editor','ok','list','{}')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_forms('two','main','editor','ok','get','{"ids":["a"]}')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_forms('one','main','editor','ok','delete','{"id":"a"}')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_forms('one','main','editor','ok','usage','{}')$q$,'PT403');
  perform pg_temp.refused($q$select public.source_forms('one','main','owner',null,'export','{}')$q$,'PT403');
  if public.source_forms('one','main','editor','ok','list','{"keys":["submittedBy"],"search":"PRIVATE"}')->>'total'<>'1' or
     public.source_forms('one','main','editor','ok','list','{"keys":["submittedBy"],"search":"absent"}')->>'total'<>'0' or
     public.source_forms('two','main','owner',null,'list','{}')<>'{"records":[],"total":0}' or
     public.source_forms('two','main','owner',null,'delete','{"id":"a"}')<>'false' then
    raise exception 'Wrong inbox';
  end if;
  x := public.source_forms('one','main','editor','ok','mark_read','{"id":"a"}');
  if x#>>'{records,0,values,unread}'<>'' or public.source_forms('one','main','owner',null,'count','{"unread":true}')<>'0' then
    raise exception 'Not acknowledged';
  end if;
  perform pg_temp.refused($q$select public.source_forms('one','main','owner',null,'delete','{"id":"a","expected":"old"}')$q$,'PT409');

  -- 32 invented names, one of them defined later. Then the shared group.
  for i in 1..32 loop
    perform public.source_form_submit('one','blog',pg_temp.entry('n' || i,'custom-n' || i,'r') || '{"undefined":true}');
  end loop;
  perform public.source_form_submit('one','blog',pg_temp.entry('late','custom-late','r') || '{"undefined":true}');
  perform public.source_form_submit('one','blog',pg_temp.entry('again','custom-n4','r') || '{"undefined":true}');
  perform public.source_form_submit('one','blog',pg_temp.entry('known','custom-known','r'));
  perform public.source_form_submit('one','blog',pg_temp.entry('room','custom-room','r') || '{"undefined":true,"defined":["custom-n1"]}');
  x := public.source_forms('one','blog','owner',null,'get','{"ids":["late","again","known","room"]}');
  if (select jsonb_object_agg(r->>'id',r#>>'{values,form}') from jsonb_array_elements(x->'records') r) <>
     '{"late":"custom-other-forms","again":"custom-n4","known":"custom-known","room":"custom-room"}' or
     x::text not like '%"originalForm": "custom-late"%' then
    raise exception 'Wrong grouping %', x;
  end if;
  if jsonb_array_length(public.source_forms('one','blog','owner',null,'seen','{}'))<>35 or
     public.source_forms('one','blog','owner',null,'usage','{}')->>'submissions'<>'36' then
    raise exception 'Wrong totals';
  end if;
end $$;
reset role;
-- A site keeps every entry. There is no number at which intake or an import stops.
insert into source_private.form_submissions(workspace,site,id,payload)
  select 'one','main','bulk' || n, pg_temp.entry('bulk' || n,'contact','r')->'record' from generate_series(1,10000) n;
do $$
begin
  perform public.source_forms('one','main','owner',null,'import',jsonb_build_object('rows',jsonb_build_array(pg_temp.entry('imported','contact','r')->'record')));
  if public.source_form_submit('one','main',pg_temp.entry('more','contact','r'))<>'created' or
     public.source_form_submit('one','main',pg_temp.entry('a','contact','r1'))<>'duplicate' or
     public.source_forms('one','main','owner',null,'count','{}')<>'10003' or
     public.source_forms('one','main','owner',null,'usage','{}')->>'submissions'<>'10003' then
    raise exception 'A long inbox lost submissions';
  end if;
end $$;
-- A site taken out of the directory stops receiving, and keeps its entries.
update public.agency_documents set document=document #- '{workspaces,1}' where id='agency';
select pg_temp.refused($q$select public.source_form_submit('two','main',pg_temp.entry('late','contact','r'))$q$,'PT404');
rollback;
