-- How often a website's content was saved, so Source can ask every few seconds
-- whether anything changed without reading the content. Safe to run again.
begin;
create or replace function public.source_changes(ws text, website text, actor_id text, session_nonce text)
returns bigint language plpgsql security definer set search_path='' as $$
begin
  if actor_id is null then raise sqlstate 'PT403' using message='Editor required'; end if;
  perform public.source_cms(ws,website,actor_id,session_nonce,'revision','{}');
  return (select generation from source_private.sites where workspace=ws and slug=website);
end $$;
revoke all on function public.source_changes(text,text,text,text) from public,anon,authenticated;
grant execute on function public.source_changes(text,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
