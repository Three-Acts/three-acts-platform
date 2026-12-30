-- The directory must equal the agency document after any change, whatever changed
-- together, and a change to one client must leave the others' rows alone.
begin;
insert into public.agency_documents(id,version,document) values('agency',1,'{"people":[],"team":[],"workspaces":[]}')
  on conflict (id) do nothing;
create temp table kept as select document from public.agency_documents where id='agency';

create function pg_temp.differences() returns bigint language sql as $$
with d as (select document from public.agency_documents where id='agency'),
 w as (select value w from d, jsonb_array_elements(document->'workspaces')),
 s as (select w, value s from w, jsonb_array_elements(w->'sites')),
 m as (select w, value m from w, jsonb_array_elements(w->'members')),
 wanted as (
  select 'person' kind, jsonb_build_array(p->>'id',p->>'email',p->>'name',p->>'sessionVersion',t->>'role') r
    from d, jsonb_array_elements(document->'people') p left join lateral
      (select value t from jsonb_array_elements(document->'team') where value->>'personId'=p->>'id') t on true
  union all select 'workspace', jsonb_build_array(w->>'key',w->>'slug',w->>'name') from w
  union all select 'site', jsonb_build_array(w->>'key',s->>'slug',coalesce(s->>'projectKey',s->>'slug'),s->>'name',coalesce(s->'collections','[]')) from s
  union all select 'project', jsonb_build_array(w->>'key',p->>'key',p->>'name') from w, jsonb_array_elements(w->'projects') p
  union all select 'project', jsonb_build_array(w->>'key',s->>'slug',s->>'name') from s where not (s ? 'projectKey')
  union all select 'member', jsonb_build_array(w->>'key',m->>'personId',m->>'role',m ? 'access') from m
  union all select 'site access', jsonb_build_array(w->>'key',m->>'personId',x) from m, jsonb_array_elements_text(m#>'{access,sites}') x
  union all select 'project access', jsonb_build_array(w->>'key',m->>'personId',x) from m, jsonb_array_elements_text(m#>'{access,projects}') x),
 stored as (
  select 'person' kind, jsonb_build_array(id,email,name,session_version,agency_role) r from source_private.people
  union all select 'workspace', jsonb_build_array(key,slug,name) from source_private.workspaces where active
  union all select 'site', jsonb_build_array(workspace,slug,project,name,collections) from source_private.sites where active
  union all select 'project', jsonb_build_array(workspace,key,name) from source_private.projects where active
  union all select 'member', jsonb_build_array(workspace,person,role,restricted) from source_private.members
  union all select 'site access', jsonb_build_array(workspace,person,site) from source_private.site_access
  union all select 'project access', jsonb_build_array(workspace,person,project) from source_private.project_access)
select (select count(*) from (table wanted except all table stored) a)+(select count(*) from (table stored except all table wanted) b) $$;

-- 80 random agencies one after another: people renamed, swapping addresses and
-- roles, clients added, archived, brought back and swapping slugs, access given and taken.
do $$
declare i int; next jsonb; off bigint;
begin
  for i in 1..80 loop
    perform setseed(i/80.0);
    with p as materialized (select n,random() a,random() b from generate_series(1,8) n where random()<.8),
     slots as (select n,row_number() over(order by a) e from p),
     c as materialized (select n,random() a,random() b from generate_series(1,6) n where random()<.7),
     names as (select n,row_number() over(order by a) e from c),
     m as materialized (select c.n c,p.n p,random() a from c,p where random()<.4)
    select jsonb_build_object(
      'people',(select coalesce(jsonb_agg(jsonb_build_object('id','dc-p'||n,'email','dc-'||e||'@example.test','name','P'||n,'sessionVersion',(i/3)::text,'lastActiveAt',i)),'[]') from slots),
      'team',(select coalesce(jsonb_agg(jsonb_build_object('personId','dc-p'||n,'role',case when o=1 then 'owner' else 'admin' end)),'[]') from (select n,row_number() over(order by b) o from p) x where o<3),
      'workspaces',(select coalesce(jsonb_agg(jsonb_build_object('key','dc-w'||c.n,'slug','dc-s'||e,'name','W'||(a<.5),
        'projects',jsonb_build_array(jsonb_build_object('key','p1','name','One')),
        'sites',jsonb_build_array(jsonb_build_object('slug','web','name','Web '||(b<.5),'collections','[]'::jsonb))
          ||case when b<.4 then '[{"slug":"shop","name":"Shop","projectKey":"p1"}]'::jsonb else '[]' end,
        'members',(select coalesce(jsonb_agg(jsonb_build_object('personId','dc-p'||m.p,'role',case when m.a<.5 then 'admin' else 'editor' end)
          ||case when m.a>.7 then '{"access":{"sites":["web"],"projects":["p1"]}}'::jsonb else '{}' end),'[]') from m where m.c=c.n))),'[]')
        from c join names using(n))) into next;
    update public.agency_documents set document=next where id='agency';
    off:=pg_temp.differences();
    if off<>0 then raise exception 'Directory differs from the document after change %: % rows',i,off; end if;
  end loop;
end $$;

-- Signing in, publishing or changing one client doesn't rewrite another's site.
update public.agency_documents set document='{"people":[{"id":"dc-p1","email":"a@example.test","name":"A"},{"id":"dc-p2","email":"b@example.test","name":"B"}],"team":[],"workspaces":[
 {"key":"dc-w1","slug":"one","name":"One","projects":[],"sites":[{"slug":"web","name":"Web"}],"members":[{"personId":"dc-p1","role":"admin"}]},
 {"key":"dc-w2","slug":"two","name":"Two","projects":[],"sites":[{"slug":"web","name":"Web"}],"members":[{"personId":"dc-p2","role":"admin"}]}]}' where id='agency';
create temp table rows_before as select workspace,slug,ctid::text place from source_private.sites where workspace in ('dc-w1','dc-w2');
update public.agency_documents set document=jsonb_set(document,'{people,0,lastActiveAt}','"now"') where id='agency';
do $$ begin if exists(select from source_private.sites s join rows_before b using(workspace,slug) where s.ctid::text<>b.place) then raise exception 'Signing in rewrote a site'; end if; end $$;
update public.agency_documents set document=jsonb_set(document,'{workspaces,0,name}','"New"') where id='agency';
do $$ begin
  if exists(select from source_private.sites s join rows_before b using(workspace,slug) where s.workspace='dc-w2' and s.ctid::text<>b.place) then raise exception 'One client''s change rewrote another''s site'; end if;
  if pg_temp.differences()<>0 then raise exception 'The renamed client is wrong'; end if;
end $$;
rollback;
