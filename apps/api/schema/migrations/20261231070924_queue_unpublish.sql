-- Unpublishing waits for the next publish, like any other change. A live item
-- asked to come off keeps its published copy as 'queued_to_unpublish'. The
-- publish that follows takes it off together with everything else that waits.
-- A page from the website's code comes off through page_settings.offline.
begin;
alter table "articles" drop constraint if exists "articles_publish_status_check";
alter table "articles" add constraint "articles_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "authors" drop constraint if exists "authors_publish_status_check";
alter table "authors" add constraint "authors_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "article_categories" drop constraint if exists "article_categories_publish_status_check";
alter table "article_categories" add constraint "article_categories_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "faqs" drop constraint if exists "faqs_publish_status_check";
alter table "faqs" add constraint "faqs_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "testimonials" drop constraint if exists "testimonials_publish_status_check";
alter table "testimonials" add constraint "testimonials_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "clients" drop constraint if exists "clients_publish_status_check";
alter table "clients" add constraint "clients_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "services" drop constraint if exists "services_publish_status_check";
alter table "services" add constraint "services_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "case_studies" drop constraint if exists "case_studies_publish_status_check";
alter table "case_studies" add constraint "case_studies_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "composer_examples" drop constraint if exists "composer_examples_publish_status_check";
alter table "composer_examples" add constraint "composer_examples_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "products" drop constraint if exists "products_publish_status_check";
alter table "products" add constraint "products_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "product_categories" drop constraint if exists "product_categories_publish_status_check";
alter table "product_categories" add constraint "product_categories_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "product_reviews" drop constraint if exists "product_reviews_publish_status_check";
alter table "product_reviews" add constraint "product_reviews_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "orders" drop constraint if exists "orders_publish_status_check";
alter table "orders" add constraint "orders_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "customers" drop constraint if exists "customers_publish_status_check";
alter table "customers" add constraint "customers_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "discount_codes" drop constraint if exists "discount_codes_publish_status_check";
alter table "discount_codes" add constraint "discount_codes_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "form_submissions" drop constraint if exists "form_submissions_publish_status_check";
alter table "form_submissions" add constraint "form_submissions_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "media_library" drop constraint if exists "media_library_publish_status_check";
alter table "media_library" add constraint "media_library_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "redirect_rules" drop constraint if exists "redirect_rules_publish_status_check";
alter table "redirect_rules" add constraint "redirect_rules_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "site_settings" drop constraint if exists "site_settings_publish_status_check";
alter table "site_settings" add constraint "site_settings_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

alter table "page_settings" add column if not exists "offline" boolean;

alter table public."page_settings" add column if not exists "published_data" jsonb;
update public."page_settings" set "published_data" = jsonb_build_object('pageName', "page_name", 'pagePath', "page_path", 'metaTitle', "meta_title", 'metaDescription', "meta_description", 'canonicalUrl', "canonical_url", 'noindex', "noindex", 'offline', "offline", 'ogTitle', "og_title", 'ogDescription', "og_description", 'ogImage', "og_image", 'searchTitle', "search_title", 'searchDescription', "search_description", 'searchImage', "search_image", 'schemaMarkup', "schema_markup", 'translations', "translations") where "publish_status" = 'published' and "published_data" is null;
create or replace function public."cms_publish_page_settings"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."page_settings" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('pageName', "page_name", 'pagePath', "page_path", 'metaTitle', "meta_title", 'metaDescription', "meta_description", 'canonicalUrl', "canonical_url", 'noindex', "noindex", 'offline', "offline", 'ogTitle', "og_title", 'ogDescription', "og_description", 'ogImage', "og_image", 'searchTitle', "search_title", 'searchDescription', "search_description", 'searchImage', "search_image", 'schemaMarkup', "schema_markup", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;
revoke all on function public."cms_publish_page_settings"() from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public."cms_publish_page_settings"() from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public."cms_publish_page_settings"() from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public."cms_publish_page_settings"() to service_role;
  end if;
  if to_regprocedure('public.cms_track_withdrawal()') is not null then
    drop trigger if exists cms_track_withdrawal on public."page_settings";
    create trigger cms_track_withdrawal after update or delete on public."page_settings"
      for each row execute function public.cms_track_withdrawal();
  end if;
  if to_regprocedure('public.cms_capture_version()') is not null then
    drop trigger if exists cms_capture_version on public."page_settings";
    create trigger cms_capture_version after update or delete on public."page_settings"
      for each row execute function public.cms_capture_version();
  end if;
end $$;

alter table "page_settings" drop constraint if exists "page_settings_publish_status_check";
alter table "page_settings" add constraint "page_settings_publish_status_check" check ("publish_status" in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish', 'not_published'));

-- The promotion of every table also takes off what waits to come off.
create or replace function public."cms_publish_articles"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."articles" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('title', "title", 'slug', "slug", 'previousSlugs', "previous_slugs", 'excerpt', "excerpt", 'body', "body", 'coverImage', "cover_image", 'author', "author", 'category', "category", 'tags', "tags", 'publishedAt', "published_at", 'readingTime', "reading_time", 'featured', "featured", 'seoTitle', "seo_title", 'seoDescription', "seo_description", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

create or replace function public."cms_publish_authors"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."authors" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('name', "name", 'slug', "slug", 'role', "role", 'bio', "bio", 'avatar', "avatar", 'email', "email", 'websiteUrl', "website_url", 'xHandle', "x_handle", 'instagramHandle', "instagram_handle", 'linkedinUrl', "linkedin_url", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

create or replace function public."cms_publish_article_categories"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."article_categories" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('name', "name", 'slug', "slug", 'description', "description", 'sortOrder', "sort_order", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

create or replace function public."cms_publish_faqs"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."faqs" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('question', "question", 'answer', "answer", 'topic', "topic", 'sortOrder', "sort_order", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

create or replace function public."cms_publish_testimonials"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."testimonials" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('customerName', "customer_name", 'quote', "quote", 'customerTitle', "customer_title", 'company', "company", 'avatar', "avatar", 'rating', "rating", 'product', "product", 'featured', "featured", 'sortOrder', "sort_order", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

create or replace function public."cms_publish_clients"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."clients" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('name', "name", 'website', "website", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

create or replace function public."cms_publish_services"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."services" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('name', "name", 'description', "description", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

create or replace function public."cms_publish_case_studies"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."case_studies" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('title', "title", 'slug', "slug", 'story', "story", 'client', "client", 'services', "services", 'cover', "cover", 'films', "films", 'downloads', "downloads", 'launchedAt', "launched_at", 'duration', "duration", 'featured', "featured", 'sector', "sector", 'website', "website", 'testimonial', "testimonial", 'results', "results", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

create or replace function public."cms_publish_composer_examples"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."composer_examples" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('title', "title", 'slug', "slug", 'summary', "summary", 'body', "body", 'tags', "tags", 'format', "format", 'duration', "duration", 'publishedAt', "published_at", 'readingTime', "reading_time", 'featured', "featured", 'importedFrom', "imported_from", 'client', "client", 'services', "services", 'website', "website", 'callToAction', "call_to_action", 'coverImage', "cover_image", 'gallery', "gallery", 'launchFilm', "launch_film", 'pressKit', "press_kit", 'logo', "logo") || jsonb_build_object('testimonial', "testimonial", 'results', "results", 'schemaMarkup', "schema_markup", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

create or replace function public."cms_publish_products"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."products" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('title', "title", 'slug', "slug", 'sku', "sku", 'category', "category", 'price', "price", 'compareAtPrice', "compare_at_price", 'currency', "currency", 'inventory', "inventory", 'availability', "availability", 'shortDescription', "short_description", 'description', "description", 'images', "images", 'productVideo', "product_video", 'specSheet', "spec_sheet", 'weightGrams', "weight_grams", 'tags', "tags", 'featured', "featured", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

create or replace function public."cms_publish_product_categories"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."product_categories" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('name', "name", 'slug', "slug", 'description', "description", 'image', "image", 'sortOrder', "sort_order", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

create or replace function public."cms_publish_site_settings"()
returns bigint language sql security invoker set search_path = '' as $$
  with promoted as (
    update public."site_settings" set
      "published_data" = case when "publish_status" = 'queued_to_publish' then jsonb_build_object('siteName', "site_name", 'titleTemplate', "title_template", 'defaultMetaDescription', "default_meta_description", 'defaultOgImage', "default_og_image", 'favicon', "favicon", 'analyticsProvider', "analytics_provider", 'analyticsId', "analytics_id", 'analyticsTracking', "analytics_tracking", 'twitterHandle', "twitter_handle", 'locale', "locale", 'languages', "languages", 'languageRules', "language_rules", 'languagePicker', "language_picker", 'allowIndexing', "allow_indexing", 'allowStagingIndexing', "allow_staging_indexing", 'blockAiSearch', "block_ai_search", 'blockAiTraining', "block_ai_training", 'hideLlmsTxt', "hide_llms_txt", 'schemaMarkup', "schema_markup", 'translations', "translations") end,
      "publish_status" = case when "publish_status" = 'queued_to_publish' then 'published' else 'not_published' end
    where "publish_status" in ('queued_to_publish', 'queued_to_unpublish') returning 1
  ) select count(*) from promoted;
$$;

-- An item that waits to come off is still public.
create or replace function public.cms_track_withdrawal()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_table_name = 'redirect_rules' then
    if tg_op = 'UPDATE' and
       (old.source_path, old.target_url, old.status_code) is not distinct from
       (new.source_path, new.target_url, new.status_code) then return null; end if;
  else
    if old.published_data is null or old.publish_status not in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish') then
      return null;
    end if;
    if tg_op = 'UPDATE' and new.published_data is not null and
       new.publish_status in ('published', 'draft', 'queued_to_publish', 'queued_to_unpublish') then return null; end if;
  end if;
  update public.cms_publication set revision = gen_random_uuid() where id = 1;
  if not found then raise exception 'Missing publication marker'; end if;
  return null;
end;
$$;

-- The reviewed queue holds both kinds of change.
create or replace function public.cms_base_publish_reviewed(queues jsonb)
returns jsonb language plpgsql security invoker
set search_path = ''
set lock_timeout = '4s'
as $$
declare
  target text;
  expected jsonb;
  actual jsonb;
  affected bigint;
  total bigint := 0;
  current_revision uuid;
begin
  if jsonb_typeof(queues) is distinct from 'object' then
    raise sqlstate 'PT400' using message = 'Invalid publication queue';
  end if;

  -- Lock in a stable order. This prevents a new queued row appearing after
  -- the comparison and before the generated promotion function runs.
  for target in select jsonb_object_keys(queues) order by 1 loop
    if (target not in ('articles', 'authors', 'article_categories', 'faqs', 'testimonials', 'clients',
                       'services', 'case_studies', 'composer_examples', 'products', 'product_categories',
                       'site_settings', 'page_settings')
        and (length(target) > 42 or target !~ '^cms_extra_[a-z][a-z0-9]*(_[a-z0-9]+)*$'))
       or jsonb_typeof(queues->target) <> 'array'
       or to_regprocedure(format('public.%I()', 'cms_publish_' || target)) is null then
      raise sqlstate 'PT400' using message = 'Invalid publication collection';
    end if;
    execute format('lock table public.%I in share row exclusive mode', target);
    select jsonb_object_agg(item.id, item."modifiedAt") into expected
      from jsonb_to_recordset(queues->target) as item(id uuid, "modifiedAt" timestamptz);
    execute format(
      'select jsonb_object_agg(id, updated_at) from public.%I where publish_status in (''queued_to_publish'', ''queued_to_unpublish'')',
      target
    ) into actual;
    if expected is distinct from actual then
      raise sqlstate 'PT409' using message = 'Publication queue changed';
    end if;
  end loop;

  -- Match withdrawal-trigger lock ordering: collection before marker.
  select revision into strict current_revision from public.cms_publication where id = 1 for update;
  for target in select jsonb_object_keys(queues) order by 1 loop
    if jsonb_array_length(queues->target) = 0 then continue; end if;
    execute format('select public.%I()', 'cms_publish_' || target) into affected;
    if affected is distinct from jsonb_array_length(queues->target) then
      raise sqlstate 'PT409' using message = 'Publication queue changed';
    end if;
    total := total + affected;
  end loop;
  if total > 0 then
    update public.cms_publication set revision = gen_random_uuid() where id = 1 returning revision into strict current_revision;
  end if;
  return jsonb_build_object('published', total, 'revision', current_revision);
end;
$$;

create or replace function public.cms_base_stage_reviewed(queues jsonb, live_revision uuid, content jsonb)
returns void language plpgsql security invoker
set search_path = ''
set lock_timeout = '4s'
as $$
declare
  target text;
  expected jsonb;
  actual jsonb;
  current_revision uuid;
begin
  if jsonb_typeof(queues) is distinct from 'object' then
    raise sqlstate 'PT400' using message = 'Invalid staging queue';
  end if;
  for target in select jsonb_object_keys(queues) order by 1 loop
    if length(target) > 42 or target !~ '^[a-z][a-z0-9_]*$'
       or jsonb_typeof(queues->target) <> 'array'
       or to_regprocedure(format('public.%I()', 'cms_publish_' || target)) is null then
      raise sqlstate 'PT400' using message = 'Invalid staging collection';
    end if;
    execute format('lock table public.%I in share mode', target);
    select jsonb_object_agg(item.id, item."modifiedAt") into expected
      from jsonb_to_recordset(queues->target) as item(id uuid, "modifiedAt" timestamptz);
    execute format(
      'select jsonb_object_agg(id, updated_at) from public.%I where publish_status in (''queued_to_publish'', ''queued_to_unpublish'')',
      target
    ) into actual;
    if expected is distinct from actual then
      raise sqlstate 'PT409' using message = 'Staging queue changed';
    end if;
  end loop;
  -- Withdrawals, redirect edits and live promotions rotate this marker.
  select revision into strict current_revision from public.cms_publication where id = 1 for share;
  if current_revision is distinct from live_revision then
    raise sqlstate 'PT409' using message = 'Published content changed';
  end if;
  insert into public.cms_staging_content (id, snapshot) values (1, content)
    on conflict (id) do update set snapshot = excluded.snapshot;
end;
$$;

create or replace function public.cms_apply_selection(
  queues jsonb, live_revision uuid, columns_by_table jsonb default null, content jsonb default null
) returns jsonb language plpgsql security invoker
set search_path = ''
set lock_timeout = '4s'
as $$
declare
  target text;
  matched bigint;
  affected bigint;
  total bigint := 0;
  current_revision uuid;
  projection text;
begin
  if jsonb_typeof(queues) is distinct from 'object' or queues = '{}'::jsonb
     or (columns_by_table is null) = (content is null) then
    raise sqlstate 'PT400' using message = 'Invalid publication selection';
  end if;
  if to_regprocedure('public.cms_check_schedules(text,jsonb)') is not null then
    perform public.cms_check_schedules(case when content is null then 'production' else 'staging' end, queues);
  end if;

  -- Same lock order as full publication. No other record is promoted, even
  -- if another editor added it to the queue before this transaction began.
  for target in select jsonb_object_keys(queues) order by 1 loop
    if (target not in ('articles', 'authors', 'article_categories', 'faqs', 'testimonials', 'clients',
                       'services', 'case_studies', 'composer_examples', 'products', 'product_categories',
                       'site_settings', 'page_settings')
        and (length(target) > 42 or target !~ '^cms_extra_[a-z][a-z0-9]*(_[a-z0-9]+)*$'))
       or jsonb_typeof(queues->target) <> 'array' or queues->target = '[]'::jsonb
       or to_regprocedure(format('public.%I()', 'cms_publish_' || target)) is null then
      raise sqlstate 'PT400' using message = 'Invalid publication collection';
    end if;
    execute format('lock table public.%I in share row exclusive mode', target);
    execute format(
      'select count(distinct saved.id) from public.%I saved
         join jsonb_to_recordset($1) as item(id uuid, "modifiedAt" timestamptz)
         on saved.id = item.id and saved.updated_at = item."modifiedAt"
         where saved.publish_status in (''draft'', ''queued_to_publish'', ''queued_to_unpublish'')',
      target
    ) into matched using queues->target;
    if matched <> jsonb_array_length(queues->target) then
      raise sqlstate 'PT409' using message = 'The selected items changed';
    end if;
    total := total + matched;
  end loop;

  -- Any promotion, withdrawal, or redirect change since our dependency
  -- checks invalidates the overlay, for either destination.
  select revision into strict current_revision from public.cms_publication where id = 1 for update;
  if current_revision is distinct from live_revision then
    raise sqlstate 'PT409' using message = 'Published content changed';
  end if;
  if content is not null then
    insert into public.cms_staging_content (id, snapshot) values (1, content)
      on conflict (id) do update set snapshot = excluded.snapshot;
    return jsonb_build_object('published', total, 'revision', content->>'revision');
  end if;

  for target in select jsonb_object_keys(queues) order by 1 loop
    -- Match generated cms_publish_* projections, including extension columns.
    select string_agg(format('%L, %I', key, value), ', ') into projection
      from jsonb_each_text(columns_by_table->target);
    if projection is null then raise sqlstate 'PT400' using message = 'Missing publication fields'; end if;
    execute format(
      'update public.%I set
           published_data = case when publish_status = ''queued_to_unpublish'' then null else jsonb_build_object(%s) end,
           publish_status = case when publish_status = ''queued_to_unpublish'' then ''not_published'' else ''published'' end
         where id in (select item.id from jsonb_to_recordset($1) as item(id uuid))',
      target, projection
    ) using queues->target;
    get diagnostics affected = row_count;
    if affected <> jsonb_array_length(queues->target) then
      raise sqlstate 'PT409' using message = 'The selected items changed';
    end if;
  end loop;
  update public.cms_publication set revision = gen_random_uuid() where id = 1 returning revision into strict current_revision;
  return jsonb_build_object('published', total, 'revision', current_revision);
end;
$$;

create or replace function public.cms_reserve_schedule()
returns trigger language plpgsql security invoker set search_path = '' set lock_timeout = '4s' as $$
declare
  tab text;
  matches bigint;
  total bigint := 0;
begin
  if not exists(select 1 from public.cms_publication_clock
    where site = new.site and checked_at >= now() - interval '5 minutes') then
    raise sqlstate 'PT503' using message = 'No recent scheduler heartbeat';
  end if;
  if new.scheduled_at <= now() then
    raise sqlstate 'PT400' using message = 'Schedule must be in the future';
  end if;
  begin
    perform public.cms_check_schedules(new.target, new.queues);
  exception when sqlstate 'PT423' then
    raise sqlstate 'PT409' using message = 'Already scheduled';
  end;
  if (select count(*) from public.cms_publication_schedules
      where site = new.site and target = new.target and status = 'scheduled') >= 250 then
    raise sqlstate 'PT409' using message = 'Too many pending schedules';
  end if;

  -- The editor may have changed the item, or a publication may have won
  -- the race for the lock, since the API reviewed the proposed selection.
  for tab in select jsonb_object_keys(new.queues) order by 1 loop
    if length(tab) > 42 or tab !~ '^[a-z][a-z0-9_]*$' or
       to_regprocedure(format('public.%I()', 'cms_publish_' || tab)) is null then
      raise sqlstate 'PT400' using message = 'Invalid collection';
    end if;
    execute format(
      'select count(*) from public.%I c join jsonb_to_recordset($1) as i(id uuid, "modifiedAt" timestamptz)
       on c.id = i.id and c.updated_at = i."modifiedAt" where c.publish_status in (''draft'',''queued_to_publish'',''queued_to_unpublish'')', tab
    ) into matches using new.queues->tab;
    total := total + matches;
  end loop;
  if total <> jsonb_array_length(new.reviewed) then
    raise sqlstate 'PT409' using message = 'Saved versions changed';
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
commit;
