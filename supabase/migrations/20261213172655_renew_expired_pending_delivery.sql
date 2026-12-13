alter table public.pending_deliveries
  add column if not exists cancellation_reason text
  check (cancellation_reason in ('manual', 'expired'));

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
  if v_pending.requested_by <> auth.uid() or private.current_organization_id() is distinct from v_pending.organization_id then
    raise exception 'Somente quem criou a ficha pode cancelá-la';
  end if;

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

  update public.pending_deliveries
  set status = 'cancelled', stock_reserved = false, cancellation_reason = 'manual'
  where id = v_pending.id;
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
        select 1 from public.term_signature_links link
        where link.pending_delivery_id = pending.id
          and link.used_at is null and link.revoked_at is null and link.expires_at <= v_now
      )
      and not exists (
        select 1 from public.term_signature_links link
        where link.pending_delivery_id = pending.id
          and link.used_at is null and link.revoked_at is null and link.expires_at > v_now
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
      set status = 'cancelled', stock_reserved = false, cancellation_reason = 'expired'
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

create or replace function public.renew_expired_pending_delivery(p_pending_delivery_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pending public.pending_deliveries;
  v_employee public.employees;
  v_temporary_id uuid;
  v_new_lot_plan jsonb;
  v_new_request_items jsonb;
  v_org uuid := private.current_organization_id();
begin
  if auth.uid() is null or v_org is null
    or not private.current_user_can_access_page('/deliveries') then
    raise exception 'Acesso à página de entregas necessário';
  end if;

  select * into v_pending
  from public.pending_deliveries pending
  where pending.id = p_pending_delivery_id
    and pending.organization_id = v_org
  for update;
  if not found or v_pending.status <> 'cancelled'
    or v_pending.cancellation_reason is distinct from 'expired'
    or v_pending.requested_by is distinct from auth.uid() then
    raise exception 'Esta ficha não está disponível para renovação do link';
  end if;

  if not exists (
    select 1 from public.term_signature_links link
    where link.pending_delivery_id = v_pending.id
      and link.expires_at <= clock_timestamp()
      and link.used_at is null and link.revoked_at is null
  ) or exists (
    select 1 from public.term_signature_links link
    where link.pending_delivery_id = v_pending.id
      and link.expires_at > clock_timestamp()
      and link.used_at is null and link.revoked_at is null
  ) then
    raise exception 'A ficha não tem um link expirado disponível para renovação';
  end if;

  if v_pending.exchange_return_id is not null and not exists (
    select 1 from public.returns return_record
    where return_record.id = v_pending.exchange_return_id
      and return_record.organization_id = v_org
      and return_record.employee_id = v_pending.employee_id
      and return_record.term_signed_at is null
  ) then
    raise exception 'A devolução vinculada já foi assinada ou não está mais disponível';
  end if;

  select * into v_employee
  from public.employees employee
  where employee.id = v_pending.employee_id and employee.organization_id = v_org;
  if not found or coalesce(v_employee.status::text, '') <> 'active' then
    raise exception 'O colaborador não está ativo para receber uma nova ficha';
  end if;
  if v_employee.base_id is null or not private.can_access_base(v_employee.base_id) then
    raise exception 'Você não tem acesso à base deste colaborador';
  end if;

  perform set_config('app.current_base_id', v_employee.base_id::text, true);
  select coalesce(jsonb_agg(
    request.value || jsonb_build_object(
      'expected_replacement_at',
      case when material.replacement_interval_days is null then null
        else to_char(current_date + material.replacement_interval_days, 'YYYY-MM-DD') end
    ) order by request.ordinality
  ), '[]'::jsonb)
  into v_new_request_items
  from jsonb_array_elements(v_pending.request_items) with ordinality request(value, ordinality)
  left join public.materials material
    on material.id = nullif(request.value->>'material_id', '')::uuid
    and material.organization_id = v_org;

  v_temporary_id := public.prepare_delivery_for_signature(
    v_pending.employee_id, v_pending.reason, current_date, v_new_request_items, v_pending.notes
  );

  select pending.lot_plan into v_new_lot_plan
  from public.pending_deliveries pending
  where pending.id = v_temporary_id and pending.organization_id = v_org
  for update;
  if v_new_lot_plan is null then raise exception 'Não foi possível reservar novamente os materiais'; end if;

  update public.pending_deliveries
  set status = 'pending_signature',
      delivered_at = current_date,
      request_items = v_new_request_items,
      lot_plan = v_new_lot_plan,
      stock_reserved = true,
      cancellation_reason = null,
      snapshot = null
  where id = v_pending.id;

  delete from public.pending_deliveries
  where id = v_temporary_id and organization_id = v_org;
  return v_pending.id;
end;
$$;
revoke all on function public.renew_expired_pending_delivery(uuid) from public, anon, service_role;
grant execute on function public.renew_expired_pending_delivery(uuid) to authenticated;
