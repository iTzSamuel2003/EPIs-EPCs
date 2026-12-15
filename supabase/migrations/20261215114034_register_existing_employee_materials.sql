alter table public.material_lots
  add column source_type text not null default 'stock_entry',
  add constraint material_lots_source_type_check
    check (source_type in ('stock_entry', 'existing_employee_balance'));

alter table public.deliveries
  add column record_source text not null default 'stock_delivery',
  add constraint deliveries_record_source_check
    check (record_source in ('stock_delivery', 'existing_employee_balance'));

create or replace function private.move_returned_lot_to_current_base()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target_base uuid := private.base_context_id();
  v_quantity integer;
  v_origin uuid;
  v_destination_id uuid;
  v_lot public.material_lots;
begin
  if v_target_base is null or v_target_base = old.base_id or new.available_quantity <= old.available_quantity then
    return new;
  end if;
  v_quantity := new.available_quantity - old.available_quantity;
  v_origin := coalesce(old.origin_lot_id, old.id);
  select * into v_lot from public.material_lots where id = old.id;

  new.received_quantity := old.received_quantity - v_quantity;
  if new.received_quantity < old.available_quantity then
    raise exception 'A quantidade retornada ultrapassa o saldo rastreável do lote';
  end if;
  new.available_quantity := old.available_quantity;

  insert into public.material_lots as existing_lot (
    organization_id, material_id, variant_id, lot_number, received_quantity,
    available_quantity, entry_date, manufactured_at, expires_at, supplier_id,
    invoice_number, notes, invoice_file_path, invoice_id, unit_cost,
    test_performed_at, test_expires_at, test_report_number, test_number,
    ca_number, ca_expires_at, base_id, source_type, origin_lot_id
  ) values (
    v_lot.organization_id, v_lot.material_id, v_lot.variant_id, v_lot.lot_number,
    v_quantity, v_quantity, v_lot.entry_date, v_lot.manufactured_at, v_lot.expires_at,
    v_lot.supplier_id, v_lot.invoice_number,
    concat_ws(' · ', nullif(v_lot.notes, ''), 'Retornado para outra base'),
    v_lot.invoice_file_path, v_lot.invoice_id, v_lot.unit_cost,
    v_lot.test_performed_at, v_lot.test_expires_at, v_lot.test_report_number,
    v_lot.test_number, v_lot.ca_number, v_lot.ca_expires_at, v_target_base,
    v_lot.source_type, v_origin
  )
  on conflict (organization_id, material_id, base_id, lot_number, origin_lot_id)
    where origin_lot_id is not null
  do update set
    received_quantity = existing_lot.received_quantity + excluded.received_quantity,
    available_quantity = existing_lot.available_quantity + excluded.available_quantity,
    source_type = excluded.source_type
  returning id into v_destination_id;
  return new;
end;
$$;
revoke all on function private.move_returned_lot_to_current_base() from public, anon, authenticated, service_role;

create or replace function public.receive_stock_transfer(p_transfer_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_transfer public.stock_transfers;
  v_item record;
  v_source public.material_lots;
  v_origin uuid;
  v_destination_id uuid;
begin
  if auth.uid() is null or not private.current_user_can_access_page('/transfers') then
    raise exception 'Acesso à página de transferências necessário';
  end if;
  select * into v_transfer from public.stock_transfers transfer
  where transfer.id = p_transfer_id and transfer.organization_id = private.current_organization_id()
  for update;
  if not found or v_transfer.status <> 'in_transit' then
    raise exception 'Transferência não está aguardando recebimento';
  end if;
  if not private.can_access_base(v_transfer.destination_base_id) then
    raise exception 'Você não tem acesso à base de destino';
  end if;

  for v_item in
    select item.* from public.stock_transfer_items item
    where item.transfer_id = v_transfer.id and item.organization_id = v_transfer.organization_id
    order by item.created_at
    for update
  loop
    select * into v_source from public.material_lots lot where lot.id = v_item.source_lot_id for update;
    if not found or v_source.organization_id <> v_transfer.organization_id or v_source.base_id <> v_transfer.source_base_id then
      raise exception 'O lote de origem da transferência não corresponde';
    end if;
    if v_source.received_quantity < v_item.quantity then
      raise exception 'Saldo de origem inconsistente para o lote %', v_source.lot_number;
    end if;
    update public.material_lots set received_quantity = received_quantity - v_item.quantity where id = v_source.id;
    v_origin := coalesce(v_source.origin_lot_id, v_source.id);
    select lot.id into v_destination_id from public.material_lots lot
    where lot.organization_id = v_transfer.organization_id
      and lot.material_id = v_source.material_id
      and lot.base_id = v_transfer.destination_base_id
      and lot.lot_number = v_source.lot_number
      and lot.origin_lot_id = v_origin
    for update;
    if v_destination_id is not null then
      update public.material_lots
      set received_quantity = received_quantity + v_item.quantity,
          available_quantity = available_quantity + v_item.quantity,
          source_type = v_source.source_type
      where id = v_destination_id;
    else
      insert into public.material_lots (
        organization_id, material_id, variant_id, lot_number, received_quantity,
        available_quantity, entry_date, manufactured_at, expires_at, supplier_id,
        invoice_number, notes, invoice_file_path, invoice_id, unit_cost,
        test_performed_at, test_expires_at, test_report_number, test_number,
        ca_number, ca_expires_at, base_id, source_type, origin_lot_id
      ) values (
        v_source.organization_id, v_source.material_id, v_source.variant_id, v_source.lot_number,
        v_item.quantity, v_item.quantity, v_source.entry_date, v_source.manufactured_at,
        v_source.expires_at, v_source.supplier_id, v_source.invoice_number,
        concat_ws(' · ', nullif(v_source.notes, ''), 'Transferido entre bases'),
        v_source.invoice_file_path, v_source.invoice_id, v_source.unit_cost,
        v_source.test_performed_at, v_source.test_expires_at, v_source.test_report_number,
        v_source.test_number, v_source.ca_number, v_source.ca_expires_at,
        v_transfer.destination_base_id, v_source.source_type, v_origin
      ) returning id into v_destination_id;
    end if;
    update public.stock_transfer_items set destination_lot_id = v_destination_id where id = v_item.id;
    insert into public.stock_movements (organization_id, base_id, material_id, lot_id, movement_type, quantity, created_by, notes)
    values (v_transfer.organization_id, v_transfer.destination_base_id, v_source.material_id, v_destination_id,
      'transfer', v_item.quantity, auth.uid(), 'Recebimento da transferência ' || v_transfer.id::text);
  end loop;
  update public.stock_transfers
  set status = 'received', received_at = clock_timestamp(), received_by = auth.uid()
  where id = v_transfer.id;
end;
$$;
revoke all on function public.receive_stock_transfer(uuid) from public, anon, service_role;
grant execute on function public.receive_stock_transfer(uuid) to authenticated;

create or replace function public.register_existing_employee_materials(
  p_employee_id uuid,
  p_reason text,
  p_delivered_at date,
  p_items jsonb,
  p_notes text default null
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
  v_item jsonb;
  v_material uuid;
  v_variant uuid;
  v_quantity integer;
  v_index integer := 0;
  v_lot_id uuid;
  v_lot_number text;
  v_date date := coalesce(p_delivered_at, current_date);
  v_notes text;
  v_material_name text;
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

    select material.name into v_material_name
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
      raise exception 'Selecione uma variação ativa para o material %', v_material_name;
    end if;
    if v_variant is not null and not exists (
      select 1 from public.material_variants variant
      where variant.id = v_variant and variant.material_id = v_material
        and variant.organization_id = v_org and variant.active
    ) then
      raise exception 'A variação não pertence ao material ou está inativa';
    end if;

    v_lot_number := 'POSSE-' || replace(v_delivery::text, '-', '') || '-' || lpad(v_index::text, 3, '0');
    insert into public.material_lots (
      organization_id, material_id, variant_id, lot_number, received_quantity,
      available_quantity, entry_date, unit_cost, base_id, source_type, notes
    ) values (
      v_org, v_material, v_variant, v_lot_number, v_quantity,
      0, v_date, 0, v_employee_base, 'existing_employee_balance',
      'Material já em posse do colaborador; lote de regularização, não representa compra ou entrada física.'
    ) returning id into v_lot_id;

    insert into public.delivery_items (
      organization_id, delivery_id, material_id, lot_id, variant_id, quantity, expected_replacement_at
    ) values (
      v_org, v_delivery, v_material, v_lot_id, v_variant, v_quantity,
      nullif(v_item->>'expected_replacement_at', '')::date
    );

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

revoke all on function public.register_existing_employee_materials(uuid, text, date, jsonb, text)
  from public, anon, service_role;
grant execute on function public.register_existing_employee_materials(uuid, text, date, jsonb, text)
  to authenticated;
