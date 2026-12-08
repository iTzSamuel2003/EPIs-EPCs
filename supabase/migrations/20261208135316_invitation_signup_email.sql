grant select (email, token_hash, accepted_at, revoked_at, expires_at)
  on table public.organization_invitations to anon;

drop policy if exists organization_invitation_signup_email_by_token
  on public.organization_invitations;
create policy organization_invitation_signup_email_by_token
  on public.organization_invitations
  for select
  to anon
  using (
    token_hash = nullif(pg_catalog.current_setting('app.epcs_invitation_token_hash', true), '')
    and accepted_at is null
    and revoked_at is null
    and expires_at > pg_catalog.now()
  );

create or replace function public.get_organization_invitation_signup_email(p_token text)
returns text
language plpgsql
volatile
security invoker
set search_path = ''
as $function$
declare
  v_token_hash text;
  v_email text;
begin
  if coalesce(p_token, '') !~ '^[0-9a-fA-F]{32,128}$' then
    return null;
  end if;

  v_token_hash := pg_catalog.encode(extensions.digest(p_token, 'sha256'), 'hex');
  perform pg_catalog.set_config('app.epcs_invitation_token_hash', v_token_hash, true);

  select invitation.email into v_email
  from public.organization_invitations as invitation
  where invitation.token_hash = v_token_hash
  limit 1;

  return v_email;
end;
$function$;

revoke all on function public.get_organization_invitation_signup_email(text) from public, anon, authenticated;
grant execute on function public.get_organization_invitation_signup_email(text) to anon;