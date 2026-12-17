-- Preserve CA and test documentation when regularizing materials already held by an employee.
-- The public RPC wrapper and its grants remain unchanged; only its private implementation is updated.
create or replace function private.register_existing_employee_materials_rpc_definer_impl_20261215(
  p_employee_id uuid,
  p_reason text,
  p_delivered_at date,
  p_items jsonb,
  p_notes text default null::text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := private.current_organization_id();
  v_user uuid := auth.uid();
  v_employee_base uuid;
  v_employee_status text;
  v_delivery uuid;
  v_delivery_item uuid;
  v_item jsonb;
  v_material uuid;
  v_variant uuid;
  v_quantity integer;
  v_index integer := 0;
  v_unit_number integer;
  v_lot_id uuid;
  v_lot_number text;
  v_date date := coalesce(p_delivered_at, current_date);
  v_notes text;
  v_material_row record;
  v_ca_number text;
  v_ca_expires_at date;
  v_official_ca_expires_at date;
  v_test_performed_at date;
  v_test_expires_at date;
  v_test_report_number text;
  v_variant_size text;
begin
  if v_user is null or v_org is null then
    raise exception 'Usuário sem organização vinculada';
  end if;
  if not private.current_user_can_access_page('/deliveries') then
    raise exception 'Seu perfil não tem acesso à página de entregas';
  end if;

  select employee.base_id, employee.status::text
  into v_employee_base, v_employee_status
  from public.employees employee
  where employee.id = p_employee_id and employee.organization_id = v_org;
  if not found or v_employee_status = 'terminated' then
    raise exception 'Funcionário não encontrado ou desligado';
  end if;
  if v_employee_base is null then
    raise exception 'Associe o colaborador a uma base antes de registrar o material';
  end if;
  if not private.can_access_base(v_employee_base) then
    raise exception 'Você não tem acesso à base deste colaborador';
  end if;
  if p_reason is null or p_reason not in ('admission','periodic_change','damaged','lost','role_change','replacement','other') then
    raise exception 'Motivo de entrega inválido';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 100 then
    raise exception 'Adicione de 1 a 100 materiais';
  end if;
  if length(coalesce(p_notes, '')) > 1800 then
    raise exception 'Observação acima do limite permitido';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) requested(value)
    group by requested.value->>'material_id', nullif(requested.value->>'variant_id', '')
    having count(*) > 1
  ) then
    raise exception 'Cada material e variação deve aparecer uma única vez no lançamento';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_employee_base::text, 0));
  perform set_config('app.current_base_id', v_employee_base::text, true);

  v_notes := 'Saldo inicial regularizado: o material já estava com o colaborador; não houve baixa do estoque disponível.';
  if nullif(trim(p_notes), '') is not null then
    v_notes := v_notes || E'\n' || trim(p_notes);
  end if;

  insert into public.deliveries (
    organization_id, employee_id, base_id, delivered_at, reason, responsible_id, notes, record_source
  ) values (
    v_org, p_employee_id, v_employee_base, v_date, p_reason, v_user, v_notes, 'existing_employee_balance'
  ) returning id into v_delivery;

  for v_item in select requested.value from jsonb_array_elements(p_items) requested(value) loop
    v_index := v_index + 1;
    v_material := nullif(v_item->>'material_id', '')::uuid;
    v_variant := nullif(v_item->>'variant_id', '')::uuid;
    v_quantity := nullif(v_item->>'quantity', '')::integer;
    v_ca_number := nullif(trim(v_item->>'ca_number'), '');
    v_ca_expires_at := nullif(v_item->>'ca_expires_at', '')::date;
    v_test_performed_at := nullif(v_item->>'test_performed_at', '')::date;
    v_test_expires_at := nullif(v_item->>'test_expires_at', '')::date;
    v_test_report_number := nullif(trim(v_item->>'test_report_number'), '');

    select material.name, material.ca_required, material.test_required, material.report_required
    into v_material_row
    from public.materials material
    where material.id = v_material and material.organization_id = v_org and material.status = 'active';
    if not found then
      raise exception 'Material não encontrado ou inativo';
    end if;
    if v_quantity is null or v_quantity <= 0 or v_quantity > 10000 then
      raise exception 'Informe uma quantidade inteira entre 1 e 10000 para cada material';
    end if;
    if exists (
      select 1 from public.material_variants variant
      where variant.material_id = v_material and variant.organization_id = v_org and variant.active
    ) and (v_variant is null or not exists (
      select 1 from public.material_variants variant
      where variant.id = v_variant and variant.material_id = v_material
        and variant.organization_id = v_org and variant.active
    )) then
      raise exception 'Selecione uma variação ativa para o material %', v_material_row.name;
    end if;
    if v_variant is not null and not exists (
      select 1 from public.material_variants variant
      where variant.id = v_variant and variant.material_id = v_material
        and variant.organization_id = v_org and variant.active
    ) then
      raise exception 'A variação não pertence ao material ou está inativa';
    end if;

    if v_ca_number is not null then
      select certificate.valid_until into v_official_ca_expires_at
      from public.ca_certificates certificate
      where certificate.ca_number = v_ca_number;
      if v_official_ca_expires_at is not null then
        v_ca_expires_at := v_official_ca_expires_at;
      end if;
    end if;
    if v_material_row.ca_required and (
      v_ca_number is null or upper(v_ca_number) in ('PENDENTE', 'N/A') or v_ca_expires_at is null
    ) then
      raise exception 'Informe o número e a validade oficial do CA para o material (%)', v_material_row.name;
    end if;
    if v_material_row.test_required and (v_test_performed_at is null or v_test_expires_at is null) then
      raise exception 'Informe a data e a validade do ensaio para o material (%)', v_material_row.name;
    end if;
    if v_material_row.test_required and v_test_performed_at > v_date then
      raise exception 'A data do ensaio não pode ser posterior à data do lançamento (%)', v_material_row.name;
    end if;
    if v_test_performed_at is not null and v_test_expires_at is not null and v_test_expires_at < v_test_performed_at then
      raise exception 'A validade do ensaio não pode ser anterior à data do ensaio (%)', v_material_row.name;
    end if;
    if v_material_row.test_required and v_material_row.report_required and v_test_report_number is null then
      raise exception 'Informe o número do laudo/ensaio para o material (%)', v_material_row.name;
    end if;

    select coalesce(variant.size, variant.name) into v_variant_size
    from public.material_variants variant
    where variant.id = v_variant and variant.organization_id = v_org;

    v_lot_number := 'POSSE-' || replace(v_delivery::text, '-', '') || '-' || lpad(v_index::text, 3, '0');
    insert into public.material_lots (
      organization_id, material_id, variant_id, lot_number, received_quantity,
      available_quantity, entry_date, unit_cost, base_id, source_type, notes,
      ca_number, ca_expires_at, test_performed_at, test_expires_at, test_report_number
    ) values (
      v_org, v_material, v_variant, v_lot_number, v_quantity,
      0, v_date, 0, v_employee_base, 'existing_employee_balance',
      'Material já em posse do colaborador; lote de regularização, não representa compra ou entrada física.',
      v_ca_number, v_ca_expires_at, v_test_performed_at, v_test_expires_at, v_test_report_number
    ) returning id into v_lot_id;

    insert into public.delivery_items (
      organization_id, delivery_id, material_id, lot_id, variant_id, quantity,
      expected_replacement_at, test_performed_at, test_expires_at
    ) values (
      v_org, v_delivery, v_material, v_lot_id, v_variant, v_quantity,
      nullif(v_item->>'expected_replacement_at', '')::date, v_test_performed_at, v_test_expires_at
    ) returning id into v_delivery_item;

    if v_material_row.test_required then
      for v_unit_number in 1..v_quantity loop
        insert into public.material_units (
          organization_id, base_id, material_id, unit_identifier, lot_number, size,
          ca_number, ca_expires_at, test_performed_at, test_report_number,
          status, location, notes, delivery_item_id, employee_id, delivered_at, valid_until
        ) values (
          v_org, v_employee_base, v_material, 'MU-' || lpad(nextval('public.material_unit_identifier_seq')::text, 8, '0'),
          v_lot_number, v_variant_size, v_ca_number, v_ca_expires_at,
          v_test_performed_at, v_test_report_number, 'assigned', null,
          'Regularizado como material já em posse do colaborador na entrega ' || v_delivery::text,
          v_delivery_item, p_employee_id, v_date, v_test_expires_at
        );
      end loop;
    end if;

    insert into public.stock_movements (
      organization_id, base_id, material_id, lot_id, movement_type, quantity, created_by, notes
    ) values (
      v_org, v_employee_base, v_material, v_lot_id, 'delivery', v_quantity, v_user,
      'Entrega ' || v_delivery::text || ' · saldo inicial; item já estava com o colaborador, sem baixa adicional do disponível.'
    );
  end loop;

  return v_delivery;
end;
$$;

revoke all on function private.register_existing_employee_materials_rpc_definer_impl_20261215(uuid, text, date, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function private.register_existing_employee_materials_rpc_definer_impl_20261215(uuid, text, date, jsonb, text)
  to authenticated;
