"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Ban, Check, ClipboardList, Copy, Mail, MessageCircle, PackageCheck, Save, Send, X } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { getCurrentOrganizationProfile } from "@/lib/organization-context";
import { friendlyError } from "@/lib/ui-feedback";
import { EmployeeNavigation } from "@/components/employee-navigation";
import { FeedbackMessage } from "@/components/feedback-message";
import { useCurrentUser } from "@/components/app-shell";
import { TermDocumentActions } from "@/components/term-document-actions";

type Profile = { shirt_size: string; pants_size: string; shoe_size: string; helmet_size: string; glove_size: string; uniform_notes: string; completed_by_employee: boolean };
type MeasurementRequest = { token: string; expires_at: string; completed_at: string | null };
type TstEmployee = { registration: string | null; full_name: string; job_title: string | null; function_name: string | null; function_classification: string | null; department: string | null; unit: string | null };
type TstDeliveryItem = { id: string; name: string; unit: string; type: string; variant: string; quantity: number; returned: number; expectedReplacementAt: string | null };
type TstDeliverySheet = { id: string; deliveredAt: string | null; reason: string | null; termFilePath: string | null; termSignedAt: string | null; items: TstDeliveryItem[] };
const emptyProfile: Profile = { shirt_size: "", pants_size: "", shoe_size: "", helmet_size: "", glove_size: "", uniform_notes: "", completed_by_employee: false };
const deliveryReasonLabels: Record<string, string> = { admission: "Admissão", periodic_change: "Troca periódica", damaged: "Equipamento danificado", lost: "Equipamento perdido", role_change: "Alteração de função", replacement: "Substituição", other: "Outro" };

export default function EmployeeProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { role } = useCurrentUser();
  const isReadOnlyEmployeeViewer = role === "tst" || role === "almoxarife";
  const [name, setName] = useState(""); const [profile, setProfile] = useState<Profile>(emptyProfile); const [request, setRequest] = useState<MeasurementRequest | null>(null); const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [sharing, setSharing] = useState(false); const [error, setError] = useState(""); const [success, setSuccess] = useState(""); const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const [tstEmployee, setTstEmployee] = useState<TstEmployee | null>(null); const [tstDeliverySheets, setTstDeliverySheets] = useState<TstDeliverySheet[]>([]); const [tstDeliveryError, setTstDeliveryError] = useState("");
  const loadVersion = useRef(0);
  const mountedRef = useRef(true);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setLoading(true); setError(""); setSuccess(""); setTstDeliveryError(""); setTstEmployee(null); setTstDeliverySheets([]);
    try {
      const supabase = createClient();
      if (isReadOnlyEmployeeViewer) {
        const [{ data, error: directoryError }, { data: deliveryData, error: deliveryError }] = await Promise.all([
          supabase.rpc("get_tst_employee_directory", { p_employee_id: id }),
          supabase.from("delivery_items").select("id,quantity,expected_replacement_at,materials(name,unit,type),variant:material_variants(name,size),deliveries!inner(id,delivered_at,reason,term_file_path,term_signature_method,term_signed_at,employee_id),return_items(quantity)").eq("deliveries.employee_id", id).order("created_at", { ascending: false }),
        ]);
        if (!mountedRef.current || version !== loadVersion.current) return;
        const employee = data?.[0];
        if (directoryError || !employee) { setError(friendlyError(directoryError, "Funcionário não encontrado nas suas bases.")); return; }
        setName(employee.full_name);
        setTstEmployee(employee as TstEmployee);
        setProfile({
          ...emptyProfile,
          shirt_size: employee.shirt_size ?? "",
          pants_size: employee.pants_size ?? "",
          shoe_size: employee.shoe_size ?? "",
          helmet_size: employee.helmet_size ?? "",
          glove_size: employee.glove_size ?? "",
        });
        setRequest(null);
        if (deliveryError) {
          setTstDeliveryError(friendlyError(deliveryError, "Não foi possível carregar os materiais e fichas deste funcionário."));
          return;
        }
        const sheetsById = new Map<string, TstDeliverySheet>();
        ((deliveryData ?? []) as Array<Record<string, unknown>>).forEach((row) => {
          const deliveryValue = row.deliveries;
          const delivery = (Array.isArray(deliveryValue) ? deliveryValue[0] : deliveryValue) as Record<string, unknown> | null;
          if (!delivery?.id) return;
          const sheetId = String(delivery.id);
          let sheet = sheetsById.get(sheetId);
          if (!sheet) {
            sheet = { id: sheetId, deliveredAt: delivery.delivered_at as string | null, reason: delivery.reason as string | null, termFilePath: delivery.term_file_path as string | null, termSignedAt: delivery.term_signed_at as string | null, items: [] };
            sheetsById.set(sheetId, sheet);
          }
          const materialValue = row.materials;
          const material = (Array.isArray(materialValue) ? materialValue[0] : materialValue) as { name?: string; unit?: string; type?: string } | null;
          const variantValue = row.variant;
          const variant = (Array.isArray(variantValue) ? variantValue[0] : variantValue) as { name?: string; size?: string | null } | null;
          const returned = ((row.return_items ?? []) as Array<{ quantity?: number }>).reduce((total, item) => total + Number(item.quantity ?? 0), 0);
          sheet.items.push({
            id: String(row.id), name: material?.name || "Material", unit: material?.unit || "un.", type: material?.type || "",
            variant: variant?.size || variant?.name || "", quantity: Number(row.quantity ?? 0), returned,
            expectedReplacementAt: row.expected_replacement_at as string | null,
          });
        });
        setTstDeliverySheets([...sheetsById.values()].sort((a, b) => (b.deliveredAt ?? "").localeCompare(a.deliveredAt ?? "")));
        return;
      }
      const [{ data: employee, error: employeeError }, { data: profileData, error: profileDataError }, { data: requestData, error: requestError }] = await Promise.all([
        supabase.from("employees").select("full_name").eq("id", id).single(), supabase.from("employee_profiles").select("shirt_size,pants_size,shoe_size,helmet_size,glove_size,uniform_notes,completed_by_employee").eq("employee_id", id).maybeSingle(), supabase.from("employee_measurement_requests").select("token,expires_at,completed_at").eq("employee_id", id).maybeSingle(),
      ]);
      if (!mountedRef.current || version !== loadVersion.current) return;
      if (employeeError || profileDataError || requestError) { setError(friendlyError(employeeError ?? profileDataError ?? requestError, "Não foi possível carregar a ficha.")); return; }
      setName(employee?.full_name ?? ""); setProfile({ ...emptyProfile, ...(profileData ?? {}) }); setRequest(requestData as MeasurementRequest | null);
    } catch (caught) {
      if (mountedRef.current && version === loadVersion.current) setError(friendlyError(caught, "Não foi possível carregar a ficha."));
    } finally {
      if (mountedRef.current && version === loadVersion.current) setLoading(false);
    }
  }, [id, isReadOnlyEmployeeViewer]);
  useEffect(() => { mountedRef.current = true; void load(); return () => { mountedRef.current = false; }; }, [load]);
  const tstCurrentItems = tstDeliverySheets.flatMap((sheet) => sheet.items.map((item) => ({ ...item, deliveredAt: sheet.deliveredAt }))).filter((item) => item.quantity > item.returned);
  function update(field: keyof Profile, value: string | boolean) { setProfile((current) => ({ ...current, [field]: value })); }
  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    if (isReadOnlyEmployeeViewer || saving) return;
    setSaving(true); setError(""); setSuccess("");
    try {
      const supabase = createClient();
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) throw authError ?? new Error("Sua sessão expirou. Entre novamente.");
      const { data: userProfile, error: profileError } = await getCurrentOrganizationProfile(supabase, auth.user.id, auth.user.user_metadata?.full_name);
      if (profileError) throw profileError;
      if (!userProfile?.organization_id) throw new Error("Não foi possível identificar a organização.");
      const { error: saveError } = await supabase.from("employee_profiles").upsert({ employee_id: id, organization_id: userProfile.organization_id, ...profile, updated_at: new Date().toISOString() });
      if (saveError) throw saveError;
      setSuccess("Medidas atualizadas com sucesso.");
    } catch (caught) {
      setError(friendlyError(caught, "Não foi possível concluir a operação."));
    } finally {
      setSaving(false);
    }
  }
  async function createRequest() {
    if (isReadOnlyEmployeeViewer || sharing) return;
    setSharing(true); setError(""); setSuccess("");
    try {
      const supabase = createClient();
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) throw authError ?? new Error("Sua sessão expirou. Entre novamente.");
      const { data: userProfile, error: profileError } = await getCurrentOrganizationProfile(supabase, auth.user.id, auth.user.user_metadata?.full_name);
      if (profileError) throw profileError;
      if (!userProfile?.organization_id) throw new Error("Não foi possível identificar a organização.");
      const { data, error: requestError } = await supabase.from("employee_measurement_requests").upsert({ employee_id: id, organization_id: userProfile.organization_id, token: crypto.randomUUID(), expires_at: new Date(Date.now() + 30 * 86400000).toISOString(), completed_at: null, updated_at: new Date().toISOString() }, { onConflict: "employee_id" }).select("token,expires_at,completed_at").single();
      if (requestError) throw requestError;
      setRequest(data as MeasurementRequest); setConfirmingRevoke(false); setSuccess("Link de preenchimento criado. Escolha abaixo como compartilhar.");
    } catch (caught) {
      setError(friendlyError(caught, "Não foi possível gerar o link de preenchimento."));
    } finally {
      setSharing(false);
    }
  }
  async function revokeRequest() {
    if (isReadOnlyEmployeeViewer || sharing) return;
    setSharing(true); setError("");
    try {
      const { error: revokeError } = await createClient().from("employee_measurement_requests").delete().eq("employee_id", id);
      if (revokeError) throw revokeError;
      setRequest(null); setConfirmingRevoke(false); setSuccess("Link revogado. Gere um novo link quando necessario.");
    } catch (caught) {
      setError(friendlyError(caught, "Não foi possível revogar o link."));
    } finally {
      setSharing(false);
    }
  }
  async function copyLink() { if (!shareLink) return; try { await navigator.clipboard.writeText(shareLink); setSuccess("Link copiado para a área de transferência."); } catch { setError("N\u00e3o foi poss\u00edvel copiar o link. Copie-o manualmente no campo abaixo."); } }
  const publicBaseUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "https://epis-epcs.vercel.app").replace(/\/$/, ""); const shareLink = !request ? "" : `${publicBaseUrl}/medidas/${request.token}`; const shareMessage = `Olá, ${name}! Preencha suas medidas de uniforme e equipamentos neste link: ${shareLink}`;
  if (loading) return <main className="module-shell"><div className="module-loading">Carregando perfil...</div></main>;
  if (error && !name) return <main className="module-shell"><section className="panel runtime-error-card"><FeedbackMessage onRetry={() => void load()}>{error}</FeedbackMessage></section><Link className="secondary-button" href="/employees"><ArrowLeft size={16} /> Funcionários</Link></main>;
  return <main className="module-shell">
    <header className="module-header">
      <div><Link className="employee-back-link" href="/employees"><ArrowLeft size={14} /> Funcionários</Link><p className="eyebrow">PERFIL DO COLABORADOR</p><h1>{isReadOnlyEmployeeViewer ? name || "Ficha do funcionário" : "Medidas"}</h1><p className="module-subtitle">{isReadOnlyEmployeeViewer ? "Materiais sob responsabilidade e fichas de entrega nas bases atribuídas." : `Dados usados automaticamente na ficha de materiais de ${name}.`}</p>{isReadOnlyEmployeeViewer && tstEmployee && <p className="tst-employee-summary">{tstEmployee.registration ? `Matrícula ${tstEmployee.registration} · ` : ""}{tstEmployee.job_title || tstEmployee.function_name || "Função não informada"}{tstEmployee.function_classification ? ` · Classe ${tstEmployee.function_classification}` : ""}{tstEmployee.department ? ` · ${tstEmployee.department}` : ""}{tstEmployee.unit ? ` · ${tstEmployee.unit}` : ""}</p>}</div>
      {!isReadOnlyEmployeeViewer && <div className="employee-header-tools"><EmployeeNavigation id={id} current="profile" /></div>}
    </header>
    {success && <div className="feedback success-feedback"><Check size={17} /> {success}</div>}
    {error && <div className="feedback error-feedback"><X size={17} /> {error}</div>}
    {!isReadOnlyEmployeeViewer && <section className="panel edit-employee-card"><div className="form-section-title"><h2>Formulário para o colaborador</h2><p>Gere um link individual e envie por WhatsApp ou e-mail. O colaborador preenche somente as próprias medidas.</p></div>{request ? <div className="measurement-share"><div className="measurement-request-status"><strong>{request.completed_at ? "Preenchido pelo colaborador" : "Link pendente de preenchimento"}</strong><span>{request.completed_at ? `Recebido em ${new Date(request.completed_at).toLocaleDateString("pt-BR")}` : `Link gerado · válido até ${new Date(request.expires_at).toLocaleDateString("pt-BR")}`}</span></div><div className="share-actions"><button type="button" className="secondary-button" onClick={() => void copyLink()}><Copy size={16} /> Copiar link</button><a className="secondary-button whatsapp-button" href={`https://wa.me/?text=${encodeURIComponent(shareMessage)}`} target="_blank" rel="noreferrer"><MessageCircle size={16} /> WhatsApp</a><a className="secondary-button" href={`mailto:?subject=${encodeURIComponent("Preenchimento de medidas")}&body=${encodeURIComponent(shareMessage)}`}><Mail size={16} /> E-mail</a><button type="button" className="secondary-button" onClick={() => void createRequest()} disabled={sharing}>{sharing ? "Gerando..." : "Gerar novo link"}<Send size={16} /></button><button type="button" className="secondary-button danger-button" onClick={() => { if (confirmingRevoke) void revokeRequest(); else setConfirmingRevoke(true); }} disabled={sharing}><Ban size={16} /> {confirmingRevoke ? "Confirmar revogação" : "Revogar link"}</button></div></div> : <button type="button" className="primary-button" onClick={() => void createRequest()} disabled={sharing}>{sharing ? "Gerando..." : "Gerar link de medidas"}<Send size={16} /></button>}</section>}
    <section className="panel edit-employee-card">
      {isReadOnlyEmployeeViewer ? <>
        <div className="form-section-title"><h2>Tamanhos e medidas</h2><p>Consulta somente leitura das medidas disponíveis para este funcionário.</p></div>
        <div className="form-grid three">
          <div><strong>Camiseta / uniforme</strong><p>{profile.shirt_size || "Não informado"}</p></div>
          <div><strong>Calça</strong><p>{profile.pants_size || "Não informado"}</p></div>
          <div><strong>Calçado / botina</strong><p>{profile.shoe_size || "Não informado"}</p></div>
          <div><strong>Capacete</strong><p>{profile.helmet_size || "Não informado"}</p></div>
          <div><strong>Luvas</strong><p>{profile.glove_size || "Não informado"}</p></div>
        </div>
      </> : <form className="material-form" onSubmit={saveProfile}>
        <div className="form-section-title"><h2>Tamanhos e medidas</h2><p>Preencha manualmente ou use o formulário enviado ao colaborador.</p></div>
        <div className="form-grid three"><label>Camiseta / uniforme<input value={profile.shirt_size} onChange={(e) => update("shirt_size", e.target.value)} placeholder="Ex.: M" /></label><label>Calça<input value={profile.pants_size} onChange={(e) => update("pants_size", e.target.value)} placeholder="Ex.: 42" /></label><label>Calçado / Botina<input value={profile.shoe_size} onChange={(e) => update("shoe_size", e.target.value)} placeholder="Ex.: 40" /></label></div>
        <div className="form-grid two"><label>Capacete<input value={profile.helmet_size} onChange={(e) => update("helmet_size", e.target.value)} placeholder="Ex.: 58" /></label><label>Luvas<input value={profile.glove_size} onChange={(e) => update("glove_size", e.target.value)} placeholder="Ex.: 9 / G" /></label></div>
        <label>Observações de medidas<textarea rows={3} value={profile.uniform_notes} onChange={(e) => update("uniform_notes", e.target.value)} placeholder="Preferências ou medidas especiais" /></label>
        <label className="checkbox-line"><input type="checkbox" checked={profile.completed_by_employee} onChange={(e) => update("completed_by_employee", e.target.checked)} /> Dados preenchidos pelo próprio colaborador</label>
        <div className="modal-actions"><button className="primary-button" disabled={saving}>{saving ? "Salvando..." : "Salvar medidas"}<Save size={16} /></button></div>
      </form>}
    </section>
    {isReadOnlyEmployeeViewer && <>
      <section className="panel tst-employee-assets-panel">
        <div className="tst-employee-panel-heading"><span className="tst-employee-panel-icon"><PackageCheck size={18} /></span><div><h2>Materiais atualmente com o colaborador</h2><p>{tstCurrentItems.length} item(ns) em posse, considerando as devoluções registradas.</p></div></div>
        {tstDeliveryError ? <FeedbackMessage>{tstDeliveryError}</FeedbackMessage> : tstCurrentItems.length ? <div className="tst-employee-assets-list">{tstCurrentItems.map((item) => <article key={item.id}><div><strong>{item.name}</strong><span>{[item.type, item.variant ? `Tamanho ${item.variant}` : ""].filter(Boolean).join(" · ")}</span><small>Entregue em {item.deliveredAt ? new Date(`${item.deliveredAt.slice(0, 10)}T00:00:00`).toLocaleDateString("pt-BR") : "data não informada"}{item.expectedReplacementAt ? ` · previsão de troca ${new Date(`${item.expectedReplacementAt.slice(0, 10)}T00:00:00`).toLocaleDateString("pt-BR")}` : ""}</small></div><strong className="tst-employee-quantity">{item.quantity - item.returned} {item.unit}</strong></article>)}</div> : <div className="empty-state"><PackageCheck size={25} /><strong>Nenhum material em posse</strong><span>As entregas assinadas e as devoluções registradas atualizam esta lista.</span></div>}
      </section>
      <section className="panel tst-employee-sheets-panel">
        <div className="tst-employee-panel-heading"><span className="tst-employee-panel-icon"><ClipboardList size={18} /></span><div><h2>Fichas de entrega</h2><p>Histórico de materiais entregues, situação da assinatura e documentos disponíveis.</p></div></div>
        {tstDeliveryError ? <FeedbackMessage>{tstDeliveryError}</FeedbackMessage> : tstDeliverySheets.length ? <div className="tst-employee-sheets-list">{tstDeliverySheets.map((sheet) => <article key={sheet.id}>
          <header><div><strong>Entrega de {sheet.deliveredAt ? new Date(`${sheet.deliveredAt.slice(0, 10)}T00:00:00`).toLocaleDateString("pt-BR") : "data não informada"}</strong><span>{deliveryReasonLabels[sheet.reason ?? ""] || sheet.reason || "Entrega de materiais"}</span></div><span className={`status-pill ${sheet.termSignedAt ? "success" : "warning"}`}>{sheet.termSignedAt ? "Assinada" : "Aguardando assinatura"}</span></header>
          <ul>{sheet.items.map((item) => <li key={item.id}><span>{item.name}{item.variant ? ` · Tamanho ${item.variant}` : ""}</span><strong>{item.quantity} {item.unit}</strong></li>)}</ul>
          {sheet.termFilePath ? <TermDocumentActions path={sheet.termFilePath} employeeName={name} /> : <small className="tst-employee-no-document">{sheet.termSignedAt ? "Documento assinado indisponível." : "O documento ficará disponível após a assinatura."}</small>}
        </article>)}</div> : <div className="empty-state"><ClipboardList size={25} /><strong>Nenhuma ficha de entrega</strong><span>As fichas aparecerão depois que houver entregas registradas.</span></div>}
      </section>
    </>}
    
  </main>;
}
