-- Keep the exposed RPC signatures stable while moving privileged implementations
-- out of the PostgREST-exposed schema. Each implementation retains its existing
-- authorization checks and empty search_path.

alter function public.confirm_pending_delivery_physical(uuid, text)
  rename to confirm_pending_delivery_physical_rpc_definer_impl_20261215;
alter function public.confirm_pending_delivery_physical_rpc_definer_impl_20261215(uuid, text)
  set schema private;

alter function public.prepare_delivery_exchange_for_signature(uuid, text, date, jsonb, text, text, jsonb)
  rename to prepare_delivery_exchange_for_signature_rpc_definer_impl_202612;
alter function public.prepare_delivery_exchange_for_signature_rpc_definer_impl_202612(uuid, text, date, jsonb, text, text, jsonb)
  set schema private;

alter function public.prepare_delivery_for_signature(uuid, text, date, jsonb, text)
  rename to prepare_delivery_for_signature_rpc_definer_impl_20261215;
alter function public.prepare_delivery_for_signature_rpc_definer_impl_20261215(uuid, text, date, jsonb, text)
  set schema private;

alter function public.receive_stock_transfer(uuid)
  rename to receive_stock_transfer_rpc_definer_impl_20261215;
alter function public.receive_stock_transfer_rpc_definer_impl_20261215(uuid)
  set schema private;

alter function public.register_existing_employee_materials(uuid, text, date, jsonb, text)
  rename to register_existing_employee_materials_rpc_definer_impl_20261215;
alter function public.register_existing_employee_materials_rpc_definer_impl_20261215(uuid, text, date, jsonb, text)
  set schema private;

alter function public.renew_expired_pending_delivery(uuid)
  rename to renew_expired_pending_delivery_rpc_definer_impl_20261215;
alter function public.renew_expired_pending_delivery_rpc_definer_impl_20261215(uuid)
  set schema private;

alter function private.confirm_pending_delivery_physical_rpc_definer_impl_20261215(uuid, text)
  security definer set search_path = '';
alter function private.prepare_delivery_exchange_for_signature_rpc_definer_impl_202612(uuid, text, date, jsonb, text, text, jsonb)
  security definer set search_path = '';
alter function private.prepare_delivery_for_signature_rpc_definer_impl_20261215(uuid, text, date, jsonb, text)
  security definer set search_path = '';
alter function private.receive_stock_transfer_rpc_definer_impl_20261215(uuid)
  security definer set search_path = '';
alter function private.register_existing_employee_materials_rpc_definer_impl_20261215(uuid, text, date, jsonb, text)
  security definer set search_path = '';
alter function private.renew_expired_pending_delivery_rpc_definer_impl_20261215(uuid)
  security definer set search_path = '';

revoke all on function private.confirm_pending_delivery_physical_rpc_definer_impl_20261215(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function private.confirm_pending_delivery_physical_rpc_definer_impl_20261215(uuid, text)
  to authenticated;

revoke all on function private.prepare_delivery_exchange_for_signature_rpc_definer_impl_202612(uuid, text, date, jsonb, text, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function private.prepare_delivery_exchange_for_signature_rpc_definer_impl_202612(uuid, text, date, jsonb, text, text, jsonb)
  to authenticated;

revoke all on function private.prepare_delivery_for_signature_rpc_definer_impl_20261215(uuid, text, date, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function private.prepare_delivery_for_signature_rpc_definer_impl_20261215(uuid, text, date, jsonb, text)
  to authenticated, service_role;

revoke all on function private.receive_stock_transfer_rpc_definer_impl_20261215(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.receive_stock_transfer_rpc_definer_impl_20261215(uuid)
  to authenticated;

revoke all on function private.register_existing_employee_materials_rpc_definer_impl_20261215(uuid, text, date, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function private.register_existing_employee_materials_rpc_definer_impl_20261215(uuid, text, date, jsonb, text)
  to authenticated;

revoke all on function private.renew_expired_pending_delivery_rpc_definer_impl_20261215(uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.renew_expired_pending_delivery_rpc_definer_impl_20261215(uuid)
  to authenticated;

create function public.confirm_pending_delivery_physical(
  p_pending_delivery_id uuid,
  p_signature_file_path text
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.confirm_pending_delivery_physical_rpc_definer_impl_20261215($1, $2);
$$;
revoke all on function public.confirm_pending_delivery_physical(uuid, text) from public, anon, service_role;
grant execute on function public.confirm_pending_delivery_physical(uuid, text) to authenticated;

create function public.prepare_delivery_exchange_for_signature(
  p_employee_id uuid,
  p_delivery_reason text,
  p_delivered_at date,
  p_delivery_items jsonb,
  p_notes text,
  p_return_reason text,
  p_return_items jsonb
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.prepare_delivery_exchange_for_signature_rpc_definer_impl_202612(
    $1, $2, $3, $4, $5, $6, $7
  );
$$;
revoke all on function public.prepare_delivery_exchange_for_signature(uuid, text, date, jsonb, text, text, jsonb)
  from public, anon, service_role;
grant execute on function public.prepare_delivery_exchange_for_signature(uuid, text, date, jsonb, text, text, jsonb)
  to authenticated;

create function public.prepare_delivery_for_signature(
  p_employee_id uuid,
  p_reason text,
  p_delivered_at date,
  p_items jsonb,
  p_notes text default null::text
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.prepare_delivery_for_signature_rpc_definer_impl_20261215(
    $1, $2, $3, $4, $5
  );
$$;
revoke all on function public.prepare_delivery_for_signature(uuid, text, date, jsonb, text)
  from public, anon;
grant execute on function public.prepare_delivery_for_signature(uuid, text, date, jsonb, text)
  to authenticated, service_role;

create function public.receive_stock_transfer(p_transfer_id uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  select private.receive_stock_transfer_rpc_definer_impl_20261215($1);
$$;
revoke all on function public.receive_stock_transfer(uuid) from public, anon, service_role;
grant execute on function public.receive_stock_transfer(uuid) to authenticated;

create function public.register_existing_employee_materials(
  p_employee_id uuid,
  p_reason text,
  p_delivered_at date,
  p_items jsonb,
  p_notes text default null::text
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.register_existing_employee_materials_rpc_definer_impl_20261215(
    $1, $2, $3, $4, $5
  );
$$;
revoke all on function public.register_existing_employee_materials(uuid, text, date, jsonb, text)
  from public, anon, service_role;
grant execute on function public.register_existing_employee_materials(uuid, text, date, jsonb, text)
  to authenticated;

create function public.renew_expired_pending_delivery(p_pending_delivery_id uuid)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.renew_expired_pending_delivery_rpc_definer_impl_20261215($1);
$$;
revoke all on function public.renew_expired_pending_delivery(uuid) from public, anon, service_role;
grant execute on function public.renew_expired_pending_delivery(uuid) to authenticated;

notify pgrst, 'reload schema';
