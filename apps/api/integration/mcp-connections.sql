-- Each code and renewal of an MCP connection works once.
begin;
do $$
declare one uuid := gen_random_uuid(); two uuid := gen_random_uuid(); three uuid := gen_random_uuid();
begin
  set local role service_role;
  assert public.source_mcp_connection(one) = 0;
  assert public.source_mcp_connection(one,0) = 1, 'the code starts it';
  assert public.source_mcp_connection(one,1) = 2, 'it renews';
  assert public.source_mcp_connection(one,1) = 2, 'a second window gets the same step';
  assert public.source_mcp_connection(one,2) = 3;
  assert public.source_mcp_connection(one,1) is null, 'an old renewal is refused';
  assert public.source_mcp_connection(one,3) is null, 'and ends the connection';

  assert public.source_mcp_connection(two) = 0;
  assert public.source_mcp_connection(two,0) = 1;
  assert public.source_mcp_connection(two,0) is null, 'a code never works twice';
  assert public.source_mcp_connection(two,1) is null;
  assert public.source_mcp_connection(gen_random_uuid(),0) is null;

  assert public.source_mcp_connection(three) = 0;
  reset role;
  assert (select expires_at<=now()+interval '10 minutes' from source_private.mcp_connections where id=three);
  update source_private.mcp_connections set expires_at=now()-interval '1 second' where id=three;
  assert public.source_mcp_connection(three,0) is null, 'a late code is refused';
  perform public.source_mcp_connection(one);
  assert not exists(select from source_private.mcp_connections where id=three), 'ended connections are cleared';
  perform public.source_mcp_connection(one,0); perform public.source_mcp_connection(one,1);
  update source_private.mcp_connections set moved_at=now()-interval '2 minutes' where id=one;
  assert public.source_mcp_connection(one,1) is null, 'the same renewal a minute later is a copy';
  assert not has_function_privilege('anon','public.source_mcp_connection(uuid,integer)','execute');
  assert not has_function_privilege('authenticated','public.source_mcp_connection(uuid,integer)','execute');
end $$;
rollback;
\echo Passed MCP connections that work once per step
