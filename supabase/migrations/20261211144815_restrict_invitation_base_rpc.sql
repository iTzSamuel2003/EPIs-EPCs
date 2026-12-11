alter function public.create_organization_invitation_with_bases(
  text, public.app_role, text[], text, uuid[]
) set schema private;

alter function private.create_organization_invitation_with_bases(
  text, public.app_role, text[], text, uuid[]
) rename to create_organization_invitation_with_bases_internal;

revoke all on function private.create_organization_invitation_with_bases_internal(
  text, public.app_role, text[], text, uuid[]
) from public, anon, service_role;
grant execute on function private.create_organization_invitation_with_bases_internal(
  text, public.app_role, text[], text, uuid[]
) to authenticated;

create or replace function public.create_organization_invitation_with_bases(
  p_email text,
  p_role public.app_role,
  p_page_paths text[],
  p_token text,
  p_base_ids uuid[]
)
returns table(invitation_id uuid, expires_at timestamptz)
language sql
security invoker
set search_path = ''
as $function$
  select *
  from private.create_organization_invitation_with_bases_internal(
    p_email, p_role, p_page_paths, p_token, p_base_ids
  );
$function$;

revoke all on function public.create_organization_invitation_with_bases(
  text, public.app_role, text[], text, uuid[]
) from public, anon, service_role;
grant execute on function public.create_organization_invitation_with_bases(
  text, public.app_role, text[], text, uuid[]
) to authenticated;
