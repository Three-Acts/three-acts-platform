-- A publish changes the content first, because the website is built from it. Until
-- that build is live, `publication` keeps what the publish replaced, so the items
-- still show as queued and a failed build puts everything back.
begin;
alter table source_private.sites add column if not exists publication jsonb;

create or replace function public.source_cms(
  ws text, website text, actor_id text, session_nonce text, operation text, input jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  scope source_private.sites%rowtype;
  item jsonb; result jsonb; new_revision uuid; published timestamptz; waiting jsonb;
begin
  if operation='commit' then
    select * into scope from source_private.sites where workspace=ws and slug=website and active for update;
  else
    select * into scope from source_private.sites where workspace=ws and slug=website and active;
  end if;
  if not found or not exists (select from source_private.projects p
    where p.workspace=ws and p.key=scope.project and p.active) then
    raise sqlstate 'PT404' using message='Site unavailable';
  end if;
  if actor_id is not null and not exists (
    select from source_private.people p
    left join source_private.members m on m.person=p.id and m.workspace=ws
    where p.id=actor_id and p.session_version is not distinct from session_nonce and (
      p.agency_role in ('owner','admin') or not m.restricted or
      exists(select from source_private.project_access a where a.workspace=ws and a.person=p.id and a.project=scope.project) or
      exists(select from source_private.site_access a where a.workspace=ws and a.person=p.id and a.site=website)
    )
  ) then raise sqlstate 'PT403' using message='Access denied'; end if;
  if operation='revision' then return to_jsonb(scope.revision); end if;
  if scope.collections is distinct from input->'collections' then
    raise sqlstate 'PT409' using message='Collection definitions changed';
  end if;
  -- Website builds read one public collection page at a time. Older
  -- clients and editorial operations keep the coherent full read below.
  if operation='read' and actor_id is null and input ? 'pageCollection' then
    with live as not materialized (
      select r.id, r.payload from source_private.records r
      where r.workspace=ws and r.site=website and r.collection=input->>'pageCollection'
        and jsonb_typeof(r.payload->'liveValues')='object'
        and r.payload->>'publishStatus' in ('draft','queued_to_publish','queued_to_unpublish','published')
    ), page as (
      select id,payload from live
      order by (payload->>'createdAt')::timestamptz desc, id collate "C"
      limit least(500,(input->>'limit')::int) offset (input->>'offset')::bigint
    )
    select jsonb_build_object('total',(select count(*) from live),'page',coalesce(jsonb_agg(
      jsonb_build_object('id',id,'publishStatus','published','createdAt',payload->'createdAt',
        'modifiedAt',payload->'modifiedAt','values',payload->'liveValues')
      order by (payload->>'createdAt')::timestamptz desc, id collate "C"),'[]'::jsonb))
    into result from page;
    return result;
  end if;
  if operation='read' then
    -- Even a public request made by a signed-in browser sees only live values.
    select coalesce(jsonb_object_agg(c.collection,c.rows),'{}'::jsonb) into result
    from (
      select r.collection,jsonb_agg(case
        when actor_id is not null then r.payload
        when r.collection='redirect-rules' then r.payload - 'briefData'
        else jsonb_build_object('id',r.id,'publishStatus','published',
          'createdAt',r.payload->'createdAt','modifiedAt',r.payload->'modifiedAt',
          'values',r.payload->'liveValues','liveValues',r.payload->'liveValues') end
        order by r.id) as rows
      from source_private.records r where r.workspace=ws and r.site=website and
        (actor_id is not null or r.collection='redirect-rules' or
         (jsonb_typeof(r.payload->'liveValues')='object' and r.payload->>'publishStatus' in ('draft','queued_to_publish','queued_to_unpublish','published')))
      group by r.collection
    ) c;
    return jsonb_build_object('records',result,'generation',scope.generation,'revision',scope.revision,
      'deletions',case when actor_id is null then '[]'::jsonb else scope.deletions end,
      'publication',case when actor_id is null then null else scope.publication end);
  end if;
  if operation is distinct from 'commit' or actor_id is null then
    raise sqlstate 'PT403' using message='Access denied';
  end if;
  if scope.generation is distinct from (input->>'generation')::bigint then
    raise sqlstate 'PT409' using message='Site changed during review';
  end if;
  for item in select value from jsonb_array_elements(input->'remove') loop
    delete from source_private.records where workspace=ws and site=website
      and collection=item->>'collection' and id=item->>'id';
  end loop;
  insert into source_private.records(workspace,site,collection,id,payload)
    select ws,website,x->>'collection',x#>>'{record,id}',x->'record'
    from jsonb_array_elements(input->'put') x
    on conflict (workspace,site,collection,id) do update set payload=excluded.payload;
  new_revision:=scope.revision;
  -- An API from before this file doesn't send a publication, and leaves one that waits alone.
  waiting:=case when input ? 'publication' then nullif(input->'publication','null'::jsonb) else scope.publication end;
  if (input->>'undo')::boolean then
    if scope.publication is null or (input->>'publish')::boolean then
      raise sqlstate 'PT409' using message='Published content changed';
    end if;
    -- The website still shows the version before this one. Give it its own revision
    -- back, unless something else changed what is live in the meantime.
    new_revision:=case when scope.revision=(scope.publication->>'revision')::uuid
      then (scope.publication->>'previous')::uuid else gen_random_uuid() end;
    delete from source_private.checkpoints where workspace=ws and site=website
      and revision=(scope.publication->>'revision')::uuid;
    waiting:=null;
  end if;
  if (input->>'publish')::boolean then
    new_revision:=gen_random_uuid();
    insert into source_private.checkpoints(workspace,site,revision,actor,event,restored_from,collections,records)
      select ws,website,new_revision,actor_id,coalesce(input->>'event','production'),
        (select c.published_at from source_private.checkpoints c
          where c.workspace=ws and c.site=website and c.revision=(input->>'restoredFrom')::uuid),
        scope.collections,coalesce(jsonb_agg(jsonb_build_object(
        'collection',r.collection,'id',r.id,'values',case when r.collection='redirect-rules'
        then r.payload->'values' else r.payload->'liveValues' end)),'[]'::jsonb)
      from source_private.records r where r.workspace=ws and r.site=website
        and (r.collection='redirect-rules' or jsonb_typeof(r.payload->'liveValues')='object')
      returning published_at into published;
    if input ? 'publication' and waiting is not null then
      waiting:=waiting || jsonb_build_object('revision',new_revision,'previous',scope.revision);
    end if;
  end if;
  update source_private.sites set generation=generation+1,revision=new_revision,deletions=input->'deletions',publication=waiting
    where workspace=ws and slug=website;
  return jsonb_build_object('generation',scope.generation+1,'revision',new_revision,'publishedAt',published,'publication',waiting);
end $$;

revoke all on function public.source_cms(text,text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.source_cms(text,text,text,text,text,jsonb) to service_role;

-- What a publish is about to replace in the shop. Takes the locks that the publish takes next, in the same order.
create or replace function source_private.shop_rows_before(shop text, queues jsonb) returns jsonb
language plpgsql security definer set search_path='' set lock_timeout='4s' as $$
declare target text; found_rows jsonb; result jsonb := '[]';
begin
  for target in select k from jsonb_object_keys(queues) k where k in ('products','product_categories') order by 1 loop
    execute format('lock table %I.%I in share row exclusive mode',shop,target);
    execute format('select coalesce(jsonb_agg(jsonb_build_object(''table'',%L,''id'',t.id,''status'',t.publish_status,''data'',t.published_data)),''[]'')
      from %I.%I t where t.id in (select (x->>''id'')::uuid from jsonb_array_elements($1) x)',target,shop,target) into found_rows using queues->target;
    result := result || found_rows;
  end loop;
  return result;
end $$;
revoke all on function source_private.shop_rows_before(text,jsonb) from public,anon,authenticated,service_role;

-- Puts the shop and the content back together. Only saved rows are used, never values from the request.
create or replace function source_private.undo_shop_publication(
  ws text, website text, actor_id text, session_nonce text, shop text, input jsonb
) returns jsonb language plpgsql security definer set search_path='' set lock_timeout='4s' as $$
declare target text; held jsonb; saved jsonb;
begin
  select coalesce(publication->'shop','[]') into strict held from source_private.sites where workspace=ws and slug=website;
  perform set_config('search_path',shop,true);
  foreach target in array array['product_categories','products'] loop
    execute format('lock table %I.%I in share row exclusive mode',shop,target);
  end loop;
  execute format('select from %I.cms_publication where id=1 for update',shop);
  -- Another request may have settled this publication while this one waited.
  if (select coalesce(publication->'shop','[]') from source_private.sites where workspace=ws and slug=website for update) is distinct from held then
    raise sqlstate 'PT409' using message='Published content changed';
  end if;
  foreach target in array array['product_categories','products'] loop
    -- A sale since then stays counted, and an edit since then stays as it was saved.
    execute format('update %I.%I t set
        published_data=case when jsonb_typeof(h.item->''data'')=''object'' then (h.item->''data'') || coalesce(
          (select jsonb_object_agg(key,value) from jsonb_each(t.published_data) where key in (''inventory'',''availability'') and h.item->''data'' ? key),''{}'') end,
        publish_status=case
          when t.publish_status in (''published'',''not_published'') then h.item->>''status''
          when t.publish_status=''queued_to_unpublish'' and jsonb_typeof(h.item->''data'')<>''object'' then ''not_published''
          else t.publish_status end
      from jsonb_array_elements($1) h(item) where h.item->>''table''=%L and t.id=(h.item->>''id'')::uuid',shop,target,target) using held;
  end loop;
  saved := public.source_cms(ws,website,actor_id,session_nonce,'commit',jsonb_build_object(
    'generation',input->'generation','collections',input->'collections','put',input->'put','remove',input->'remove',
    'deletions',input->'deletions','publish',false,'undo',true));
  execute format('update %I.cms_publication set revision=$1 where id=1',shop) using (saved->>'revision')::uuid;
  return saved;
end $$;
revoke all on function source_private.undo_shop_publication(text,text,text,text,text,jsonb) from public,anon,authenticated,service_role;

create or replace function public.source_shop_publish(ws text, website text, actor_id text, session_nonce text,
  operation text, input jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  shop text; marker uuid; live uuid; saved jsonb; outcome jsonb := '{}'; held jsonb := '[]';
  queues jsonb := coalesce(input->'queues','{}'); selected boolean := coalesce((input->>'selected')::boolean,false);
begin
  if actor_id is null then raise sqlstate 'PT403' using message='Editor required'; end if;
  if operation is null or operation not in ('publish','stage','undo') then raise sqlstate 'PT403' using message='Operation denied'; end if;
  shop := source_private.shop_schema(ws,website,actor_id,session_nonce);
  if exists (select from jsonb_object_keys(queues) k where k not in ('products','product_categories')) then
    raise sqlstate 'PT400' using message='Invalid publication collection';
  end if;
  perform set_config('search_path',shop,true);
  execute format('select revision from %I.cms_publication where id=1',shop) into strict marker;

  if operation='undo' then
    return source_private.undo_shop_publication(ws,website,actor_id,session_nonce,shop,input);
  end if;
  if operation='publish' and jsonb_typeof(input->'publication')='object' then
    held := source_private.shop_rows_before(shop,queues);
  end if;

  if operation='stage' then
    -- The website's snapshot is saved below. The shop only confirms its queue.
    saved := jsonb_build_object('site',ws || '/' || website,'revision',input#>'{snapshot,revision}','collections','{}'::jsonb,'redirects','[]'::jsonb);
    if not selected and queues<>'{}'::jsonb then
      execute format('select %I.cms_stage_reviewed($1,$2,$3)',shop) using queues,marker,saved;
    elsif queues<>'{}'::jsonb then
      execute format('select %I.cms_apply_selection($1,$2,null,$3)',shop) using queues,marker,saved;
    end if;
  elsif not selected and queues<>'{}'::jsonb then
    execute format('select %I.cms_publish_reviewed_at($1,$2)',shop) into outcome using queues,marker;
  elsif queues<>'{}'::jsonb then
    execute format('select %I.cms_apply_selection($1,$2,$3,null)',shop) into outcome using queues,marker,input->'columns';
  else
    -- The functions above lock the marker after their tables. With no products
    -- to publish, lock it here so the website is never locked first.
    execute format('select from %I.cms_publication where id=1 for update',shop);
  end if;

  select revision into strict live from source_private.sites where workspace=ws and slug=website for update;
  if live is distinct from (input->>'liveRevision')::uuid then
    raise sqlstate 'PT409' using message='Published content changed';
  end if;
  if operation='stage' then
    return public.source_staging(ws,website,actor_id,session_nonce,'stage',
      jsonb_build_object('generation',input->'generation','collections',input->'collections','snapshot',input->'snapshot'));
  end if;
  saved := public.source_cms(ws,website,actor_id,session_nonce,'commit',case when jsonb_typeof(input->'publication')='object'
    then jsonb_build_object('publication',input->'publication' || jsonb_build_object('shop',held)) else '{}'::jsonb end || jsonb_build_object(
    'generation',input->'generation','collections',input->'collections','put',input->'put','remove',input->'remove',
    'deletions',input->'deletions','publish',true,'event',input->'event','restoredFrom',input->'restoredFrom'));
  execute format('update %I.cms_publication set revision=$1 where id=1',shop) using (saved->>'revision')::uuid;
  return saved || jsonb_build_object('published',coalesce((outcome->>'published')::bigint,0));
end $$;
revoke all on function public.source_shop_publish(text,text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.source_shop_publish(text,text,text,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
