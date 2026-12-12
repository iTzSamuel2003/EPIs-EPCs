alter table public.pending_deliveries
  add column if not exists exchange_return_id uuid references public.returns(id);

create unique index if not exists pending_deliveries_exchange_return_idx
  on public.pending_deliveries (exchange_return_id)
  where exchange_return_id is not null;

create or replace function public.prepare_delivery_exchange_for_signature(
  p_employee_id uuid,
  p_delivery_reason text,
  p_delivered_at date,
  p_delivery_items jsonb,
  p_notes text,
  p_return_reason text,
  p_return_items jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := private.current_organization_id();
  v_user uuid := auth.uid();
  v_base_id uuid;
  v_pending_id uuid;
  v_return_id uuid;
  v_item jsonb;
  v_delivery_item_id uuid;
  v_old_material_id uuid;
  v_incident_count integer := 0;
  v_incident_types text[] := '{}';
  v_incident_description text;
  v_has_deduction boolean := false;
  v_responsible_name text;
begin
  if v_user is null or v_org is null then
    raise exception 'Sessão inválida';
  end if;
  if not private.current_user_can_access_page('/deliveries')
    or not private.current_user_can_access_page('/returns') then
    raise exception 'Seu perfil precisa ter acesso a Entregas e Devoluções para registrar uma troca';
  end if;
  if p_return_reason is null or p_return_reason not in ('replacement', 'termination', 'role_change', 'damaged', 'voluntary', 'other') then
    raise exception 'Motivo de devolução inválido';
  end if;
  if p_return_items is null or jsonb_typeof(p_return_items) <> 'array'
    or jsonb_array_length(p_return_items) = 0 then
    raise exception 'Selecione ao menos um material para devolução';
  end if;
  if length(coalesce(p_notes, '')) > 2000 then
    raise exception 'Observação acima do limite permitido';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_return_items) items(value)
    group by items.value->>'delivery_item_id'
    having count(*) > 1
  ) then
    raise exception 'O mesmo material não pode ser selecionado mais de uma vez para devolução';
  end if;

  select employee.base_id into v_base_id
  from public.employees employee
  where employee.id = p_employee_id
    and employee.organization_id = v_org;
  if not found or v_base_id is null then
    raise exception 'Associe o colaborador a uma base antes de registrar a troca';
  end if;
  if not private.can_access_base(v_base_id) then
    raise exception 'Você não tem acesso à base deste colaborador';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_base_id::text, 0));
  perform set_config('app.current_base_id', v_base_id::text, true);

  v_pending_id := public.prepare_delivery_for_signature(
    p_employee_id, p_delivery_reason, p_delivered_at, p_delivery_items, p_notes
  );

  for v_item in
    select items.value from jsonb_array_elements(p_return_items) items(value)
  loop
    v_delivery_item_id := nullif(v_item->>'delivery_item_id', '')::uuid;
    select delivered.material_id
      into v_old_material_id
    from public.delivery_items delivered
    join public.deliveries delivery
      on delivery.id = delivered.delivery_id
      and delivery.organization_id = delivered.organization_id
    where delivered.id = v_delivery_item_id
      and delivered.organization_id = v_org
      and delivery.employee_id = p_employee_id
    for update of delivered;
    if not found then
      raise exception 'O material selecionado não está vinculado a este colaborador';
    end if;
    if not exists (
      select 1
      from jsonb_array_elements(p_delivery_items) requested(value)
      where nullif(requested.value->>'material_id', '')::uuid = v_old_material_id
    ) then
      raise exception 'A devolução deve corresponder a um material e variação incluídos na entrega';
    end if;
  end loop;

  v_return_id := public.register_return(
    p_employee_id, p_return_reason, p_delivered_at, p_return_items, p_notes
  );

  select coalesce(profile.full_name, '') into v_responsible_name
  from public.profiles profile
  where profile.id = v_user and profile.organization_id = v_org;

  select
    count(*)::integer,
    coalesce(array_agg(distinct item.incident_type), '{}'),
    bool_or(item.deduction_requested),
    string_agg(
      case item.incident_type
        when 'misuse' then 'Mau uso'
        when 'loss' then 'Extravio'
        when 'theft' then 'Furto'
        when 'damage' then 'Dano'
        else 'Outra ocorrência'
      end || case when nullif(trim(item.incident_description), '') is null
        then '' else ': ' || trim(item.incident_description) end,
      '; ' order by item.incident_type
    )
  into v_incident_count, v_incident_types, v_has_deduction, v_incident_description
  from jsonb_to_recordset(p_return_items) as item(
    incident_type text,
    incident_description text,
    deduction_requested boolean
  )
  where coalesce(item.incident_type, 'normal') <> 'normal';

  if v_incident_count > 0 then
    perform private.record_return_accountability_internal(
      v_return_id,
      case when cardinality(v_incident_types) = 1 then v_incident_types[1] else 'other' end,
      v_incident_description,
      nullif(trim(v_responsible_name), ''),
      coalesce(v_has_deduction, false),
      null
    );
  end if;

  update public.pending_deliveries pending
  set exchange_return_id = v_return_id
  where pending.id = v_pending_id
    and pending.organization_id = v_org
    and pending.employee_id = p_employee_id
    and pending.status = 'pending_signature';
  if not found then
    raise exception 'Não foi possível vincular a devolução à ficha de entrega';
  end if;

  return v_pending_id;
end;
$$;
revoke all on function public.prepare_delivery_exchange_for_signature(uuid, text, date, jsonb, text, text, jsonb) from public, anon, service_role;
grant execute on function public.prepare_delivery_exchange_for_signature(uuid, text, date, jsonb, text, text, jsonb) to authenticated;

create or replace function public.confirm_pending_delivery_physical(
  p_pending_delivery_id uuid,
  p_signature_file_path text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pending public.pending_deliveries;
  v_employee public.employees;
  v_delivery_id uuid;
  v_cpf text;
  v_signed_at timestamptz;
begin
  if auth.uid() is null
    or private.current_organization_id() is null
    or not private.current_user_can_access_page('/deliveries') then
    raise exception 'Acesso não autorizado à página de entregas';
  end if;

  select * into v_pending
  from public.pending_deliveries pending
  where pending.id = p_pending_delivery_id
    and pending.organization_id = private.current_organization_id()
  for update;
  if not found or v_pending.status <> 'pending_signature' then
    raise exception 'Esta ficha não está mais pendente';
  end if;
  if v_pending.requested_by <> auth.uid() then
    raise exception 'Somente quem criou a ficha pode confirmá-la';
  end if;
  if not private.can_access_base(v_pending.base_id) then
    raise exception 'Você não tem acesso à base desta ficha';
  end if;
  if v_pending.exchange_return_id is not null
    and not private.current_user_can_access_page('/returns') then
    raise exception 'Seu perfil precisa ter acesso a Devoluções para concluir esta troca';
  end if;
  if p_signature_file_path not like v_pending.organization_id::text || '/' || v_pending.id::text || '/physical-%' then
    raise exception 'Arquivo de assinatura fora do caminho permitido';
  end if;
  if not exists (
    select 1 from storage.objects object
    where object.bucket_id = 'delivery-terms'
      and object.name = p_signature_file_path
  ) then
    raise exception 'O arquivo assinado não foi encontrado';
  end if;

  select * into v_employee
  from public.employees employee
  where employee.id = v_pending.employee_id
    and employee.organization_id = v_pending.organization_id;
  if not found then raise exception 'Funcionário da ficha não encontrado'; end if;
  v_cpf := regexp_replace(v_employee.cpf, '[^0-9]', '', 'g');
  v_delivery_id := private.confirm_pending_delivery_physical_internal(
    p_pending_delivery_id, p_signature_file_path
  );

  if v_pending.exchange_return_id is not null then
    select delivery.term_signed_at into v_signed_at
    from public.deliveries delivery
    where delivery.id = v_delivery_id
      and delivery.organization_id = v_pending.organization_id;
    if v_signed_at is null then
      raise exception 'Não foi possível validar a assinatura da entrega concluída';
    end if;
    update public.returns return_record
    set term_file_path = p_signature_file_path,
        term_uploaded_at = v_signed_at,
        term_uploaded_by = auth.uid(),
        term_signature_method = 'physical_upload',
        term_signed_at = v_signed_at,
        term_signer_name = v_employee.full_name,
        term_signer_cpf = v_cpf
    where return_record.id = v_pending.exchange_return_id
      and return_record.organization_id = v_pending.organization_id
      and return_record.employee_id = v_pending.employee_id
      and return_record.term_signed_at is null;
    if not found then
      raise exception 'A devolução vinculada já foi assinada ou não está disponível';
    end if;
  end if;

  return v_delivery_id;
end;
$$;
revoke all on function public.confirm_pending_delivery_physical(uuid, text) from public, anon, service_role;
grant execute on function public.confirm_pending_delivery_physical(uuid, text) to authenticated;

create or replace function public.complete_employee_exchange_signature(
  p_link_id uuid,
  p_signature_file_path text,
  p_signer_name text,
  p_signer_cpf text
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_link public.term_signature_links;
  v_pending public.pending_deliveries;
  v_signed_at timestamptz;
begin
  if current_setting('request.jwt.claim.role', true) is distinct from 'service_role' then
    raise exception 'Assinatura não autorizada';
  end if;
  select * into v_link
  from public.term_signature_links link
  where link.id = p_link_id
    and link.pending_delivery_id is not null
  for update;
  if not found then raise exception 'Link de troca não encontrado'; end if;

  select * into v_pending
  from public.pending_deliveries pending
  where pending.id = v_link.pending_delivery_id
    and pending.organization_id = v_link.organization_id
    and pending.employee_id = v_link.employee_id
  for update;
  if not found or v_pending.exchange_return_id is null then
    raise exception 'Esta ficha não possui uma devolução vinculada';
  end if;

  v_signed_at := public.complete_employee_term_signature(
    p_link_id, p_signature_file_path, p_signer_name, p_signer_cpf
  );

  update public.returns return_record
  set term_file_path = p_signature_file_path,
      term_uploaded_at = v_signed_at,
      term_uploaded_by = null,
      term_signature_method = 'whatsapp_link',
      term_signed_at = v_signed_at,
      term_signer_name = trim(p_signer_name),
      term_signer_cpf = p_signer_cpf
  where return_record.id = v_pending.exchange_return_id
    and return_record.organization_id = v_pending.organization_id
    and return_record.employee_id = v_pending.employee_id
    and return_record.term_signed_at is null;
  if not found then
    raise exception 'A devolução vinculada já foi assinada ou não está disponível';
  end if;

  update public.term_signature_links link
  set revoked_at = v_signed_at
  where link.organization_id = v_pending.organization_id
    and link.return_id = v_pending.exchange_return_id
    and link.id <> p_link_id
    and link.used_at is null
    and link.revoked_at is null;

  return v_signed_at;
end;
$$;
revoke all on function public.complete_employee_exchange_signature(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.complete_employee_exchange_signature(uuid, text, text, text) to service_role;
