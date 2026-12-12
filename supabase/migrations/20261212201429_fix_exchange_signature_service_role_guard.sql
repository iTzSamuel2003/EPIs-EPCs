-- Os grants autorizam o backend; as chaves secretas novas nao sao JWTs.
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
begin
  if p_signature_method not in ('whatsapp_link', 'physical_upload') then raise exception 'Forma de assinatura inválida'; end if;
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
