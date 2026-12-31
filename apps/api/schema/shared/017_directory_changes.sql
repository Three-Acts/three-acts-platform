-- The directory only touches what changed. Every write to the agency document
-- used to replace every client's people, projects and sites, also when someone
-- only signed in or published. That locked every site, so saves on one client's
-- site waited for another's settings, and each write grew slower with every
-- client. The result is the same as before. Safe to run again.
begin;
create or replace function source_private.sync_directory() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d jsonb := new.document; before jsonb; w jsonb; m jsonb; k text; people_ids text[]; client_keys text[];
begin
  if new.id <> 'agency' then return new; end if;

  if jsonb_typeof(d->'people') is distinct from 'array' or
     jsonb_typeof(d->'workspaces') is distinct from 'array' then
    raise exception 'Invalid directory';
  end if;
  before := case when tg_op='UPDATE' then old.document else '{"people":[],"workspaces":[],"team":[]}'::jsonb end;

  -- People with another identity or agency role than before, new or gone.
  select coalesce(array_agg(distinct x.id),'{}') into people_ids from (
    (select p->>'id' id,p->>'email',p->>'name',p->>'sessionVersion',t->>'role'
      from jsonb_array_elements(d->'people') p left join jsonb_array_elements(d->'team') t on t->>'personId'=p->>'id'
     except
     select p->>'id',p->>'email',p->>'name',p->>'sessionVersion',t->>'role'
      from jsonb_array_elements(before->'people') p left join jsonb_array_elements(before->'team') t on t->>'personId'=p->>'id')
    union all
    (select p->>'id',p->>'email',p->>'name',p->>'sessionVersion',t->>'role'
      from jsonb_array_elements(before->'people') p left join jsonb_array_elements(before->'team') t on t->>'personId'=p->>'id'
     except
     select p->>'id',p->>'email',p->>'name',p->>'sessionVersion',t->>'role'
      from jsonb_array_elements(d->'people') p left join jsonb_array_elements(d->'team') t on t->>'personId'=p->>'id')
  ) x;

  -- Clients that changed, are new or are gone, and those a changed person belongs to.
  select coalesce(array_agg(distinct x.key),'{}') into client_keys from (
    select coalesce(a.value->>'key',b.value->>'key') as key
      from jsonb_array_elements(d->'workspaces') a
      full join jsonb_array_elements(before->'workspaces') b on a.value->>'key'=b.value->>'key'
      where a.value is distinct from b.value
    union all
    select c.value->>'key' from jsonb_array_elements((d->'workspaces')||(before->'workspaces')) c
      where cardinality(people_ids)>0 and exists(
        select from jsonb_array_elements(c.value->'members') e where e->>'personId'=any(people_ids))
  ) x;

  delete from source_private.members where workspace=any(client_keys);
  delete from source_private.people where id=any(people_ids);
  insert into source_private.people
  select p->>'id', p->>'email', p->>'name', p->>'sessionVersion', t->>'role'
  from jsonb_array_elements(d->'people') p
  left join jsonb_array_elements(d->'team') t on t->>'personId'=p->>'id'
  where p->>'id'=any(people_ids);
  update source_private.workspaces set active=false where active and key=any(client_keys);
  update source_private.projects set active=false where active and workspace=any(client_keys);
  update source_private.sites set active=false where active and workspace=any(client_keys);
  for w in select value from jsonb_array_elements(d->'workspaces') where value->>'key'=any(client_keys) loop
    k:=w->>'key';
    insert into source_private.workspaces values(k,w->>'slug',w->>'name',true)
      on conflict (key) do update set slug=excluded.slug,name=excluded.name,active=true;
    insert into source_private.projects
      select k, p->>'key', p->>'name',true from jsonb_array_elements(w->'projects') p
      union all select k, s->>'slug',s->>'name',true from jsonb_array_elements(w->'sites') s where not (s ? 'projectKey')
      on conflict (workspace,key) do update set name=excluded.name,active=true;
    insert into source_private.sites as existing (workspace,slug,project,name,active,collections)
      select k, s->>'slug',coalesce(s->>'projectKey',s->>'slug'),s->>'name',true,
        coalesce(s->'collections','[]'::jsonb) from jsonb_array_elements(w->'sites') s
      on conflict (workspace,slug) do update set name=excluded.name,active=true,project=excluded.project,
        collections=excluded.collections,
        generation=existing.generation+case when existing.collections<>excluded.collections then 1 else 0 end;
    for m in select value from jsonb_array_elements(w->'members') loop
      insert into source_private.members values (k,m->>'personId',m->>'role',m ? 'access');
      insert into source_private.project_access
        select k,m->>'personId',x from jsonb_array_elements_text(m#>'{access,projects}') x;
      insert into source_private.site_access
        select k,m->>'personId',x from jsonb_array_elements_text(m#>'{access,sites}') x;
    end loop;
  end loop;
  return new;
end $$;
revoke all on function source_private.sync_directory() from public,anon,authenticated,service_role;
commit;
