-- "Not spam" for a message whose hidden field was filled in. The API stores it
-- with `spam` set to "yes" among its values. Storing and reading those needs
-- nothing here. Safe to run again.
begin;
create or replace function public.source_form_not_spam(ws text, website text, actor_id text, session_nonce text,
  submission text) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  -- The API checks who may read submissions. This checks their site access again, as source_forms does.
  if actor_id is null then raise sqlstate 'PT403' using message='Editor required'; end if;
  perform public.source_cms(ws,website,actor_id,session_nonce,'revision','{}');
  update source_private.form_submissions set payload=payload || jsonb_build_object(
    'values',payload->'values' || '{"spam":""}'::jsonb,
    'modifiedAt',to_char(greatest(clock_timestamp(),(payload->>'modifiedAt')::timestamptz + interval '1 millisecond')
      at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    where workspace=ws and site=website and id=submission and payload#>>'{values,spam}'='yes';
  select jsonb_build_object('records',coalesce(jsonb_agg(payload),'[]')) into result
    from source_private.form_submissions where workspace=ws and site=website and id=submission;
  return result;
end $$;
revoke all on function public.source_form_not_spam(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.source_form_not_spam(text,text,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
