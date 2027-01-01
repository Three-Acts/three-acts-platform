-- Agents that a person let into Source through the MCP. A row only counts the
-- steps of one connection, so each code and renewal works once. Who it belongs
-- to is in the signed tokens, which are never stored. Safe to run again.
begin;
create table if not exists source_private.mcp_connections (
  id uuid primary key, step integer not null default 0,
  moved_at timestamptz not null default now(), expires_at timestamptz not null
);
create index if not exists mcp_connections_expiry on source_private.mcp_connections(expires_at);
alter table source_private.mcp_connections enable row level security;
revoke all on source_private.mcp_connections from public,anon,authenticated,service_role;

-- Without `seen` it opens a connection, whose code waits ten minutes. With it,
-- the answer is the next step, or null when the connection is over.
create or replace function public.source_mcp_connection(connection uuid, seen integer default null)
returns integer language plpgsql security definer set search_path='' as $$
declare found source_private.mcp_connections%rowtype;
begin
  if seen is null then
    delete from source_private.mcp_connections where id in (
      select id from source_private.mcp_connections where expires_at<now() order by expires_at limit 32 for update skip locked);
    insert into source_private.mcp_connections(id,expires_at) values(connection,now()+interval '10 minutes');
    return 0;
  end if;
  select * into found from source_private.mcp_connections where id=connection and expires_at>now() for update;
  if found.id is null then return null; end if;
  if seen=found.step then
    update source_private.mcp_connections set step=step+1, moved_at=now(), expires_at=now()+interval '90 days' where id=connection;
    return found.step+1;
  end if;
  -- Two windows of one agent can renew at the same moment. Both get the same step.
  if seen>0 and seen=found.step-1 and found.moved_at>now()-interval '1 minute' then return found.step; end if;
  -- An old one came back, so somebody has a copy. Nobody keeps the connection.
  delete from source_private.mcp_connections where id=connection;
  return null;
end $$;
revoke all on function public.source_mcp_connection(uuid,integer) from public,anon,authenticated;
grant execute on function public.source_mcp_connection(uuid,integer) to service_role;
notify pgrst,'reload schema';
commit;
