-- Signing out gives the account a new session version, which ends its logins on
-- every device. The API could only read that column before.
begin;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant update (session_version) on public.shop_identities to service_role;
  end if;
end;
$$;

commit;
