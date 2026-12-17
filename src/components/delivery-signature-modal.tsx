"use client";

import { PointerEvent, useEffect, useRef, useState } from "react";
import { Check, Eraser, PenLine, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getCurrentOrganizationProfile } from "@/lib/organization-context";
import { resolveOrganizationFichaPalette } from "@/lib/organization-ficha-palette.mjs";
import { friendlyError } from "@/lib/ui-feedback";
import { TermWhatsAppLinkButton } from "@/components/term-whatsapp-link-button";
import { useModalFocus } from "@/components/use-modal-focus";

type SignatureUnit = { unit_identifier: string; valid_until: string | null };
type SignatureItem = { quantity: number; expected_replacement_at: string | null; material: { name: string; unit: string; internal_code: string | null } | null; material_units?: SignatureUnit[] };
type DeliverySignatureModalProps = { deliveryId: string; employeeName: string; employeeCpf: string; employeeRegistration: string | null; deliveredAt: string; reason: string; items: SignatureItem[]; currentPath: string | null; onComplete: (path: string) => void };

const reasons: Record<string, string> = { admission: "Admissão", periodic_change: "Troca periódica", damaged: "Equipamento danificado", lost: "Equipamento perdido", role_change: "Alteração de função", replacement: "Substituição", existing_employee_balance: "Regularização de material já em posse do colaborador", other: "Outro" };
const date = (value: string | null) => value ? new Date(`${value}T00:00:00`).toLocaleDateString("pt-BR") : "—";
const safeFileName = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const digits = (value: string) => value.replace(/\D/g, "");
function cropSignature(canvas: HTMLCanvasElement) { const context = canvas.getContext("2d"); if (!context) return { dataUrl: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height }; const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data; let left = canvas.width; let top = canvas.height; let right = -1; let bottom = -1; for (let y = 0; y < canvas.height; y += 1) for (let x = 0; x < canvas.width; x += 1) if (pixels[(y * canvas.width + x) * 4 + 3] > 12) { left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y); } if (right < 0) return { dataUrl: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height }; const padding = 12; const sourceX = Math.max(0, left - padding); const sourceY = Math.max(0, top - padding); const sourceWidth = Math.min(canvas.width - sourceX, right - left + 1 + padding * 2); const sourceHeight = Math.min(canvas.height - sourceY, bottom - top + 1 + padding * 2); const cropped = document.createElement("canvas"); cropped.width = sourceWidth; cropped.height = sourceHeight; cropped.getContext("2d")?.drawImage(canvas, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight); return { dataUrl: cropped.toDataURL("image/png"), width: sourceWidth, height: sourceHeight }; }

export function DeliverySignatureModal({ deliveryId, employeeName, employeeCpf, employeeRegistration, deliveredAt, reason, items, currentPath, onComplete }: DeliverySignatureModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null); const modalRef = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [cpf, setCpf] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [hasSignature, setHasSignature] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [saving, setSaving] = useState(false);
  const saveLockRef = useRef(false);
  const [error, setError] = useState("");
  useModalFocus(open, modalRef, "input");
  useEffect(() => {
    if (!open) return;
    const input = document.querySelector<HTMLInputElement>(".signature-modal input");
    input?.focus();
    canvasRef.current?.setAttribute("aria-label", "Campo para desenhar a assinatura");
    canvasRef.current?.setAttribute("tabindex", "0");
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || saving) return;
      canvasRef.current?.getContext("2d")?.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
      setHasSignature(false); setOpen(false); setError(""); setCpf(""); setAccepted(false);
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [open, saving]);

  function point(event: PointerEvent<HTMLCanvasElement>) { const canvas = canvasRef.current; if (!canvas) return { x: 0, y: 0 }; const rect = canvas.getBoundingClientRect(); return { x: (event.clientX - rect.left) * (canvas.width / rect.width), y: (event.clientY - rect.top) * (canvas.height / rect.height) }; }
  function startDrawing(event: PointerEvent<HTMLCanvasElement>) { const canvas = canvasRef.current; if (!canvas) return; canvas.setPointerCapture(event.pointerId); const context = canvas.getContext("2d"); if (!context) return; const { x, y } = point(event); context.beginPath(); context.moveTo(x, y); setDrawing(true); setHasSignature(true); }
  function draw(event: PointerEvent<HTMLCanvasElement>) { if (!drawing) return; const context = canvasRef.current?.getContext("2d"); if (!context) return; const { x, y } = point(event); context.lineWidth = 2.5; context.lineCap = "round"; context.strokeStyle = "#243452"; context.lineTo(x, y); context.stroke(); }
  function clearSignature() { const canvas = canvasRef.current; if (!canvas) return; canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height); setHasSignature(false); }
  function close() { if (saving) return; setOpen(false); setError(""); clearSignature(); setCpf(""); setAccepted(false); }

  async function submit() {
    if (saving || saveLockRef.current) return;
    if (!digits(employeeCpf) || digits(cpf) !== digits(employeeCpf)) { setError("Informe o CPF cadastrado do colaborador para confirmar a assinatura."); return; }
    if (!hasSignature) { setError("Faça a assinatura no campo indicado."); return; }
    if (!accepted) { setError("Confirme que o colaborador leu e concorda com o termo."); return; }
    saveLockRef.current = true;
    setSaving(true); setError("");
    let uploadedPath = "";
    let supabase: ReturnType<typeof createClient> | null = null;
    try {
    supabase = createClient();
    const { data: auth, error: authError } = await supabase.auth.getUser();
    const { data: profile, error: profileError } = auth.user ? await getCurrentOrganizationProfile(supabase, auth.user.id, auth.user.user_metadata?.full_name) : { data: null, error: authError };
    if (profileError || authError) { setError(friendlyError(profileError ?? authError, "Não foi possível identificar a organização.")); setSaving(false); return; }
    if (!profile?.organization_id) { setError("Não foi possível identificar a organização."); setSaving(false); return; }
    let organizationName: string | undefined;
    try {
      const { data: organization } = await supabase.from("organizations").select("name").eq("id", profile.organization_id).maybeSingle();
      organizationName = organization?.name;
    } catch {
      // A falha em buscar o nome só usa a paleta neutra do documento.
    }
    const palette = resolveOrganizationFichaPalette(organizationName);
    const canvas = canvasRef.current;
    if (!canvas) { setError("Não foi possível capturar a assinatura."); setSaving(false); return; }
    const { jsPDF } = await import("jspdf"); const doc = new jsPDF({ unit: "mm", format: "a4" }); const margin = 18; const width = 210; const lineWidth = width - margin * 2; let y = 20;
    doc.setFillColor(...palette.accent.rgb); doc.rect(0, 0, width, 3, "F"); doc.setTextColor(...palette.ink.rgb); doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.text(organizationName || "EPIS+", margin, y); doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(...palette.secondary.rgb); doc.text("TERMO DE ENTREGA E RESPONSABILIDADE DE MATERIAIS", margin, y + 7); y += 15; doc.setDrawColor(...palette.accent.rgb); doc.line(margin, y, width - margin, y); y += 10;
    const metadata = [["Colaborador", employeeName], ["Matrícula", employeeRegistration || "Não informada"], ["Data da entrega", date(deliveredAt)], ["Motivo", reasons[reason] || reason]]; const columnWidth = lineWidth / 4; metadata.forEach(([label, value], index) => { const x = margin + index * columnWidth; doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(...palette.muted.rgb); doc.text(label, x, y); doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(...palette.ink.rgb); doc.text(doc.splitTextToSize(value, columnWidth - 3), x, y + 5); }); y += 20;
    doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(...palette.ink.rgb); doc.text("Materiais entregues", margin, y); y += 7; const columns = [margin, margin + 68, margin + 103, margin + 132, width - margin]; doc.setFillColor(...palette.table.rgb); doc.rect(margin, y - 5, lineWidth, 8, "F"); doc.setFontSize(8); doc.setTextColor(...palette.secondary.rgb); ["Material", "Código", "Qtd.", "Troca prevista"].forEach((label, index) => doc.text(label, columns[index] + 2, y)); y += 8;
    items.forEach((item) => { const identifiers = item.material_units?.map((unit) => `ID ${unit.unit_identifier}`).join(", "); const rowHeight = identifiers ? 13 : 9; const material = item.material?.name || "Material"; const materialText = identifiers ? `${material}\n${identifiers}` : material; const code = item.material?.internal_code || "—"; const quantity = `${item.quantity} ${item.material?.unit || "un."}`; const replacement = item.expected_replacement_at ? date(item.expected_replacement_at) : "Conforme necessidade"; doc.setDrawColor(...palette.border.rgb); doc.rect(margin, y - 5, lineWidth, rowHeight); [columns[1], columns[2], columns[3]].forEach((x) => doc.line(x, y - 5, x, y + 4)); doc.setTextColor(...palette.ink.rgb); doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.text(doc.splitTextToSize(materialText, 64), margin + 2, y); doc.text(code, columns[1] + 2, y); doc.text(quantity, columns[2] + 2, y); doc.text(replacement, columns[3] + 2, y); y += rowHeight; });
    y += 12; const paragraph = "Este termo registra a entrega e o controle do equipamento de proteção individual conforme as obrigações aplicáveis da NR-06 e os procedimentos internos da organização. Declaro que recebi os materiais relacionados acima em condições adequadas de uso, comprometendo-me a utilizá-los corretamente, conservá-los e devolvê-los ao término do serviço, desligamento, troca de função ou quando solicitado. Em caso de perda, extravio, dano ou mau uso, a ocorrência será apurada conforme as políticas da empresa e a legislação aplicável. Qualquer desconto ou ressarcimento dependerá de análise, autorização competente e observância da legislação aplicável."; doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(...palette.muted.rgb); const paragraphLines = doc.splitTextToSize(paragraph, lineWidth); doc.text(paragraphLines, margin, y, { lineHeightFactor: 1.5 }); y += paragraphLines.length * 4.2 + 8;
    const signatureY = Math.max(y + 28, 247); const signatureWidth = 72; doc.setDrawColor(...palette.ink.rgb); doc.line(margin, signatureY, margin + signatureWidth, signatureY); doc.line(width - margin - signatureWidth, signatureY, width - margin, signatureY); const signature = cropSignature(canvas); const signatureBoxWidth = signatureWidth - 8; const signatureBoxHeight = 16; const signatureScale = Math.min(signatureBoxWidth / signature.width, signatureBoxHeight / signature.height); const renderedWidth = signature.width * signatureScale; const renderedHeight = signature.height * signatureScale; doc.addImage(signature.dataUrl, "PNG", margin + (signatureWidth - renderedWidth) / 2, signatureY - renderedHeight - 2, renderedWidth, renderedHeight); doc.setFontSize(8); doc.setTextColor(...palette.muted.rgb); doc.text("Assinatura eletrônica assistida", margin + signatureWidth / 2, signatureY + 5, { align: "center" }); doc.text("Responsável pela entrega", width - margin - signatureWidth / 2, signatureY + 5, { align: "center" }); doc.setFont("helvetica", "bold"); doc.setTextColor(...palette.ink.rgb); doc.text(employeeName, margin + signatureWidth / 2, signatureY + 10, { align: "center" }); doc.text("Controle de equipamentos", width - margin - signatureWidth / 2, signatureY + 10, { align: "center" });
    const blob = doc.output("blob"); uploadedPath = `${profile.organization_id}/${deliveryId}/signed-${crypto.randomUUID()}-${safeFileName(employeeName)}.pdf`; const path = uploadedPath; const { error: uploadError } = await supabase.storage.from("delivery-terms").upload(path, blob, { contentType: "application/pdf", upsert: false });
    if (uploadError) { setError(friendlyError(uploadError, "Não foi possível salvar o termo.")); return; }
    if (!auth.user) { await supabase.storage.from("delivery-terms").remove([path]); setError("Sua sessão expirou. Entre novamente."); return; } const signedAt = new Date().toISOString(); const { error: updateError } = await supabase.rpc("record_hr_delivery_term_signature", { p_delivery_id: deliveryId, p_term_file_path: path, p_signed_at: signedAt, p_signature_method: "assisted", p_signer_name: employeeName, p_signer_cpf: digits(cpf) });
    if (updateError) { setError(friendlyError(updateError, "Não foi possível salvar a assinatura. Verifique se você ainda tem permissão para esta ficha.")); return; }
    const { error: previousAttachmentError } = currentPath ? await supabase.storage.from("delivery-terms").remove([currentPath]) : { error: null };
    const savedPath = path; uploadedPath = ""; onComplete(savedPath); setSaving(false); setOpen(false); setError(previousAttachmentError ? "Assinatura salva, mas o termo anterior não pôde ser removido." : ""); clearSignature(); setCpf(""); setAccepted(false);
    } catch (caught) {
      setError(friendlyError(caught, "Não foi possível salvar a assinatura."));
    } finally {
      if (uploadedPath && supabase) { try { await supabase.storage.from("delivery-terms").remove([uploadedPath]); } catch {} }
      saveLockRef.current = false;
      setSaving(false);
    }
  }

  return <><div className="delivery-attachment-actions"><button type="button" className="action-button assisted-signature-button" onClick={() => setOpen(true)}><PenLine size={14} /> Assinar no aparelho</button>{!currentPath && <TermWhatsAppLinkButton recordType="delivery" recordId={deliveryId} employeeName={employeeName} />}</div>{open && <div className="signature-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}><section ref={modalRef} className="signature-modal" tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="signature-title" aria-describedby="signature-help"><button className="signature-modal-close" type="button" onClick={close} aria-label="Fechar janela de assinatura"><X size={18} aria-hidden="true" /></button><div className="signature-modal-icon" aria-hidden="true"><PenLine size={22} /></div><h2 id="signature-title">Assinatura assistida</h2><p id="signature-help">O colaborador deve conferir os materiais, informar o CPF e assinar no campo abaixo.</p><label htmlFor="delivery-signature-cpf">CPF do colaborador<input id="delivery-signature-cpf" value={cpf} onChange={(event) => setCpf(event.target.value)} inputMode="numeric" placeholder="000.000.000-00" aria-invalid={Boolean(error)} aria-describedby={error ? "delivery-signature-error" : "signature-help"} /></label><div className="signature-pad-label"><span id="delivery-signature-pad-label">Assinatura</span><button type="button" onClick={clearSignature}><Eraser size={13} aria-hidden="true" /> Limpar</button></div><canvas ref={canvasRef} width={640} height={180} className="signature-pad" aria-label="Campo para desenhar a assinatura" aria-describedby="delivery-signature-pad-label" tabIndex={0} onPointerDown={startDrawing} onPointerMove={draw} onPointerUp={() => setDrawing(false)} onPointerCancel={() => setDrawing(false)} /><label className="signature-acceptance" htmlFor="delivery-signature-acceptance"><input id="delivery-signature-acceptance" type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} /> Confirmo que o colaborador leu e concorda com o termo de entrega e responsabilidade.</label>{error && <div id="delivery-signature-error" className="feedback error-feedback" role="alert" aria-live="assertive"><X size={15} aria-hidden="true" /> <span className="feedback-copy">{error}</span></div>}<div className="signature-modal-actions"><button type="button" className="secondary-button" onClick={close}>Cancelar</button><button type="button" className="primary-button" onClick={() => void submit()} disabled={saving} aria-busy={saving}>{saving ? "Gerando documento..." : "Confirmar assinatura"}<Check size={16} aria-hidden="true" /></button></div></section></div>}</>;
}
