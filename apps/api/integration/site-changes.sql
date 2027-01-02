-- The count of a website's saves moves with each one, and only its editors can read it.
begin;
do $$
declare before bigint; cmd jsonb;
begin
  set local role service_role;
  before := public.source_changes('one','blog','editor','ok');
  assert public.source_changes('one','blog','editor','ok') = before, 'asking changes nothing';
  cmd := jsonb_build_object('collections','[]'::jsonb,'generation',before,'publish',false,'deletions','[]'::jsonb,'remove','[]'::jsonb,
    'put','[{"collection":"custom-events","record":{"id":"change","values":{"title":"New"},"liveValues":null,"publishStatus":"draft"}}]'::jsonb);
  perform public.source_cms('one','blog','editor','ok','commit',cmd);
  assert public.source_changes('one','blog','editor','ok') = before+1, 'a save moves it';
  begin
    perform public.source_changes('one','blog',null,null);
    raise exception 'Public read';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.source_changes('two','main','editor','ok');
    raise exception 'Read across workspaces';
  exception when sqlstate 'PT403' then null; end;
  begin
    perform public.source_changes('one','blog','editor','old');
    raise exception 'Read by an ended session';
  exception when sqlstate 'PT403' then null; end;
  reset role;
  assert not has_function_privilege('anon','public.source_changes(text,text,text,text)','execute');
  assert not has_function_privilege('authenticated','public.source_changes(text,text,text,text)','execute');
end $$;
rollback;
\echo Passed the count of a website’s saves
