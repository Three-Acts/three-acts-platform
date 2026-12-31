-- Submissions that still have to be mentioned in an email: the ones past the
-- site's limit for separate emails, and the ones whose own email failed. A row
-- holds who to tell. The answers stay in the submission and are read when the
-- email is written, so a deleted one is never sent. Safe to run again.
begin;
create table if not exists source_private.form_emails (
  workspace text not null, site text not null, submission text not null,
  recipient text not null check (octet_length(recipient)<=320),
  due timestamptz not null, attempts int not null default 0, lease uuid,
  primary key (workspace,site,submission,recipient),
  foreign key (workspace,site,submission) references source_private.form_submissions(workspace,site,id) on delete cascade
);
create index if not exists form_emails_due on source_private.form_emails(workspace,site,due);
alter table source_private.form_emails enable row level security;
revoke all on source_private.form_emails from public,anon,authenticated,service_role;

-- Only for the API's own work after a stored submission. There is no actor.
create or replace function public.source_form_emails(ws text, website text, operation text, input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result jsonb; moment timestamptz; opened boolean; changed int;
  holder uuid := (input->>'lease')::uuid;
begin
  perform public.source_cms(ws,website,null,null,'revision','{}');
  perform pg_advisory_xact_lock(hashtextextended('source-form-emails/' || ws || '/' || website, 0));

  if operation='hold' then
    -- Everyone who comes while the first one waits goes out with them.
    select min(due) into moment from source_private.form_emails
      where workspace=ws and site=website and attempts=0 and due>now();
    opened := moment is null;
    moment := coalesce(moment, now()+make_interval(secs=>(input->>'seconds')::int));
    insert into source_private.form_emails(workspace,site,submission,recipient,due)
      select ws,website,input->>'id',value,moment from jsonb_array_elements_text(input->'recipients')
      on conflict do nothing;
    return jsonb_build_object('opened',opened);

  elsif operation='claim' then
    delete from source_private.form_emails e using source_private.form_submissions s
      where e.workspace=ws and e.site=website and s.workspace=ws and s.site=website and s.id=e.submission
        and (e.attempts>=20 or s.payload#>>'{values,spam}'='yes');
    -- A sender that stops halfway loses its lease after five minutes.
    with next as (
      select e.submission from source_private.form_emails e
        join source_private.form_submissions s on s.workspace=ws and s.site=website and s.id=e.submission
        where e.workspace=ws and e.site=website and e.due<=now()
        group by e.submission, s.created_at order by s.created_at, e.submission limit (input->>'limit')::int
    ), claimed as (
      update source_private.form_emails e set lease=holder, due=now()+interval '5 minutes', attempts=attempts+1
        from next where e.workspace=ws and e.site=website and e.submission=next.submission and e.due<=now()
        returning e.submission, e.recipient
    ), people as (
      select submission, jsonb_agg(recipient order by recipient) as recipients from claimed group by submission
    )
    select coalesce(jsonb_agg(jsonb_build_object('record',s.payload,'recipients',p.recipients) order by s.created_at,s.id),'[]')
      into result from people p
      join source_private.form_submissions s on s.workspace=ws and s.site=website and s.id=p.submission;
    return result;

  elsif operation='sent' then
    delete from source_private.form_emails where workspace=ws and site=website and lease=holder
      and recipient=input->>'recipient' and input->'submissions' ? submission;
    get diagnostics changed = row_count;
    return to_jsonb(changed);

  elsif operation='release' then
    -- What is left couldn't be sent. The attempts go on for two days, because an email plan's
    -- daily limit starts again the next day. After the thirteenth it is only in the inbox.
    delete from source_private.form_emails where workspace=ws and site=website and lease=holder and attempts>=13;
    get diagnostics changed = row_count;
    update source_private.form_emails set lease=null, due=now()+make_interval(mins=>coalesce((array[1,5,15,60])[attempts],360))
      where workspace=ws and site=website and lease=holder;
    return to_jsonb(changed);
  end if;
  raise sqlstate 'PT403' using message='Operation denied';
end $$;
revoke all on function public.source_form_emails(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.source_form_emails(text,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
