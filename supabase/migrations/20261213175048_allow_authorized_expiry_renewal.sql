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
    or (v_pending.cancellation_reason is not null and v_pending.cancellation_reason <> 'expired') then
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
