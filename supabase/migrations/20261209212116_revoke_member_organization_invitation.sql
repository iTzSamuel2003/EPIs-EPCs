drop policy if exists "organization admins manage invitations"
  on public.organization_invitations;

create policy "organization admins read invitations"
  on public.organization_invitations
  for select
  to authenticated
  using (
    organization_id = private.current_organization_id()
    and private.is_current_organization_admin()
  );

create policy "organization admins revoke member invitations"
  on public.organization_invitations
  for update
  to authenticated
  using (
    organization_id = private.current_organization_id()
    and private.is_current_organization_admin()
    and invite_kind = 'member'
    and accepted_at is null
    and revoked_at is null
  )
  with check (
    organization_id = private.current_organization_id()
    and private.is_current_organization_admin()
    and invite_kind = 'member'
    and accepted_at is null
    and revoked_at is not null
    and revoked_by = (select auth.uid())
  );

revoke update on table public.organization_invitations from public, anon, authenticated;
revoke update (revoked_at, revoked_by)
  on table public.organization_invitations from public, anon, authenticated;
grant update (revoked_at, revoked_by)
  on table public.organization_invitations to authenticated;
