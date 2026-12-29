-- Every state a translated question could be in under the FAQ pilot.
insert into public.faqs (id, question, answer, publish_status) values
  ('00000000-0000-4000-8000-000000000001', 'When?', 'Today', 'published'),
  ('00000000-0000-4000-8000-000000000002', 'Where?', 'Here', 'published'),
  ('00000000-0000-4000-8000-000000000003', 'Why?', 'Because', 'published'),
  ('00000000-0000-4000-8000-000000000004', 'How?', 'Slowly', 'queued_to_publish');
insert into public.faqs (question, answer, translation_of, language, publish_status) values
  ('Quand ?', 'Aujourd''hui', '00000000-0000-4000-8000-000000000001', 'fr', 'published'),
  ('Wann?', 'Heute', '00000000-0000-4000-8000-000000000001', 'de', 'published'),
  ('Où ?', 'Ici', '00000000-0000-4000-8000-000000000002', 'fr', 'published'),
  ('Wo?', 'Hier', '00000000-0000-4000-8000-000000000002', 'de', 'draft'),
  ('Pourquoi ?', 'Parce que', '00000000-0000-4000-8000-000000000003', 'fr', 'not_published'),
  ('Comment ?', 'Lentement', '00000000-0000-4000-8000-000000000004', 'fr', 'queued_to_publish');
update public.faqs set published_data = jsonb_build_object('question', question, 'answer', answer, 'translationOf', translation_of, 'language', language)
where publish_status = 'published';
insert into public.site_settings (site_name, faq_languages, analytics_paused, analytics_provider, analytics_id, publish_status, published_data)
values ('Fixture', 'fr, de', false, 'ga4', 'G-FIXTURE', 'published',
  '{"siteName":"Fixture","faqLanguages":"fr, de","analyticsPaused":true,"analyticsProvider":"ga4"}');
