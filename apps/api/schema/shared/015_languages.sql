-- Whether visitors are tracked is now one choice. A website whose tracking was
-- paused stays that way. The old value is kept for the API that is still live.
begin;
-- A save that read the settings before this ran has to read them again.
update source_private.sites s set generation = generation + 1
where exists (
  select from source_private.records r where r.workspace = s.workspace and r.site = s.slug and r.collection = 'site-settings'
    and (r.payload->'values'->>'analyticsPaused' = 'true' and not r.payload->'values' ? 'analyticsTracking'
      or r.payload->'liveValues'->>'analyticsPaused' = 'true' and not r.payload->'liveValues' ? 'analyticsTracking'));
update source_private.records set payload = jsonb_set(payload, '{values,analyticsTracking}', '"off"')
where collection = 'site-settings' and payload->'values'->>'analyticsPaused' = 'true'
  and not payload->'values' ? 'analyticsTracking';
update source_private.records set payload = jsonb_set(payload, '{liveValues,analyticsTracking}', '"off"')
where collection = 'site-settings' and payload->'liveValues'->>'analyticsPaused' = 'true'
  and not payload->'liveValues' ? 'analyticsTracking';
commit;
