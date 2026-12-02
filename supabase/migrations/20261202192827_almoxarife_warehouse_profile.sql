-- Allow the warehouse profile in organization-level role page settings.
alter table public.organization_role_access
  drop constraint if exists organization_role_access_role_check;

alter table public.organization_role_access
  add constraint organization_role_access_role_check
  check (role::text in ('rh', 'tst', 'almoxarife', 'user'));

-- Almoxarife can operate only within explicitly assigned bases.
create or replace function private.can_access_base(p_base_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select private.has_current_organization_role(array['admin', 'rh'])
    or (
      private.has_current_organization_role(array['tst', 'almoxarife'])
      and p_base_id is not null
      and exists (
        select 1
        from public.profile_base_access as access
        join public.organization_bases as base
          on base.id = access.base_id
          and base.organization_id = access.organization_id
          and base.is_active
        where access.organization_id = private.current_organization_id()
          and access.profile_id = (select auth.uid())
          and access.base_id = p_base_id
      )
    )
$function$;

revoke all on function private.can_access_base(uuid) from public, anon;
grant execute on function private.can_access_base(uuid) to authenticated, service_role;

-- Almoxarife can maintain the shared material catalog, but not TST-only
-- compliance, contract-template, or employee-directory data.
do $function$
declare
  table_name text;
begin
  foreach table_name in array array['materials', 'categories', 'suppliers', 'material_variants'] loop
    execute format('drop policy if exists "tst manages technical data" on public.%I', table_name);
    execute format(
      'create policy "warehouse profiles manage catalog data" on public.%I for all to authenticated using (organization_id = private.current_organization_id() and private.has_current_organization_role(array[''admin'',''tst'',''almoxarife''])) with check (organization_id = private.current_organization_id() and private.has_current_organization_role(array[''admin'',''tst'',''almoxarife'']))',
      table_name
    );
  end loop;
end;
$function$;

-- New Almoxarife accounts need a base assignment just like TST operators.
create or replace function public.set_profile_base_access(p_profile_id uuid, p_base_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_org uuid := private.current_organization_id();
  v_role text;
  v_inserted integer := 0;
begin
  if auth.uid() is null or v_org is null
    or not private.has_current_organization_role(array['admin', 'rh'])
    or not private.current_user_can_access_page('/bases') then
    raise exception 'A atribuição de bases aos usuários é restrita ao RH';
  end if;

  select profile.role::text into v_role
  from public.profiles as profile
  where profile.id = p_profile_id and profile.organization_id = v_org;
  if not found then raise exception 'Usuário não encontrado na organização'; end if;
  if v_role in ('admin', 'rh') then raise exception 'RH e Administração já têm acesso a todas as bases'; end if;
  if v_role not in ('tst', 'almoxarife') then
    raise exception 'Apenas perfis TST ou Almoxarife podem receber acesso operacional a bases';
  end if;

  if coalesce(cardinality(p_base_ids), 0) > 0 and exists (
    select selected.id
    from unnest(p_base_ids) as selected(id)
    left join public.organization_bases as base
      on base.id = selected.id and base.organization_id = v_org and base.is_active
    where base.id is null
  ) then
    raise exception 'Uma ou mais bases selecionadas não existem ou estão inativas';
  end if;

  delete from public.profile_base_access as access
  where access.organization_id = v_org and access.profile_id = p_profile_id;

  insert into public.profile_base_access (organization_id, profile_id, base_id)
  select v_org, p_profile_id, selected.id
  from unnest(coalesce(p_base_ids, array[]::uuid[])) as selected(id)
  on conflict do nothing;
  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$function$;

revoke all on function public.set_profile_base_access(uuid, uuid[]) from public, anon, service_role;
grant execute on function public.set_profile_base_access(uuid, uuid[]) to authenticated;

-- Allow Almoxarife users to correct their own-base entries while preserving
-- the contract-annex check introduced by the current production definition.
create or replace function public.update_stock_entry_invoice(
  p_invoice_id uuid,
  p_invoice_number text,
  p_entry_date date,
  p_notes text,
  p_items jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_org uuid := private.current_organization_id();
  v_invoice public.stock_invoices;
  v_item jsonb;
  v_lot public.material_lots;
  v_lot_id uuid;
  v_quantity integer;
  v_delta integer;
  v_consumed integer;
  v_lot_number text;
  v_manufactured_at date;
  v_expires_at date;
  v_unit_cost numeric(12,2);
  v_invoice_number text := nullif(trim(p_invoice_number), '');
begin
  if auth.uid() is null or v_org is null
    or not private.has_current_organization_role(array['admin', 'tst', 'almoxarife'])
    or not private.current_user_can_access_page('/entries') then
    raise exception 'Entry edit permission required';
  end if;

  select * into v_invoice from public.stock_invoices as invoice
  where invoice.id = p_invoice_id and invoice.organization_id = v_org
  for update;
  if not found then raise exception 'Entry not found'; end if;
  if not private.can_access_base(v_invoice.base_id) then raise exception 'You do not have access to this entry base'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'A entrada precisa ter ao menos um item';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as item(value)
    group by item.value->>'lot_id' having count(*) > 1
  ) then raise exception 'A lot was repeated while editing this entry'; end if;
  if exists (
    select 1 from public.material_lots as lot
    where lot.organization_id = v_org and lot.invoice_id = p_invoice_id and lot.base_id <> v_invoice.base_id
  ) then raise exception 'This entry cannot be edited after its lots were transferred to another base'; end if;

  update public.stock_invoices
  set invoice_number = v_invoice_number,
      without_invoice = v_invoice_number is null,
      issued_at = coalesce(p_entry_date, issued_at),
      notes = nullif(trim(p_notes), '')
  where id = p_invoice_id and organization_id = v_org;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_lot_id := nullif(v_item->>'lot_id', '')::uuid;
    v_quantity := nullif(v_item->>'quantity', '')::integer;
    v_lot_number := nullif(trim(v_item->>'lot_number'), '');
    v_manufactured_at := nullif(v_item->>'manufactured_at', '')::date;
    v_expires_at := nullif(v_item->>'expires_at', '')::date;
    v_unit_cost := coalesce(nullif(v_item->>'unit_cost', '')::numeric, 0);
    if v_lot_id is null or v_quantity is null or v_quantity <= 0 or v_lot_number is null then
      raise exception 'Revise lote e quantidade dos itens';
    end if;

    select * into v_lot from public.material_lots as lot
    where lot.id = v_lot_id and lot.organization_id = v_org
      and lot.invoice_id = p_invoice_id and lot.base_id = v_invoice.base_id
    for update;
    if not found then raise exception 'Entry item not found in this base'; end if;

    v_consumed := v_lot.received_quantity - v_lot.available_quantity;
    if v_quantity < v_consumed then
      raise exception 'Lot quantity % cannot be less than the quantity already issued (%).', v_lot.lot_number, v_consumed;
    end if;
    v_delta := v_quantity - v_lot.received_quantity;
    if v_delta > 0 and not private.is_contract_material_enabled(v_org, v_lot.material_id) then
      raise exception 'O anexo contratual deste material está desativado; correções positivas de estoque estão bloqueadas.' using errcode = 'P0001';
    end if;

    update public.material_lots
    set lot_number = v_lot_number,
        received_quantity = v_quantity,
        available_quantity = v_lot.available_quantity + v_delta,
        manufactured_at = v_manufactured_at,
        expires_at = v_expires_at,
        unit_cost = v_unit_cost,
        invoice_number = v_invoice_number
    where id = v_lot_id and organization_id = v_org and base_id = v_invoice.base_id;

    if v_delta <> 0 then
      insert into public.stock_movements (organization_id, base_id, material_id, lot_id, movement_type, quantity, created_by, notes)
      values (v_org, v_invoice.base_id, v_lot.material_id, v_lot_id, 'adjustment', abs(v_delta), auth.uid(),
        case when v_delta > 0 then 'Entry correction: increase of ' else 'Entry correction: decrease of ' end || abs(v_delta)::text || ' unit(s)');
    end if;
  end loop;
end;
$function$;

revoke all on function public.update_stock_entry_invoice(uuid, text, date, text, jsonb) from public, anon, service_role;
grant execute on function public.update_stock_entry_invoice(uuid, text, date, text, jsonb) to authenticated;

create or replace function public.delete_stock_entry_invoice(p_invoice_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_org uuid := private.current_organization_id();
  v_invoice public.stock_invoices;
begin
  if auth.uid() is null or v_org is null
    or not private.has_current_organization_role(array['admin', 'tst', 'almoxarife'])
    or not private.current_user_can_access_page('/entries') then
    raise exception 'Entry deletion permission required';
  end if;

  select * into v_invoice from public.stock_invoices as invoice
  where invoice.id = p_invoice_id and invoice.organization_id = v_org
  for update;
  if not found then raise exception 'Invoice not found'; end if;
  if not private.can_access_base(v_invoice.base_id) then raise exception 'You do not have access to this entry base'; end if;

  if exists (
    select 1 from public.material_lots as lot
    where lot.organization_id = v_org and lot.invoice_id = p_invoice_id and lot.base_id <> v_invoice.base_id
  ) then raise exception 'This entry cannot be deleted after its lots were transferred to another base'; end if;

  if exists (
    select 1 from public.material_lots as lot
    where lot.organization_id = v_org and lot.invoice_id = p_invoice_id
      and lot.base_id = v_invoice.base_id and lot.received_quantity <> lot.available_quantity
  ) then
    raise exception 'This entry cannot be deleted because some materials have already been issued';
  end if;

  delete from public.stock_movements as movement
  where movement.organization_id = v_org and movement.base_id = v_invoice.base_id
    and movement.lot_id in (
      select lot.id from public.material_lots as lot
      where lot.organization_id = v_org and lot.invoice_id = p_invoice_id and lot.base_id = v_invoice.base_id
    );
  delete from public.material_lots as lot
  where lot.organization_id = v_org and lot.invoice_id = p_invoice_id and lot.base_id = v_invoice.base_id;
  delete from public.stock_invoices as invoice where invoice.id = p_invoice_id and invoice.organization_id = v_org;
  return v_invoice.file_path;
end;
$function$;

revoke all on function public.delete_stock_entry_invoice(uuid) from public, anon, service_role;
grant execute on function public.delete_stock_entry_invoice(uuid) to authenticated;

-- Keep DB-side route checks aligned with the default Almoxarife menu.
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
      '/', '/materials', '/entries', '/transfers', '/stock', '/validities',
      '/ca', '/movements', '/help'
    ]::text[])
    else false
  end;
end;
$function$;

revoke all on function private.current_user_can_access_page(text) from public, anon, authenticated;
grant execute on function private.current_user_can_access_page(text) to authenticated;

-- Allow administrators to issue organization invitations for the new profile.
create or replace function public.create_organization_invitation(
  p_email text,
  p_role public.app_role,
  p_page_paths text[],
  p_token text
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
    raise exception 'Informe um e-mail valido';
  end if;
  if coalesce(p_token, '') !~ '^[0-9a-f]{32,128}$' then
    raise exception 'Token de convite invalido';
  end if;
  if p_role is null or p_role::text not in ('admin', 'rh', 'tst', 'almoxarife', 'user') then
    raise exception 'Perfil de convite invalido';
  end if;
  if coalesce(array_length(p_page_paths, 1), 0) > cardinality(v_allowed_paths)
     or exists (
       select 1 from unnest(coalesce(p_page_paths, '{}'::text[])) as requested(path)
       where not (requested.path = any(v_allowed_paths))
     ) then
    raise exception 'A lista de permissoes contem paginas invalidas';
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
    select 1 from public.organization_invitations as invitation
    where lower(invitation.email) = v_email
      and invitation.accepted_at is null
      and invitation.revoked_at is null
      and invitation.expires_at > now()
  ) then
    raise exception 'Ja existe um convite pendente para este e-mail. Reutilize o link existente ou cancele-o antes de criar outro.';
  end if;

  insert into public.organization_invitations (
    organization_id, email, role, token_hash, page_paths,
    expires_at, created_by, invite_kind
  ) values (
    v_organization_id,
    v_email,
    p_role,
    encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex'),
    coalesce(p_page_paths, '{}'::text[]),
    v_expires_at,
    v_actor,
    'member'
  ) returning id into v_invitation_id;

  return query select v_invitation_id, v_expires_at;
end;
$function$;

revoke all on function public.create_organization_invitation(text, public.app_role, text[], text) from public, anon;
grant execute on function public.create_organization_invitation(text, public.app_role, text[], text) to authenticated;
