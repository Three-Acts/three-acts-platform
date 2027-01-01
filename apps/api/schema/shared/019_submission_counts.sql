-- Counts of form submissions for the analytics reports, and "Mark as spam".
-- Neither adds a column or changes a stored row by itself. Safe to run again.
begin;
-- One number for each day, form and reason. No answer, name or address leaves the table.
create or replace function public.source_submission_counts(ws text, website text, actor_id text, session_nonce text,
  first_day date, last_day date, zone text) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if actor_id is null then raise sqlstate 'PT403' using message='Editor required'; end if;
  perform public.source_cms(ws,website,actor_id,session_nonce,'revision','{}');
  with received as (
    -- Past 32 undefined names the database files a form under Other forms. Its own name is what the website reports.
    select coalesce(nullif(payload#>>'{values,originalForm}',''),form) as form, payload->'values' as v,
      case when payload#>>'{values,submittedAt}' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d' then payload#>>'{values,submittedAt}' else created_at end as at
    -- Nothing is sent after it was stored, so older rows needn't be read. Two days cover every zone.
    from source_private.form_submissions where workspace=ws and site=website and created_at >= (first_day - 2)::text
  ), counted as (
    select form, (at::timestamptz at time zone zone)::date as day, coalesce(v->>'spam','')='yes' as spam, coalesce(v->>'analytics','') as analytics
    -- A booking added at the desk never came through the website.
    from received where v->>'analytics' is distinct from 'desk'
  ), days as (
    select day, form, spam, analytics, count(*) as n from counted
    where day between first_day and last_day group by day, form, spam, analytics
  )
  select coalesce(jsonb_agg(jsonb_build_object('day',day,'form',form,'spam',spam,'analytics',analytics,'count',n)
    order by day,form,spam,analytics),'[]') into result from days;
  return result;
end $$;
revoke all on function public.source_submission_counts(text,text,text,text,date,date,text) from public,anon,authenticated;
grant execute on function public.source_submission_counts(text,text,text,text,date,date,text) to service_role;

-- The counterpart of source_form_not_spam in 018. A booking that stands holds a time, so it is cancelled instead.
create or replace function public.source_form_spam(ws text, website text, actor_id text, session_nonce text,
  submission text) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  -- The API checks who may read submissions. This checks their site access again, as source_forms does.
  if actor_id is null then raise sqlstate 'PT403' using message='Editor required'; end if;
  perform public.source_cms(ws,website,actor_id,session_nonce,'revision','{}');
  update source_private.form_submissions set payload=payload || jsonb_build_object(
    'values',payload->'values' || '{"spam":"yes","unread":""}'::jsonb,
    'modifiedAt',to_char(greatest(clock_timestamp(),(payload->>'modifiedAt')::timestamptz + interval '1 millisecond')
      at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    where workspace=ws and site=website and id=submission and payload#>>'{values,spam}' is distinct from 'yes'
      and (coalesce(payload#>>'{values,booking}','')='' or (payload#>>'{values,booking}')::jsonb->>'status'='cancelled');
  select jsonb_build_object('records',coalesce(jsonb_agg(payload),'[]')) into result
    from source_private.form_submissions where workspace=ws and site=website and id=submission;
  return result;
end $$;
revoke all on function public.source_form_spam(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.source_form_spam(text,text,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
