alter table public.organization_invitations
  add column if not exists base_ids uuid[] not null default '{}'::uuid[];

comment on column public.organization_invitations.base_ids is
  'Bases operacionais atribuídas ao convite TST, aplicadas ao perfil apenas após a aceitação.';

create or replace function public.create_organization_invitation_with_bases(
  p_email text,
  p_role public.app_role,
  p_page_paths text[],
  p_token text,
  p_base_ids uuid[]
)
returns table(invitation_id uuid, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_organization_id uuid := private.current_organization_id();
  v_email text := lower(trim(coalesce(p_email, '')));
  v_invitation_id uuid;
  v_expires_at timestamptz := now() + interval '7 days';
  v_base_ids uuid[];
  v_allowed_paths text[] := array[
    '/', '/bases', '/materials', '/employees', '/teams', '/units', '/variants',
    '/function-templates', '/entries', '/deliveries', '/returns', '/transfers',
    '/discounts', '/attendance', '/employee-history', '/asos', '/requests',
    '/stock', '/validities', '/ca', '/contract-requirements', '/tests',
    '/training-compliance', '/compliance', '/costs', '/reports', '/movements',
    '/audit', '/settings', '/help'
  ];
begin
  if v_actor is null or v_organization_id is null or not private.is_current_organization_admin() then
    raise exception 'Acesso negado';
  end if;
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Informe um e-mail válido';
  end if;
  if coalesce(p_token, '') !~ '^[0-9a-f]{32,128}$' then
    raise exception 'Token de convite inválido';
  end if;
  if p_role is null or p_role::text not in ('admin', 'rh', 'tst', 'almoxarife', 'user') then
    raise exception 'Perfil de convite inválido';
  end if;
  if coalesce(array_length(p_page_paths, 1), 0) > cardinality(v_allowed_paths)
     or exists (
       select 1
       from unnest(coalesce(p_page_paths, '{}'::text[])) as requested(path)
       where not (requested.path = any(v_allowed_paths))
     ) then
    raise exception 'A lista de permissões contém páginas inválidas';
  end if;

  select coalesce(array_agg(distinct selected.id), array[]::uuid[])
    into v_base_ids
  from unnest(coalesce(p_base_ids, array[]::uuid[])) as selected(id);

  if p_role = 'tst'::public.app_role then
    if cardinality(v_base_ids) = 0 then
      raise exception 'Selecione pelo menos uma base para o acesso TST';
    end if;
    if exists (
      select 1
      from unnest(v_base_ids) as selected(id)
      left join public.organization_bases as base
        on base.id = selected.id
       and base.organization_id = v_organization_id
       and base.is_active
      where base.id is null
    ) then
      raise exception 'Uma ou mais bases selecionadas não existem ou estão inativas';
    end if;
  elsif cardinality(v_base_ids) > 0 then
    raise exception 'Somente convites TST podem receber bases operacionais';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_email, 0));

  update public.organization_invitations as invitation
  set revoked_at = now(), revoked_by = v_actor
  where invitation.organization_id = v_organization_id
    and lower(invitation.email) = v_email
    and invitation.accepted_at is null
    and invitation.revoked_at is null
    and invitation.expires_at <= now();

  if exists (
    select 1
    from public.organization_invitations as invitation
    where lower(invitation.email) = v_email
      and invitation.accepted_at is null
      and invitation.revoked_at is null
      and invitation.expires_at > now()
  ) then
    raise exception 'Já existe um convite pendente para este e-mail. Reutilize o link existente ou cancele-o antes de criar outro.';
  end if;

  insert into public.organization_invitations (
    organization_id, email, role, token_hash, page_paths, base_ids,
    expires_at, created_by, invite_kind
  ) values (
    v_organization_id,
    v_email,
    p_role,
    encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex'),
    coalesce(p_page_paths, '{}'::text[]),
    v_base_ids,
    v_expires_at,
    v_actor,
    'member'
  ) returning id into v_invitation_id;

  return query select v_invitation_id, v_expires_at;
end;
$function$;

revoke all on function public.create_organization_invitation_with_bases(text, public.app_role, text[], text, uuid[]) from public, anon, service_role;
grant execute on function public.create_organization_invitation_with_bases(text, public.app_role, text[], text, uuid[]) to authenticated;

create or replace function public.create_organization_invitation(
  p_email text,
  p_role public.app_role,
  p_page_paths text[],
  p_token text
)
returns table(invitation_id uuid, expires_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  return query
  select *
  from public.create_organization_invitation_with_bases(
    p_email, p_role, p_page_paths, p_token, array[]::uuid[]
  );
end;
$function$;

revoke all on function public.create_organization_invitation(text, public.app_role, text[], text) from public, anon, service_role;
grant execute on function public.create_organization_invitation(text, public.app_role, text[], text) to authenticated;

create or replace function private.accept_organization_invitation_internal(p_token text, p_full_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user uuid := auth.uid();
  v_email text;
  v_email_confirmed_at timestamptz;
  v_inv public.organization_invitations%rowtype;
  v_organization public.organizations%rowtype;
  v_current_organization_id uuid;
  v_profile_exists boolean;
  v_profile_name text;
  v_matching_invites integer;
  v_target_role public.app_role;
begin
  if v_user is null then
    raise exception 'Entre ou crie sua conta antes de aceitar o convite';
  end if;

  select lower(auth_user.email), auth_user.email_confirmed_at
    into v_email, v_email_confirmed_at
  from auth.users as auth_user
  where auth_user.id = v_user;

  if v_email_confirmed_at is null then
    raise exception 'Confirme o e-mail da sua conta antes de aceitar o convite';
  end if;

  if p_token is null then
    select count(*)::integer into v_matching_invites
    from public.organization_invitations as invitation
    where lower(invitation.email) = v_email
      and invitation.accepted_at is null
      and invitation.revoked_at is null
      and invitation.expires_at > now();

    if v_matching_invites = 0 then
      raise exception 'Não há convite ativo para o e-mail desta conta';
    end if;
    if v_matching_invites > 1 then
      raise exception 'Há mais de um convite ativo para esta conta. Use o link enviado pelo administrador';
    end if;

    select invitation.* into v_inv
    from public.organization_invitations as invitation
    where lower(invitation.email) = v_email
      and invitation.accepted_at is null
      and invitation.revoked_at is null
      and invitation.expires_at > now()
    order by invitation.created_at desc
    limit 1
    for update;
  else
    select invitation.* into v_inv
    from public.organization_invitations as invitation
    where invitation.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
      and invitation.accepted_at is null
      and invitation.revoked_at is null
      and invitation.expires_at > now()
    for update;
  end if;

  if v_inv.id is null then
    raise exception 'Convite inválido, revogado ou expirado';
  end if;
  if v_email is null or v_email <> lower(v_inv.email) then
    raise exception 'Este convite foi criado para outro e-mail';
  end if;

  select * into v_organization
  from public.organizations
  where id = v_inv.organization_id
  for update;

  if v_organization.id is null or v_organization.lifecycle_status = 'suspended' then
    raise exception 'A organização está indisponível para aceitar convites';
  end if;
  if v_inv.invite_kind = 'first_admin' and v_organization.lifecycle_status <> 'awaiting_admin' then
    raise exception 'O convite do primeiro administrador não está mais ativo';
  end if;
  if v_inv.invite_kind = 'member' and v_organization.lifecycle_status <> 'active' then
    raise exception 'A organização ainda não está ativa para receber usuários';
  end if;

  select profile.organization_id into v_current_organization_id
  from public.profiles as profile
  where profile.id = v_user
  for update;
  v_profile_exists := found;

  if v_profile_exists and v_current_organization_id is not null
     and v_current_organization_id <> v_inv.organization_id then
    raise exception 'Este usuário já pertence a outra organização';
  end if;

  v_target_role := case when v_inv.invite_kind = 'first_admin' then 'admin'::public.app_role else v_inv.role end;
  v_profile_name := coalesce(nullif(trim(p_full_name), ''), split_part(v_inv.email, '@', 1));

  if not v_profile_exists then
    insert into public.profiles (id, organization_id, full_name, role)
    values (v_user, v_inv.organization_id, v_profile_name, v_target_role);
  elsif v_current_organization_id is null then
    update public.profiles
    set organization_id = v_inv.organization_id,
        full_name = v_profile_name,
        role = v_target_role
    where id = v_user;
  elsif v_inv.invite_kind = 'first_admin' then
    update public.profiles
    set full_name = v_profile_name,
        role = 'admin'::public.app_role
    where id = v_user;
  end if;

  if v_current_organization_id is null or v_inv.invite_kind = 'first_admin' then
    insert into public.profile_access_overrides (organization_id, profile_id, page_paths)
    values (v_inv.organization_id, v_user, coalesce(v_inv.page_paths, '{}'::text[]))
    on conflict (profile_id) do update
      set organization_id = excluded.organization_id,
          page_paths = excluded.page_paths,
          updated_at = now();
  end if;

  if v_inv.invite_kind = 'member'
     and v_target_role = 'tst'::public.app_role
     and cardinality(coalesce(v_inv.base_ids, array[]::uuid[])) > 0 then
    if exists (
      select 1
      from unnest(v_inv.base_ids) as selected(id)
      left join public.organization_bases as base
        on base.id = selected.id
       and base.organization_id = v_inv.organization_id
       and base.is_active
      where base.id is null
    ) then
      raise exception 'Uma base do convite foi desativada. Solicite um novo convite ao administrador';
    end if;

    insert into public.profile_base_access (organization_id, profile_id, base_id)
    select v_inv.organization_id, v_user, selected.id
    from unnest(v_inv.base_ids) as selected(id)
    on conflict (organization_id, profile_id, base_id) do nothing;
  end if;

  update public.organization_invitations
  set accepted_at = now()
  where id = v_inv.id;

  if v_inv.invite_kind = 'first_admin' then
    update public.organizations
    set lifecycle_status = 'active'
    where id = v_organization.id;

    insert into private.platform_organization_events (
      organization_id, organization_name, actor_id, event_type,
      previous_status, new_status, reason, details
    ) values (
      v_organization.id,
      v_organization.name,
      v_user,
      'first_admin_accepted',
      'awaiting_admin',
      'active',
      'O primeiro administrador aceitou o convite verificado por e-mail',
      jsonb_build_object('invitation_id', v_inv.id)
    );
  end if;

  return v_user;
end;
$function$;
