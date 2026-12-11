"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Ban, Check, ChevronDown, Copy, LockKeyhole, Mail, RefreshCw, RotateCcw, Save, Shield, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { getCurrentOrganizationProfile } from "@/lib/organization-context";
import { FeedbackMessage } from "@/components/feedback-message";
import { PAGE_PERMISSIONS, rolePageDefaults } from "@/lib/access-control";
import styles from "./users.module.css";

type Role = "admin" | "rh" | "tst" | "almoxarife" | "user";
type ManagedRole = Exclude<Role, "admin">;
type Member = { id: string; full_name: string; role: Role; customPaths: string[] | null };
type PendingInvitation = { id: string; email: string; role: Role; created_at: string; expires_at: string; base_ids?: string[] };
type InviteBase = { id: string; name: string };
type RoleAccess = Record<ManagedRole, string[]>;
const roles: ManagedRole[] = ["rh", "tst", "almoxarife", "user"];
const roleLabel: Record<Role, string> = { admin: "Administrador", rh: "RH", tst: "TST", almoxarife: "Almoxarife", user: "Usuário" };
const roleDescription: Record<ManagedRole, string> = { rh: "Rotinas de pessoal, entregas e acompanhamento dos colaboradores.", tst: "Materiais, estoque, ensaios e rotinas de segurança.", almoxarife: "Entradas, materiais, estoque e movimentações nas bases atribuídas.", user: "Acesso básico ao painel e à central de ajuda." };
const pageGroups = [
  { label: "Visão geral", paths: ["/"] },
  { label: "Cadastros", paths: ["/bases", "/materials", "/employees", "/teams", "/units", "/variants", "/function-templates"] },
  { label: "Operações", paths: ["/entries", "/deliveries", "/returns", "/discounts", "/requests", "/stock", "/validities"] },
  { label: "Recursos Humanos", paths: ["/attendance", "/employee-history", "/asos"] },
  { label: "Conformidade", paths: ["/ca", "/contract-requirements", "/tests", "/training-compliance", "/compliance"] },
  { label: "Gestão e suporte", paths: ["/costs", "/reports", "/movements", "/audit", "/settings", "/help"] },
];
const pageLabel = new Map<string, string>(PAGE_PERMISSIONS.map(([path, label]) => [path, label]));
const emptyRoleAccess = (): RoleAccess => ({ rh: [...rolePageDefaults.rh], tst: [...rolePageDefaults.tst], almoxarife: [...rolePageDefaults.almoxarife], user: [...rolePageDefaults.user] });
const formatInvitationDate = (value: string) => new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));

export default function UsersSettingsPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [roleAccess, setRoleAccess] = useState<RoleAccess>(emptyRoleAccess);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("user");
  const [invitePaths, setInvitePaths] = useState<string[]>([...rolePageDefaults.user]);
  const [inviteBases, setInviteBases] = useState<InviteBase[]>([]);
  const [inviteBaseIds, setInviteBaseIds] = useState<string[]>([]);
  const [inviteBaseError, setInviteBaseError] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [pendingInvitations, setPendingInvitations] = useState<PendingInvitation[]>([]);
  const [pendingInvitationsError, setPendingInvitationsError] = useState("");
  const [refreshingInvitations, setRefreshingInvitations] = useState(false);
  const [cancelingInvitationId, setCancelingInvitationId] = useState("");
  const [confirmingInvitationId, setConfirmingInvitationId] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [expandedRole, setExpandedRole] = useState<ManagedRole | null>(null);
  const [expandedMember, setExpandedMember] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [search, setSearch] = useState("");
  const [viewerId, setViewerId] = useState("");

  const filteredMembers = useMemo(() => members.filter((member) => member.full_name.toLocaleLowerCase("pt-BR").includes(search.toLocaleLowerCase("pt-BR"))), [members, search]);

  useEffect(() => { void load(); }, []);

  async function load() {
    setLoading(true);
    setError("");
    const supabase = createClient();
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (!auth.user) { setError(authError?.message || "Sua sessão expirou. Entre novamente."); setLoading(false); return; }
    const { data: profile, error: profileError } = await getCurrentOrganizationProfile(supabase, auth.user.id, auth.user.user_metadata?.full_name);
    if (profileError || !profile?.organization_id || profile.role !== "admin") { setError("Somente administradores podem gerenciar os acessos da organização."); setLoading(false); return; }
    setViewerId(auth.user.id);
    setOrganizationId(profile.organization_id);
    const [memberResult, roleResult, overrideResult, invitationResult, baseResult] = await Promise.all([
      supabase.from("profiles").select("id,full_name,role").eq("organization_id", profile.organization_id).order("full_name"),
      supabase.from("organization_role_access").select("role,page_paths").eq("organization_id", profile.organization_id),
      supabase.from("profile_access_overrides").select("profile_id,page_paths").eq("organization_id", profile.organization_id),
      supabase.from("organization_invitations").select("id,email,role,created_at,expires_at,base_ids").eq("organization_id", profile.organization_id).eq("invite_kind", "member").is("accepted_at", null).is("revoked_at", null).gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(30),
      supabase.from("organization_bases").select("id,name").eq("organization_id", profile.organization_id).eq("is_active", true).order("name"),
    ]);
    if (memberResult.error || roleResult.error || overrideResult.error) {
      setError("Não foi possível carregar todos os acessos. Confira se a atualização do banco de dados foi aplicada.");
      setLoading(false);
      return;
    }
    const nextRoles = emptyRoleAccess();
    for (const row of roleResult.data ?? []) if (row.role in nextRoles) nextRoles[row.role as ManagedRole] = row.page_paths ?? [];
    const overrides = new Map((overrideResult.data ?? []).map((row) => [row.profile_id, row.page_paths ?? []]));
    setRoleAccess(nextRoles);
    setInvitePaths([...nextRoles.user]);
    setInviteBases((baseResult.data ?? []) as InviteBase[]);
    setInviteBaseError(baseResult.error ? "Não foi possível carregar as bases. Atualize a página antes de convidar uma TST." : "");
    setMembers((memberResult.data ?? []).map((member) => ({ id: member.id, full_name: member.full_name || "Usuário sem nome", role: member.role as Role, customPaths: member.role === "admin" ? null : overrides.get(member.id) ?? null })));
    if (invitationResult.error) {
      setPendingInvitationsError("Não foi possível carregar os convites pendentes desta organização.");
      setPendingInvitations([]);
    } else {
      setPendingInvitationsError("");
      setPendingInvitations((invitationResult.data ?? []) as PendingInvitation[]);
    }
    setLoading(false);
  }

  async function refreshPendingInvitations(targetOrganizationId = organizationId) {
    if (!targetOrganizationId) return;
    setRefreshingInvitations(true);
    try {
      const { data, error: invitationError } = await createClient()
        .from("organization_invitations")
        .select("id,email,role,created_at,expires_at,base_ids")
        .eq("organization_id", targetOrganizationId)
        .eq("invite_kind", "member")
        .is("accepted_at", null)
        .is("revoked_at", null)
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(30);
      if (invitationError) {
        setPendingInvitationsError("Não foi possível atualizar a lista de convites pendentes.");
      } else {
        setPendingInvitationsError("");
        setPendingInvitations((data ?? []) as PendingInvitation[]);
      }
    } catch {
      setPendingInvitationsError("Não foi possível atualizar a lista de convites pendentes.");
    } finally {
      setRefreshingInvitations(false);
    }
  }

  function effectivePaths(member: Member) {
    if (member.role === "admin") return PAGE_PERMISSIONS.map(([path]) => path);
    return member.customPaths ?? roleAccess[member.role];
  }

  async function saveRole(role: ManagedRole) {
    setSaving(true); setError(""); setSuccess("");
    const { data: auth } = await createClient().auth.getUser();
    const supabase = createClient();
    const { data: profile } = auth.user ? await getCurrentOrganizationProfile(supabase, auth.user.id, auth.user.user_metadata?.full_name) : { data: null };
    if (!profile?.organization_id) { setError("Não foi possível identificar a organização."); setSaving(false); return; }
    const { error: saveError } = await createClient().from("organization_role_access").upsert({ organization_id: profile.organization_id, role, page_paths: roleAccess[role], updated_at: new Date().toISOString() }, { onConflict: "organization_id,role" });
    if (saveError) setError("Não foi possível salvar o acesso padrão deste perfil.");
    else { setSuccess(`Acesso padrão de ${roleLabel[role]} atualizado.`); setExpandedRole(null); }
    setSaving(false);
  }

  async function saveMember(member: Member) {
    setSaving(true); setError(""); setSuccess("");
    const supabase = createClient();
    const { error: roleError } = await supabase.from("profiles").update({ role: member.role }).eq("id", member.id);
    if (roleError) { setError("Não foi possível atualizar o perfil do usuário."); setSaving(false); return; }
    if (member.role !== "admin" && member.customPaths !== null) {
      const { data: auth } = await supabase.auth.getUser();
      const { data: profile } = auth.user ? await getCurrentOrganizationProfile(supabase, auth.user.id, auth.user.user_metadata?.full_name) : { data: null };
      if (!profile?.organization_id) { setError("Não foi possível identificar a organização."); setSaving(false); return; }
      const { error: accessError } = await supabase.from("profile_access_overrides").upsert({ organization_id: profile.organization_id, profile_id: member.id, page_paths: member.customPaths, updated_at: new Date().toISOString() }, { onConflict: "profile_id" });
      if (accessError) { setError("O perfil foi atualizado, mas não foi possível salvar os acessos personalizados."); setSaving(false); return; }
    } else {
      const { error: clearError } = await supabase.from("profile_access_overrides").delete().eq("profile_id", member.id);
      if (clearError) { setError("O perfil foi atualizado, mas não foi possível restaurar o padrão de acesso."); setSaving(false); return; }
    }
    setSuccess(member.role === "admin" ? "Perfil atualizado. Administradores mantêm acesso completo." : member.customPaths === null ? "Perfil atualizado; este usuário seguirá o padrão da função." : "Perfil e acessos individuais atualizados.");
    setSaving(false);
  }

  async function createInvite() {
    if (!email.trim()) { setError("Informe o e-mail do usuário."); return; }
    if (inviteRole === "tst" && inviteBaseError) { setError(inviteBaseError); return; }
    if (inviteRole === "tst" && inviteBaseIds.length === 0) { setError("Selecione pelo menos uma base para o acesso TST."); return; }
    setSaving(true); setError(""); setSuccess(""); setInviteLink("");
    try {
      const response = await fetch("/api/organization-invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          role: inviteRole,
          page_paths: inviteRole === "admin" ? PAGE_PERMISSIONS.map(([path]) => path) : invitePaths,
          base_ids: inviteRole === "tst" ? inviteBaseIds : [],
        }),
      });
      const result = await response.json().catch(() => null) as {
        error?: string;
        invitationCreated?: boolean;
        invitationUrl?: string;
        emailSent?: boolean;
        emailMessage?: string;
      } | null;

      if (result?.invitationCreated && result.invitationUrl) {
        setInviteLink(result.invitationUrl);
        await refreshPendingInvitations();
        if (result.emailSent) {
          setSuccess(result.emailMessage || `Convite enviado para ${email.trim()}.`);
          setEmail("");
        } else {
          setSuccess("Convite criado; use o link abaixo para enviá-lo manualmente.");
          setError(result.emailMessage || "O e-mail automático não foi confirmado pelo provedor.");
        }
        return;
      }

      if (result?.error?.toLocaleLowerCase("pt-BR").includes("convite pendente")) {
        await refreshPendingInvitations();
      }
      setError(result?.error || "Não foi possível enviar o convite.");
    } catch {
      setError("Não foi possível confirmar o resultado do envio. Verifique com o destinatário antes de tentar novamente.");
    } finally { setSaving(false); }
  }

  async function cancelInvite(invitation: PendingInvitation) {
    setCancelingInvitationId(invitation.id);
    setError("");
    setSuccess("");
    try {
      const response = await fetch("/api/organization-invitations", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invitation_id: invitation.id }),
      });
      const result = await response.json().catch(() => null) as { canceled?: boolean; error?: string } | null;
      if (!response.ok || !result?.canceled) {
        setError(result?.error || "Não foi possível cancelar o convite. Ele continua ativo.");
        if (response.status === 404) await refreshPendingInvitations();
        return;
      }

      setEmail(invitation.email);
      setInviteLink("");
      setConfirmingInvitationId("");
      setSuccess(`Convite de ${invitation.email} cancelado. O link anterior deixou de funcionar; agora você pode enviar um novo.`);
      await refreshPendingInvitations();
    } catch {
      setError("Não foi possível confirmar o cancelamento. Atualize a lista antes de tentar novamente.");
    } finally {
      setCancelingInvitationId("");
    }
  }

  async function copyInvite() {
    if (!inviteLink) return;
    await navigator.clipboard.writeText(inviteLink);
    setError("");
    setSuccess("Link copiado para a área de transferência.");
  }

  function updateMember(id: string, update: Partial<Member>) {
    setMembers((current) => current.map((member) => member.id === id ? { ...member, ...update } : member));
  }

  if (loading) return <main className="module-shell"><div className="module-loading" role="status">Carregando usuários e acessos...</div></main>;

  return (
    <main className="module-shell access-management-page">
      <header className="module-header">
        <div><Link className="employee-back-link" href="/settings"><ArrowLeft size={14} /> Configurações</Link><p className="eyebrow">ADMINISTRAÇÃO DA ORGANIZAÇÃO</p><h1>Usuários e acessos</h1><p className="module-subtitle">Defina o padrão de cada função e personalize o acesso de pessoas específicas.</p></div>
      </header>
      {error && <FeedbackMessage>{error}</FeedbackMessage>}{success && <FeedbackMessage kind="success">{success}</FeedbackMessage>}

      <section className="panel access-panel access-invite-panel" aria-labelledby="invite-title">
        <div className="access-panel-heading"><div className="access-heading-icon"><UserPlus size={20} /></div><div><h2 id="invite-title">Convidar usuário</h2><p>Envie o convite por e-mail e acompanhe ou cancele links que ainda estão pendentes.</p></div></div>

        <section className="access-pending-invitations" aria-labelledby="pending-invitations-title">
          <div className="access-pending-heading"><div><h3 id="pending-invitations-title">Convites pendentes <span className="access-count">{pendingInvitations.length}</span></h3><p>Links ativos desta organização. Cancele um convite antes de gerar outro para o mesmo e-mail.</p></div><button className="secondary-button access-refresh-invitations" type="button" onClick={() => void refreshPendingInvitations()} disabled={refreshingInvitations} aria-label="Atualizar convites pendentes"><RefreshCw size={15} className={refreshingInvitations ? "is-spinning" : undefined} />{refreshingInvitations ? "Atualizando..." : "Atualizar"}</button></div>
          {pendingInvitationsError ? <div className="access-pending-empty access-pending-error" role="status">{pendingInvitationsError}</div> : pendingInvitations.length === 0 ? <div className="access-pending-empty">Nenhum convite pendente para esta organização.</div> : <div className="access-pending-list">
            {pendingInvitations.map((invitation) => {
              const confirming = confirmingInvitationId === invitation.id;
              return <article className="access-pending-row" key={invitation.id}>
                <div className="access-pending-icon"><Mail size={17} /></div>
                <div className="access-pending-copy"><strong>{invitation.email}</strong><span>{roleLabel[invitation.role]}{invitation.base_ids?.length ? ` · Bases: ${invitation.base_ids.map((id) => inviteBases.find((base) => base.id === id)?.name).filter(Boolean).join(", ") || `${invitation.base_ids.length} selecionada(s)`}` : ""} · enviado em {formatInvitationDate(invitation.created_at)} · válido até {formatInvitationDate(invitation.expires_at)}</span></div>
                {confirming ? <div className="access-pending-confirm"><p>O link deixará de funcionar. Depois do cancelamento, o campo de e-mail ficará pronto para você enviar outro convite.</p><div><button className="secondary-button" type="button" onClick={() => setConfirmingInvitationId("")} disabled={Boolean(cancelingInvitationId)}>Manter convite</button><button className="access-revoke-confirm" type="button" onClick={() => void cancelInvite(invitation)} disabled={cancelingInvitationId === invitation.id}><Ban size={14} />{cancelingInvitationId === invitation.id ? "Cancelando..." : "Confirmar cancelamento"}</button></div></div> : <button className="access-revoke-button" type="button" onClick={() => setConfirmingInvitationId(invitation.id)} disabled={saving || Boolean(cancelingInvitationId)}><Ban size={14} /> Cancelar</button>}
              </article>;
            })}
          </div>}
          {pendingInvitationsError && <button className="text-action" type="button" onClick={() => void refreshPendingInvitations()} disabled={refreshingInvitations}><RefreshCw size={14} /> Tentar novamente</button>}
        </section>

        <form className="access-invite-form" onSubmit={(event) => { event.preventDefault(); void createInvite(); }}>
          <div className="access-invite-form-heading"><div><h3>Novo convite</h3><p>Informe o e-mail e escolha o perfil que a pessoa terá ao entrar.</p></div></div>
          <div className="access-invite-fields"><label>E-mail da pessoa<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nome@empresa.com" autoComplete="email" required /></label><label>Perfil inicial<select value={inviteRole} onChange={(event) => { const nextRole = event.target.value as Role; setInviteRole(nextRole); setInvitePaths(nextRole === "admin" ? PAGE_PERMISSIONS.map(([path]) => path) : [...roleAccess[nextRole as ManagedRole]]); setInviteBaseIds(nextRole === "tst" && inviteBases.length === 1 ? [inviteBases[0].id] : []); }}>{[...roles, "admin" as const].map((role) => <option key={role} value={role}>{roleLabel[role]}</option>)}</select></label><div className="access-invite-count"><Check size={17} /><span><strong>{inviteRole === "admin" ? "Acesso completo" : `${invitePaths.length} páginas liberadas`}</strong><small>{inviteRole === "admin" ? "Administradores acessam todas as páginas." : "O convite usa o padrão atual da função."}</small></span></div></div>
          {inviteRole === "tst" && <fieldset className={styles.basePicker}>
            <legend>Bases de atuação</legend>
            <p>Selecione uma ou mais bases onde esta TST poderá operar. O acesso será vinculado quando ela aceitar o convite.</p>
            {inviteBaseError ? <span className={styles.basePickerError}>{inviteBaseError}</span> : inviteBases.length === 0 ? <span className={styles.basePickerEmpty}>Nenhuma base ativa cadastrada nesta organização.</span> : <div className={styles.baseOptions}>{inviteBases.map((base) => <label key={base.id}><input type="checkbox" checked={inviteBaseIds.includes(base.id)} onChange={() => setInviteBaseIds((current) => current.includes(base.id) ? current.filter((id) => id !== base.id) : [...current, base.id])} /><span>{base.name}</span></label>)}</div>}
          </fieldset>}
          {inviteRole === "admin" ? <div className="access-admin-note"><LockKeyhole size={17} /><span><strong>Administrador</strong><small>Este perfil terá acesso completo e poderá gerenciar os usuários da organização.</small></span></div> : <details className="access-invite-details"><summary>Personalizar os acessos deste convite</summary><PermissionPicker role={inviteRole} paths={invitePaths} onChange={setInvitePaths} /></details>}
          <div className="access-invite-actions"><button className="primary-button" type="submit" onClick={() => { setError(""); setSuccess(""); }} disabled={saving || Boolean(cancelingInvitationId)}><Mail size={16} /> {saving ? "Enviando convite..." : "Enviar convite por e-mail"}</button>{inviteLink && <div className="invite-link-box"><input readOnly value={inviteLink} aria-label="Link de convite gerado" onFocus={(event) => event.currentTarget.select()} /><button className="secondary-button" type="button" onClick={() => void copyInvite()}><Copy size={15} /> Copiar link</button></div>}</div>
          <p className="access-invite-footnote">O link é individual e válido por 7 dias. Ao cancelar, qualquer link anterior desse convite deixa de funcionar.</p>
        </form>
      </section>

      <section className="panel access-panel" aria-labelledby="role-access-title">
        <div className="access-panel-heading"><div className="access-heading-icon"><Shield size={20} /></div><div><h2 id="role-access-title">Acesso por função</h2><p>Use um padrão para novos convites e para usuários sem personalização individual.</p></div></div>
        <div className="access-role-list">
          {roles.map((role) => {
            const open = expandedRole === role;
            return <article className={`access-role-card ${open ? "is-open" : ""}`} key={role}>
              <button className="access-role-summary" type="button" onClick={() => setExpandedRole(open ? null : role)} aria-expanded={open}>
                <span className="access-role-icon"><Users size={18} /></span><span className="access-role-copy"><strong>{roleLabel[role]}</strong><small>{roleDescription[role]}</small></span>
                <span className="access-count">{roleAccess[role].length} páginas</span><ChevronDown size={18} className="access-chevron" />
              </button>
              {open && <div className="access-role-editor"><PermissionPicker role={role} paths={roleAccess[role]} onChange={(paths) => setRoleAccess((current) => ({ ...current, [role]: paths }))} /><div className="access-editor-footer"><span>{roleAccess[role].length} páginas liberadas para este perfil</span><button className="primary-button" type="button" onClick={() => void saveRole(role)} disabled={saving}><Save size={15} /> {saving ? "Salvando..." : "Salvar padrão da função"}</button></div></div>}
            </article>;
          })}
          <div className="access-admin-note"><LockKeyhole size={17} /><span><strong>Administrador</strong><small>Tem acesso completo ao sistema para gerenciar a organização e evitar bloqueios administrativos.</small></span></div>
        </div>
      </section>

      <section className="panel access-panel" aria-labelledby="member-access-title">
        <div className="access-panel-heading"><div className="access-heading-icon"><Users size={20} /></div><div><h2 id="member-access-title">Acesso por usuário</h2><p>Troque o perfil ou abra uma pessoa para ajustar suas páginas individualmente.</p></div><span className="access-count">{members.length} usuários</span></div>
        <label className="access-search">Buscar usuário<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Digite o nome do usuário" /></label>
        <div className="access-member-list">
          {filteredMembers.map((member) => {
            const open = expandedMember === member.id;
            const paths = effectivePaths(member);
            return <article className={`access-member-card ${open ? "is-open" : ""}`} key={member.id}>
              <div className="access-member-summary"><div className="access-member-avatar">{member.full_name.trim().slice(0, 1).toLocaleUpperCase("pt-BR")}</div><div className="access-member-copy"><strong>{member.full_name}</strong><span>{roleLabel[member.role]} · {member.role === "admin" ? "Acesso completo" : member.customPaths === null ? "Segue o padrão da função" : "Acesso personalizado"}</span></div>{member.role !== "admin" && <span className="access-count">{paths.length} páginas</span>}<button className="secondary-button access-edit-button" type="button" onClick={() => setExpandedMember(open ? null : member.id)} aria-expanded={open}>{open ? "Fechar" : "Editar acesso"}<ChevronDown size={16} /></button></div>
              {open && <div className="access-member-editor"><div className="access-member-controls"><label>Função do usuário<select value={member.role} disabled={member.id === viewerId} onChange={(event) => { const nextRole = event.target.value as Role; const customPaths = nextRole === "admin" ? null : member.customPaths?.filter((path) => nextRole === "rh" || !["/attendance", "/employee-history", "/asos"].includes(path)) ?? null; updateMember(member.id, { role: nextRole, customPaths }); }} aria-describedby={member.id === viewerId ? `self-role-${member.id}` : undefined}>{Object.entries(roleLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>{member.id === viewerId && <small id={`self-role-${member.id}`}>Para proteger o acesso administrativo, você não pode alterar o próprio perfil.</small>}</label>{member.role !== "admin" && <button className="text-action" type="button" onClick={() => updateMember(member.id, { customPaths: null })}><RotateCcw size={14} /> Usar padrão de {roleLabel[member.role]}</button>}</div>
                {member.role === "admin" ? <div className="access-admin-note"><LockKeyhole size={17} /><span><strong>Acesso completo</strong><small>Esse perfil não pode ter páginas removidas por esta tela.</small></span></div> : <><p className="access-helper">{member.customPaths === null ? `Este usuário usa o padrão atual de ${roleLabel[member.role]}. Marque ou desmarque páginas abaixo para criar uma exceção individual.` : "Este usuário tem uma configuração própria, independente do padrão da função."}</p><PermissionPicker role={member.role} paths={paths} onChange={(nextPaths) => updateMember(member.id, { customPaths: nextPaths })} /></>}
                <div className="access-editor-footer"><span>{member.role === "admin" ? "Acesso completo" : `${paths.length} páginas liberadas`}</span><button className="primary-button" type="button" onClick={() => void saveMember(member)} disabled={saving}><Save size={15} /> {saving ? "Salvando..." : "Salvar usuário"}</button></div>
              </div>}
            </article>;
          })}
          {filteredMembers.length === 0 && <p className="access-empty">Nenhum usuário encontrado.</p>}
        </div>
      </section>

    </main>
  );
}

function PermissionPicker({ paths, role, onChange }: { paths: string[]; role: ManagedRole; onChange: (paths: string[]) => void }) {
  return <div className="access-permission-groups">{pageGroups.map((group) => {
    const pages = group.paths.map((path) => [path, pageLabel.get(path)] as const).filter((item): item is readonly [string, string] => Boolean(item[1]));
    if (!pages.length) return null;
    const selectedCount = pages.filter(([path]) => paths.includes(path)).length;
      return <fieldset className="access-permission-group" key={group.label}><legend>{group.label}<span>{selectedCount}/{pages.length}</span></legend><div className="access-permission-options">{pages.map(([path, label]) => { const rhOnly = ["/attendance", "/employee-history", "/asos"].includes(path) && role !== "rh"; return <label className={`access-permission-option ${rhOnly ? "permission-rh-only" : ""}`} key={path} title={rhOnly ? "Disponível somente para os perfis RH e Administrador." : undefined}><input type="checkbox" checked={paths.includes(path)} disabled={rhOnly} onChange={() => onChange(paths.includes(path) ? paths.filter((item) => item !== path) : [...paths, path])} /><span>{label}{rhOnly && <small>Somente RH</small>}</span></label>; })}</div></fieldset>;
  })}</div>;
}
