do $$
begin
  if exists (select from public.site_settings where languages <> 'ja' or analytics_tracking <> 'always'
    or published_data->>'languages' <> 'ja' or published_data->>'analyticsTracking' <> 'always') then
    raise exception 'A second run must keep the chosen settings'; end if;
end $$;
