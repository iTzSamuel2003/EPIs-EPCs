-- Let the Almoxarife profile inspect employees, their assigned materials,
-- and delivery terms through the same read-only path available to TST.

update public.organization_role_access as access
set page_paths = array_append(coalesce(access.page_paths, '{}'::text[]), '/employees')
where access.role::text = 'almoxarife'
  and not ('/employees' = any(coalesce(access.page_paths, '{}'::text[])));

update public.profile_access_overrides as access
set page_paths = array_append(coalesce(access.page_paths, '{}'::text[]), '/employees')
from public.profiles as profile
where access.profile_id = profile.id
  and access.organization_id = profile.organization_id
  and profile.role::text = 'almoxarife'
  and not ('/employees' = any(coalesce(access.page_paths, '{}'::text[])));

update public.organization_invitations as invitation
set page_paths = array_append(coalesce(invitation.page_paths, '{}'::text[]), '/employees')
where invitation.role::text = 'almoxarife'
  and invitation.accepted_at is null
  and invitation.revoked_at is null
  and invitation.expires_at > now()
  and not ('/employees' = any(coalesce(invitation.page_paths, '{}'::text[])));

create or replace function private.current_user_can_access_page(p_page text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_organization uuid := private.current_organization_id();
  v_role text;
  v_page_paths text[];
begin
  if v_user is null or v_organization is null or nullif(trim(p_page), '') is null then
    return false;
  end if;

  if private.current_management_session_id() is not null then
    return p_page = any(array[
      '/', '/bases', '/materials', '/employees', '/teams', '/units', '/variants',
      '/function-templates', '/entries', '/deliveries', '/returns', '/transfers',
      '/discounts', '/attendance', '/employee-history', '/asos', '/requests',
      '/stock', '/validities', '/ca', '/contract-requirements', '/tests',
      '/training-compliance', '/compliance', '/costs', '/reports', '/movements',
      '/audit', '/settings', '/help'
    ]::text[]);
  end if;

  select profile.role::text into v_role
  from public.profiles as profile
  where profile.id = v_user and profile.organization_id = v_organization;
  if not found then return false; end if;
  if p_page = '/discounts' and coalesce(v_role, '') not in ('admin', 'rh') then return false; end if;
  if p_page = '/bases' then return v_role in ('admin', 'rh'); end if;
  if v_role = 'admin' then return true; end if;

  select access.page_paths into v_page_paths
  from public.profile_access_overrides as access
  where access.profile_id = v_user and access.organization_id = v_organization;

  if v_page_paths is null then
    select access.page_paths into v_page_paths
    from public.organization_role_access as access
    where access.organization_id = v_organization and access.role::text = v_role;
  end if;

  if v_page_paths is not null then return p_page = any(v_page_paths); end if;

  return case v_role
    when 'rh' then p_page = any(array[
      '/', '/employees', '/deliveries', '/returns', '/discounts', '/attendance',
      '/employee-history', '/asos', '/requests', '/stock', '/validities',
      '/reports', '/bases', '/transfers', '/help'
    ]::text[])
    when 'tst' then p_page = any(array[
      '/', '/materials', '/entries', '/deliveries', '/returns', '/stock',
      '/validities', '/ca', '/contract-requirements', '/tests',
      '/training-compliance', '/compliance', '/costs', '/reports',
      '/movements', '/transfers', '/help'
    ]::text[])
    when 'almoxarife' then p_page = any(array[
      '/', '/materials', '/employees', '/entries', '/transfers', '/stock',
      '/validities', '/ca', '/movements', '/help'
    ]::text[])
    else false
  end;
end;
$function$;

revoke all on function private.current_user_can_access_page(text) from public, anon, authenticated;
grant execute on function private.current_user_can_access_page(text) to authenticated;

create or replace function private.get_tst_employee_directory_internal(p_employee_id uuid default null, p_search text default null)
returns table (
  id uuid,
  registration text,
  full_name text,
  job_title text,
  function_name text,
  function_classification text,
  department text,
  unit text,
  status text,
  shirt_size text,
  pants_size text,
  shoe_size text,
  helmet_size text,
  glove_size text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null
    or not private.current_user_can_access_page('/employees') then
    raise exception 'Acesso restrito à consulta de funcionários';
  end if;

  return query
  select
    employee.id,
    employee.registration,
    employee.full_name,
    employee.job_title,
    employee.function_name,
    employee.function_classification,
    employee.department,
    employee.unit,
    employee.status::text,
    profile.shirt_size,
    profile.pants_size,
    profile.shoe_size,
    profile.helmet_size,
    profile.glove_size
  from public.employees as employee
  left join public.employee_profiles as profile
    on profile.employee_id = employee.id
    and profile.organization_id = employee.organization_id
  where employee.organization_id = private.current_organization_id()
    and (p_employee_id is null or employee.id = p_employee_id)
    and (nullif(trim(p_search), '') is null or concat_ws(' ', employee.full_name, employee.registration, employee.department, employee.function_name, employee.function_classification) ilike '%' || trim(p_search) || '%')
    and private.can_access_base(employee.base_id)
  order by employee.full_name;
end;
$function$;

revoke all on function private.get_tst_employee_directory_internal(uuid, text) from public, anon, authenticated;
