alter table public.pending_deliveries
  add column if not exists stock_reserved boolean not null default false;

create or replace function public.prepare_delivery_for_signature(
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
  v_pending uuid;
  v_employee_base uuid;
  v_employee_status text;
  v_item jsonb;
  v_item_index integer := 0;
  v_material uuid;
  v_variant uuid;
  v_requested integer;
  v_remaining integer;
  v_take integer;
  v_eligible_quantity bigint;
  v_date date := coalesce(p_delivered_at, current_date);
  v_material_row record;
  v_lot record;
  v_plan jsonb := '[]'::jsonb;
begin
  if v_user is null or v_org is null then raise exception 'Usuário sem organização vinculada'; end if;
  if not private.current_user_can_access_page('/deliveries') then raise exception 'Seu perfil não tem acesso à página de entregas'; end if;
  select employee.base_id, employee.status::text into v_employee_base, v_employee_status
  from public.employees employee
  where employee.id = p_employee_id and employee.organization_id = v_org;
  if not found or v_employee_status = 'terminated' then raise exception 'Funcionário não encontrado ou desligado'; end if;
  if v_employee_base is null then raise exception 'Associe o colaborador a uma base antes de gerar a entrega'; end if;
  if not private.can_access_base(v_employee_base) then raise exception 'Você não tem acesso à base deste colaborador'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_org::text || ':' || v_employee_base::text, 0));
  if p_reason not in ('admission','periodic_change','damaged','lost','role_change','replacement','other') then raise exception 'Motivo de entrega inválido'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Adicione ao menos um material'; end if;
  if length(coalesce(p_notes, '')) > 2000 then raise exception 'Observação acima do limite permitido'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) requests(value)
    group by requests.value->>'material_id', nullif(requests.value->>'variant_id', '')
    having count(*) > 1
  ) then raise exception 'Cada material e variação deve aparecer uma única vez na ficha'; end if;

  for v_item in select requests.value from jsonb_array_elements(p_items) requests(value) loop
    v_item_index := v_item_index + 1;
    v_material := nullif(v_item->>'material_id', '')::uuid;
    v_variant := nullif(v_item->>'variant_id', '')::uuid;
    v_requested := nullif(v_item->>'quantity', '')::integer;
    select * into v_material_row from public.materials where id = v_material and organization_id = v_org and status = 'active';
    if not found then raise exception 'Material não encontrado ou inativo'; end if;
    if v_requested is null or v_requested <= 0 then raise exception 'Quantidade inválida para o material'; end if;
    if lower(v_material_row.name) like '%bota de borracha%' and v_variant is null then raise exception 'Informe a numeração da bota de borracha'; end if;
    if exists (select 1 from public.material_variants where material_id = v_material and organization_id = v_org and active)
      and (v_variant is null or not exists (select 1 from public.material_variants where id = v_variant and material_id = v_material and organization_id = v_org and active)) then
      raise exception 'Selecione a variação do material';
    end if;
    if v_variant is not null and not exists (select 1 from public.material_variants where id = v_variant and material_id = v_material and organization_id = v_org and active) then
      raise exception 'A variação selecionada não pertence ao material ou está inativa';
    end if;

    select coalesce(sum(greatest(lot.available_quantity - coalesce((
      select sum((plan.value->>'quantity')::integer)
      from public.pending_deliveries pending
      cross join lateral jsonb_array_elements(pending.lot_plan) plan(value)
      where pending.organization_id = v_org and pending.status = 'pending_signature' and not pending.stock_reserved
        and (plan.value->>'lot_id')::uuid = lot.id
    ), 0), 0)), 0) into v_eligible_quantity
    from public.material_lots lot
    where lot.organization_id = v_org and lot.base_id = v_employee_base and lot.material_id = v_material
      and (lot.variant_id = v_variant or (lot.variant_id is null and v_variant is null))
      and lot.available_quantity > 0 and (lot.expires_at is null or lot.expires_at >= v_date)
      and (not v_material_row.ca_required or (
        nullif(trim(lot.ca_number), '') is not null and upper(trim(lot.ca_number)) not in ('PENDENTE','N/A')
        and coalesce((select certificate.valid_until from public.ca_certificates certificate where certificate.ca_number = lot.ca_number), lot.ca_expires_at) is not null
        and coalesce((select certificate.valid_until from public.ca_certificates certificate where certificate.ca_number = lot.ca_number), lot.ca_expires_at) >= v_date
        and not exists (select 1 from public.ca_certificates certificate where certificate.ca_number = lot.ca_number and (certificate.status ilike '%cancel%' or certificate.status ilike '%suspens%' or certificate.status ilike '%revog%' or certificate.status ilike '%inativ%' or certificate.status ilike '%inval%' or certificate.status ilike '%vencid%' or certificate.status ilike '%expir%'))
      ))
      and (not v_material_row.test_required or (
        lot.test_performed_at is not null and lot.test_performed_at <= v_date and lot.test_expires_at is not null and lot.test_expires_at >= v_date
        and (not v_material_row.report_required or nullif(trim(lot.test_report_number), '') is not null)
      ));
    if v_eligible_quantity < v_requested then raise exception 'Estoque insuficiente em lotes elegíveis da base do colaborador para o material (%)', v_material_row.name; end if;

    v_remaining := v_requested;
    for v_lot in
      select lot.id,
        greatest(lot.available_quantity - coalesce((
          select sum((plan.value->>'quantity')::integer)
          from public.pending_deliveries pending
          cross join lateral jsonb_array_elements(pending.lot_plan) plan(value)
          where pending.organization_id = v_org and pending.status = 'pending_signature' and not pending.stock_reserved
            and (plan.value->>'lot_id')::uuid = lot.id
        ), 0), 0) as reservable_quantity
      from public.material_lots lot
      where lot.organization_id = v_org and lot.base_id = v_employee_base and lot.material_id = v_material
        and (lot.variant_id = v_variant or (lot.variant_id is null and v_variant is null))
        and lot.available_quantity > 0 and (lot.expires_at is null or lot.expires_at >= v_date)
        and (not v_material_row.ca_required or (
          nullif(trim(lot.ca_number), '') is not null and upper(trim(lot.ca_number)) not in ('PENDENTE','N/A')
          and coalesce((select certificate.valid_until from public.ca_certificates certificate where certificate.ca_number = lot.ca_number), lot.ca_expires_at) is not null
          and coalesce((select certificate.valid_until from public.ca_certificates certificate where certificate.ca_number = lot.ca_number), lot.ca_expires_at) >= v_date
          and not exists (select 1 from public.ca_certificates certificate where certificate.ca_number = lot.ca_number and (certificate.status ilike '%cancel%' or certificate.status ilike '%suspens%' or certificate.status ilike '%revog%' or certificate.status ilike '%inativ%' or certificate.status ilike '%inval%' or certificate.status ilike '%vencid%' or certificate.status ilike '%expir%'))
        ))
        and (not v_material_row.test_required or (
          lot.test_performed_at is not null and lot.test_performed_at <= v_date and lot.test_expires_at is not null and lot.test_expires_at >= v_date
          and (not v_material_row.report_required or nullif(trim(lot.test_report_number), '') is not null)
        ))
      order by lot.expires_at asc nulls last, lot.entry_date asc, lot.created_at asc
      for update
    loop
      exit when v_remaining = 0;
      v_take := least(v_remaining, v_lot.reservable_quantity);
      if v_take <= 0 then continue; end if;
      v_plan := v_plan || jsonb_build_array(jsonb_build_object('item_index', v_item_index, 'material_id', v_material,
        'variant_id', v_variant, 'lot_id', v_lot.id, 'quantity', v_take));
      v_remaining := v_remaining - v_take;
    end loop;
    if v_remaining > 0 then raise exception 'O estoque mudou enquanto a ficha era preparada. Atualize a página e tente novamente.'; end if;
  end loop;

  for v_lot in
    select (plan.value->>'lot_id')::uuid as lot_id, sum((plan.value->>'quantity')::integer)::integer as quantity
    from jsonb_array_elements(v_plan) plan(value)
    group by (plan.value->>'lot_id')::uuid
    order by (plan.value->>'lot_id')::uuid
  loop
    update public.material_lots lot
    set available_quantity = lot.available_quantity - v_lot.quantity
    where lot.id = v_lot.lot_id and lot.organization_id = v_org and lot.base_id = v_employee_base
      and lot.available_quantity >= v_lot.quantity;
    if not found then raise exception 'O saldo do lote mudou; atualize a página e tente novamente'; end if;
  end loop;

  insert into public.pending_deliveries (organization_id, employee_id, requested_by, delivered_at, reason, notes, request_items, lot_plan, stock_reserved)
  values (v_org, p_employee_id, v_user, v_date, p_reason, nullif(trim(p_notes), ''), p_items, v_plan, true)
  returning id into v_pending;
  return v_pending;
end;
$$;
revoke all on function public.prepare_delivery_for_signature(uuid, text, date, jsonb, text) from public, anon;
grant execute on function public.prepare_delivery_for_signature(uuid, text, date, jsonb, text) to authenticated;

create or replace function private.finalize_pending_delivery(
  p_pending_id uuid,
  p_signature_file_path text,
  p_signature_method text,
  p_signer_name text,
  p_signer_cpf text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pending public.pending_deliveries;
  v_delivery uuid;
  v_lot record;
  v_signed_at timestamptz := clock_timestamp();
  v_claim_role text := current_setting('request.jwt.claim.role', true);
begin
  if p_signature_method not in ('whatsapp_link', 'physical_upload') then raise exception 'Forma de assinatura inválida'; end if;
  if p_signature_method = 'whatsapp_link' and v_claim_role <> 'service_role' then raise exception 'Assinatura digital não autorizada'; end if;
  if p_signature_method = 'physical_upload' and auth.uid() is null then raise exception 'Entre novamente para confirmar a ficha física'; end if;
  if nullif(trim(p_signature_file_path), '') is null or nullif(trim(p_signer_name), '') is null or p_signer_cpf is null or p_signer_cpf !~ '^[0-9]{11}$' then raise exception 'Dados da assinatura inválidos'; end if;

  select * into v_pending from public.pending_deliveries where id = p_pending_id for update;
  if not found or v_pending.status <> 'pending_signature' then raise exception 'Esta ficha não está mais pendente de assinatura'; end if;
  if p_signature_method = 'physical_upload' and (auth.uid() <> v_pending.requested_by or private.current_organization_id() is distinct from v_pending.organization_id) then raise exception 'Somente o responsável que criou a ficha pode confirmar a assinatura física'; end if;
  if p_signature_method = 'whatsapp_link' and v_pending.requested_by is null then raise exception 'Responsável da ficha inválido'; end if;
  if p_signature_method = 'physical_upload' and p_signature_file_path not like v_pending.organization_id::text || '/' || v_pending.id::text || '/physical-%' then raise exception 'Arquivo de assinatura fora do caminho permitido'; end if;
  if p_signature_method = 'whatsapp_link' and p_signature_file_path not like v_pending.organization_id::text || '/' || v_pending.id::text || '/whatsapp-signature-%' then raise exception 'Arquivo de assinatura fora do caminho permitido'; end if;

  if v_pending.stock_reserved then
    for v_lot in
      select (plan.value->>'lot_id')::uuid as lot_id, sum((plan.value->>'quantity')::integer)::integer as quantity
      from jsonb_array_elements(v_pending.lot_plan) plan(value)
      group by (plan.value->>'lot_id')::uuid
      order by (plan.value->>'lot_id')::uuid
    loop
      update public.material_lots lot
      set available_quantity = lot.available_quantity + v_lot.quantity
      where lot.id = v_lot.lot_id and lot.organization_id = v_pending.organization_id
        and lot.available_quantity + v_lot.quantity <= lot.received_quantity;
      if not found then raise exception 'Não foi possível validar a reserva do lote para concluir a entrega'; end if;
    end loop;
  end if;

  perform set_config('request.jwt.claim.sub', v_pending.requested_by::text, true);
  v_delivery := public.register_delivery(v_pending.employee_id, v_pending.reason, v_pending.delivered_at,
    v_pending.request_items, v_pending.notes, v_pending.lot_plan);
  update public.deliveries
  set term_file_path = p_signature_file_path, term_uploaded_at = v_signed_at,
      term_uploaded_by = case when p_signature_method = 'physical_upload' then v_pending.requested_by else null end,
      term_signature_method = p_signature_method, term_signed_at = v_signed_at,
      term_signer_name = trim(p_signer_name), term_signer_cpf = p_signer_cpf
  where id = v_delivery and organization_id = v_pending.organization_id;
  update public.pending_deliveries
  set status = 'completed', completed_delivery_id = v_delivery, signed_at = v_signed_at, stock_reserved = false
  where id = v_pending.id;
  return v_delivery;
end;
$$;
revoke all on function private.finalize_pending_delivery(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function private.finalize_pending_delivery(uuid, text, text, text, text) to service_role;

create or replace function private.cancel_pending_delivery_internal(p_pending_delivery_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pending public.pending_deliveries;
  v_lot record;
begin
  if auth.uid() is null then raise exception 'Entre novamente para cancelar a ficha'; end if;
  select * into v_pending from public.pending_deliveries where id = p_pending_delivery_id for update;
  if not found or v_pending.status <> 'pending_signature' then raise exception 'Esta ficha não está mais pendente'; end if;
  if v_pending.requested_by <> auth.uid() or private.current_organization_id() is distinct from v_pending.organization_id then raise exception 'Somente quem criou a ficha pode cancelá-la'; end if;

  if v_pending.stock_reserved then
    for v_lot in
      select (plan.value->>'lot_id')::uuid as lot_id, sum((plan.value->>'quantity')::integer)::integer as quantity
      from jsonb_array_elements(v_pending.lot_plan) plan(value)
      group by (plan.value->>'lot_id')::uuid
      order by (plan.value->>'lot_id')::uuid
    loop
      update public.material_lots lot
      set available_quantity = lot.available_quantity + v_lot.quantity
      where lot.id = v_lot.lot_id and lot.organization_id = v_pending.organization_id
        and lot.available_quantity + v_lot.quantity <= lot.received_quantity;
      if not found then raise exception 'Não foi possível liberar a reserva do lote'; end if;
    end loop;
  end if;

  update public.pending_deliveries set status = 'cancelled', stock_reserved = false where id = v_pending.id;
end;
$$;
revoke all on function private.cancel_pending_delivery_internal(uuid) from public, anon, authenticated, service_role;

create or replace function private.expire_pending_delivery_reservations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pending public.pending_deliveries;
  v_lot record;
  v_now timestamptz := clock_timestamp();
  v_expired_count integer := 0;
begin
  for v_pending in
    select pending.*
    from public.pending_deliveries pending
    where pending.status = 'pending_signature'
      and exists (
        select 1
        from public.term_signature_links link
        where link.pending_delivery_id = pending.id
          and link.used_at is null
          and link.revoked_at is null
          and link.expires_at <= v_now
      )
      and not exists (
        select 1
        from public.term_signature_links link
        where link.pending_delivery_id = pending.id
          and link.used_at is null
          and link.revoked_at is null
          and link.expires_at > v_now
      )
    order by pending.created_at
    for update of pending skip locked
  loop
    begin
      if v_pending.stock_reserved then
        for v_lot in
          select (plan.value->>'lot_id')::uuid as lot_id,
            sum((plan.value->>'quantity')::integer)::integer as quantity
          from jsonb_array_elements(v_pending.lot_plan) plan(value)
          group by (plan.value->>'lot_id')::uuid
          order by (plan.value->>'lot_id')::uuid
        loop
          update public.material_lots lot
          set available_quantity = lot.available_quantity + v_lot.quantity
          where lot.id = v_lot.lot_id
            and lot.organization_id = v_pending.organization_id
            and lot.available_quantity + v_lot.quantity <= lot.received_quantity;
          if not found then raise exception 'Could not release reserved quantity for lot %', v_lot.lot_id; end if;
        end loop;
      end if;

      update public.pending_deliveries pending
      set status = 'cancelled', stock_reserved = false
      where pending.id = v_pending.id and pending.status = 'pending_signature';
      if found then v_expired_count := v_expired_count + 1; end if;
    exception when others then
      raise warning 'Could not expire pending delivery %: %', v_pending.id, sqlerrm;
    end;
  end loop;

  return v_expired_count;
end;
$$;
revoke all on function private.expire_pending_delivery_reservations() from public, anon, authenticated, service_role;
grant execute on function private.expire_pending_delivery_reservations() to postgres;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

select cron.schedule(
  'expire-pending-delivery-reservations',
  '* * * * *',
  'select private.expire_pending_delivery_reservations();'
);

select cron.schedule(
  'cleanup-pending-delivery-cron-history',
  '17 3 * * *',
  $$
    delete from cron.job_run_details
    where jobid = (
      select jobid from cron.job
      where jobname = 'expire-pending-delivery-reservations'
    )
      and start_time < clock_timestamp() - interval '30 days';
  $$
);
