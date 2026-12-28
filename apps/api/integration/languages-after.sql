do $$
declare
  question public.faqs;
  settings public.site_settings;
begin
  if (select count(*) from public.faqs) <> 10 or exists (
    select from public.faqs where language <> '' and (publish_status <> 'not_published' or published_data is not null)) then
    raise exception 'The old translations must be kept, but not live'; end if;

  select * into question from public.faqs where id = '00000000-0000-4000-8000-000000000001';
  if question.publish_status <> 'published' or question.translations::jsonb <>
      '{"fr":{"question":"Quand ?","answer":"Aujourd''hui"},"de":{"question":"Wann?","answer":"Heute"}}'
    or question.published_data->>'translations' <> question.translations or question.published_data->>'question' <> 'When?' then
    raise exception 'Live translations were not moved: %', question; end if;

  select * into question from public.faqs where id = '00000000-0000-4000-8000-000000000002';
  if question.publish_status <> 'draft' or not question.translations::jsonb ? 'de'
    or (question.published_data->>'translations')::jsonb <> '{"fr":{"question":"Où ?","answer":"Ici"}}' then
    raise exception 'A draft translation must not go live: %', question; end if;

  select * into question from public.faqs where id = '00000000-0000-4000-8000-000000000003';
  if question.publish_status <> 'published' or question.translations is not null then
    raise exception 'A withdrawn translation must stay withdrawn: %', question; end if;

  select * into question from public.faqs where id = '00000000-0000-4000-8000-000000000004';
  if question.publish_status <> 'draft' or question.published_data is not null then
    raise exception 'A queued translation needs a new review: %', question; end if;

  select * into settings from public.site_settings;
  if settings.languages <> 'fr, de' or settings.analytics_tracking is not null
    or settings.published_data->>'languages' <> 'fr, de' or settings.published_data->>'analyticsTracking' <> 'off' then
    raise exception 'Settings were not carried over: %', settings; end if;

  update public.faqs set publish_status = 'queued_to_publish' where id = '00000000-0000-4000-8000-000000000002';
  perform public.cms_publish_faqs();
  if not exists (select from public.faqs where id = '00000000-0000-4000-8000-000000000002'
      and (published_data->>'translations')::jsonb ? 'de') then
    raise exception 'Publishing must include translations'; end if;
end $$;
delete from public.faqs;
delete from public.site_settings;
