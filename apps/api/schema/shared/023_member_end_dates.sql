-- Roles given by hand can have a last day, so people imported from another
-- system keep the end date they had. Paid and signup roles have no end date here.
-- Both functions are those of 010 with the last day added.
begin;
alter table source_private.member_assignments add column if not exists ends_on date;
alter table source_private.member_changes add column if not exists ends_on date;

-- The last day counts in full wherever the member is: it is over once it has
-- ended in the last time zone on earth.
create or replace function source_private.member_manual(given source_private.member_assignments)
returns text[] language sql stable set search_path='' as $$
  select case when given.ends_on < (now() at time zone 'Etc/GMT+12')::date then '{}' else given.roles end
$$;
revoke all on function source_private.member_manual(source_private.member_assignments) from public,anon,authenticated,service_role;

create or replace function source_private.member_access(ws text, website text, customer uuid, nonce text)
returns jsonb language plpgsql set search_path='' as $$
declare shop text; person uuid; rules jsonb; manual text[]; blocked boolean;
begin
  shop:=source_private.shop_schema(ws,website,null,null);
  execute format('select id from %I.shop_identities where customer_id=$1 and session_version::text is not distinct from $2
    and password_hash is not null and disabled_at is null',shop) into person using customer,nonce;
  if person is null then raise sqlstate 'PT401' using message='Sign in required'; end if;

  select p.policy into rules from source_private.member_policies p where p.workspace=ws and p.site=website for share;
  select source_private.member_manual(a),a.suspended into manual,blocked from source_private.member_assignments a
    where a.workspace=ws and a.site=website and a.identity_id=person for share;
  blocked := coalesce(blocked,false);
  return jsonb_build_object('id',person,'suspended',blocked) ||
    source_private.member_effective(ws,website,shop,person,rules,manual,blocked);
end $$;
revoke all on function source_private.member_access(text,text,uuid,text) from public,anon,authenticated,service_role;

create or replace function public.source_members(ws text, website text, actor_id text, session_nonce text,
  operation text, input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  shop text; access jsonb; resource jsonb; current_policy source_private.member_policies%rowtype;
  rules jsonb; requested text[]; previous text[]; assignable text[]; removed text[];
  person uuid; saved bigint; day date; item jsonb; members jsonb; admin boolean; agency boolean;
begin
  if operation in ('access','resource') and actor_id is null then
    access := source_private.member_access(ws,website,(input->>'customer')::uuid,input->>'nonce');
    if operation='access' then
      if access->'suspended'='true' then return access-'id'; end if;
      return (access-'id') || jsonb_build_object('identityId',access->'id');
    end if;
    select r into resource from source_private.member_policies p, jsonb_array_elements(p.policy->'resources') r
      where p.workspace=ws and p.site=website and r->>'key'=input->>'key'
      and access->'permissions' ? (r->>'permission')
      and (not r ? 'ownerId' or r->>'ownerId'=access->>'id');
    if not found then raise sqlstate 'PT403' using message='Resource unavailable'; end if;
    return jsonb_build_object('key',resource->'key','content',resource->'content');
  end if;

  if actor_id is null then raise sqlstate 'PT403' using message='Administrator required'; end if;
  perform public.source_cms(ws,website,actor_id,session_nonce,'revision','{}');
  select p.agency_role in ('owner','admin'),m.role='admin' into agency,admin
    from source_private.people p left join source_private.members m on m.person=p.id and m.workspace=ws
    where p.id=actor_id and p.session_version is not distinct from session_nonce;
  if agency is not true and (admin is not true or operation not in ('list','assign','import')) then
    raise sqlstate 'PT403' using message='Administrator required';
  end if;
  shop:=source_private.shop_schema(ws,website,actor_id,session_nonce);

  -- Serialize policy and assignment changes for this website only, including
  -- the first policy. A roster save cannot overwrite a newer policy decision.
  if operation in ('configure','assign','import') then
    perform pg_advisory_xact_lock(hashtextextended('member-policy/' || ws || '/' || website,0));
  end if;
  select * into current_policy from source_private.member_policies where workspace=ws and site=website for share;
  rules := current_policy.policy;
  if operation='policy' then
    return jsonb_build_object('version',coalesce(current_policy.version,0),'policy',rules);
  end if;
  if operation='configure' then
    if coalesce(current_policy.version,0) is distinct from (input->>'version')::bigint then
      raise sqlstate 'PT409' using message='Policy changed';
    end if;
    previous := array(select r->>'id' from jsonb_array_elements(rules->'roles') r);
    rules := input->'policy';
    requested := array(select r->>'id' from jsonb_array_elements(rules->'roles') r);
    if requested && current_policy.retired then raise sqlstate 'PT409' using message='Role retired'; end if;
    removed := array(select k from unnest(previous) k where not k=any(requested));
    assignable := array(select r->>'id' from jsonb_array_elements(rules->'roles') r where r->'assignable'='true');
    insert into source_private.member_policies(workspace,site,version,policy,retired)
      values(ws,website,coalesce(current_policy.version,0)+1,rules,coalesce(current_policy.retired,'{}')||removed)
      on conflict(workspace,site) do update set version=excluded.version,policy=excluded.policy,retired=excluded.retired
      returning version into saved;
    update source_private.member_assignments a set
      roles=array(select k from unnest(a.roles) k where k=any(assignable)),version=a.version+1
      where a.workspace=ws and a.site=website and not a.roles <@ assignable;
    insert into source_private.member_changes(workspace,site,actor,policy_version) values(ws,website,actor_id,saved);
    return jsonb_build_object('version',saved,'policy',rules);
  end if;

  assignable := array(select r->>'id' from jsonb_array_elements(rules->'roles') r where r->'assignable'='true');
  if operation='list' then
    if rules is null then
      return '{"configured":false,"policyVersion":0,"members":[],"roles":[],"roleLabels":{}}';
    end if;
    execute format('select coalesce(jsonb_agg(jsonb_build_object(
      ''id'',i.id,''name'',coalesce(nullif(c.name,''''),i.email),''email'',i.email,
      ''status'',case when i.disabled_at is not null then ''disabled''
        when i.password_hash is null then ''invited'' else ''active'' end,
      ''roles'',coalesce(a.roles,''{}''),''suspended'',coalesce(a.suspended,false),''version'',coalesce(a.version,0),''endsOn'',a.ends_on,
      ''effectiveRoles'',source_private.member_effective($1,$2,$3,i.id,$4,source_private.member_manual(a),
        i.disabled_at is not null or i.password_hash is null or coalesce(a.suspended,false))->''roles'')
      order by i.created_at desc, i.id),''[]'')
      from %1$I.shop_identities i join %1$I.customers c on c.id=i.customer_id
      left join source_private.member_assignments a on a.workspace=$1 and a.site=$2 and a.identity_id=i.id',shop)
      into members using ws,website,shop,rules-'resources';
    return jsonb_build_object('configured',true,'policyVersion',current_policy.version,'members',members,
      'roles',coalesce((select jsonb_agg(jsonb_build_object('id',r->'id','label',r->'label'))
        from jsonb_array_elements(rules->'roles') r where r->>'id'=any(assignable)),'[]'),
      'roleLabels',coalesce((select jsonb_object_agg(r->>'id',r->>'label') from jsonb_array_elements(rules->'roles') r),'{}'));
  end if;

  if operation in ('assign','import') then
    if current_policy.version is null or current_policy.version is distinct from (input->>'policyVersion')::bigint then
      raise sqlstate 'PT409' using message='Policy changed';
    end if;
  end if;
  -- Gives imported people their role in one step. Whoever has an assignment
  -- keeps it, so running the same file again only finishes the job.
  if operation='import' then
    saved := 0;
    for item in select * from jsonb_array_elements(input->'members') loop
      if not coalesce(item->>'role'=any(assignable),false) then
        raise sqlstate 'PT400' using message='Invalid assignment';
      end if;
      execute format('select id from %I.shop_identities where id=$1 for share',shop) into person using (item->>'id')::uuid;
      if person is null then raise sqlstate 'PT404' using message='Account missing'; end if;
      insert into source_private.member_assignments(workspace,site,identity_id,roles,suspended,version,ends_on)
        values(ws,website,person,array[item->>'role'],false,1,(item->>'endsOn')::date) on conflict do nothing;
      if found then
        saved := saved+1;
        insert into source_private.member_changes(workspace,site,actor,policy_version,identity_id,assignment_version,roles,suspended,ends_on)
          values(ws,website,actor_id,current_policy.version,person,1,array[item->>'role'],false,(item->>'endsOn')::date);
      end if;
    end loop;
    return jsonb_build_object('given',saved);
  end if;
  if operation='assign' then
    requested := array(select jsonb_array_elements_text(input->'roles'));
    if not requested <@ assignable or jsonb_typeof(input->'roles') is distinct from 'array'
       or jsonb_typeof(input->'suspended') is distinct from 'boolean' then
      raise sqlstate 'PT400' using message='Invalid assignment';
    end if;
    execute format('select id from %I.shop_identities where id=$1 for share',shop) into person using (input->>'id')::uuid;
    if person is null then raise sqlstate 'PT404' using message='Account missing'; end if;
    select version,ends_on into saved,day from source_private.member_assignments where workspace=ws and site=website and identity_id=person;
    if coalesce(saved,0) is distinct from (input->>'version')::bigint then
      raise sqlstate 'PT409' using message='Assignment changed';
    end if;
    saved := coalesce(saved,0)+1;
    -- The API from before end dates doesn't send one, and must not clear it.
    if input ? 'endsOn' then day := (input->>'endsOn')::date; end if;
    insert into source_private.member_assignments(workspace,site,identity_id,roles,suspended,version,ends_on)
      values(ws,website,person,requested,(input->>'suspended')::boolean,saved,day)
      on conflict(workspace,site,identity_id) do update set roles=excluded.roles,suspended=excluded.suspended,version=excluded.version,
        ends_on=excluded.ends_on;
    insert into source_private.member_changes(workspace,site,actor,policy_version,identity_id,assignment_version,roles,suspended,ends_on)
      values(ws,website,actor_id,current_policy.version,person,saved,requested,(input->>'suspended')::boolean,day);
    return '{"saved":true}';
  end if;
  raise sqlstate 'PT403' using message='Operation denied';
end $$;
revoke all on function public.source_members(text,text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.source_members(text,text,text,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
