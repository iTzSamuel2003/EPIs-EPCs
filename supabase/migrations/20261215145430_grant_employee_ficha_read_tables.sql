-- The employee ficha reads delivery and return headers directly through PostgREST.
-- RLS policies already scope these rows by organization, base, and page access.
-- Restore table-level SELECT only; row visibility remains enforced by RLS.
grant select on table public.deliveries, public.returns to authenticated;

notify pgrst, 'reload schema';
