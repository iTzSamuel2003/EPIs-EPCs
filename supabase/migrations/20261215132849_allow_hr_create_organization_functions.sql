-- Permite que RH e administração cadastrem nomes de função na própria organização.
-- Edição/exclusão de listas e dados técnicos continuam nas políticas existentes.
create policy "rh can create organization functions"
on public.function_templates
for insert
to authenticated
with check (
  organization_id = private.current_organization_id()
  and private.has_current_organization_role(array['admin', 'rh'])
);
