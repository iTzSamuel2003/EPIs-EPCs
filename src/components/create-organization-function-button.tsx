"use client";

import { KeyboardEvent, useState } from "react";
import { Plus, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getCurrentOrganizationProfile } from "@/lib/organization-context";
import { friendlyError } from "@/lib/ui-feedback";
import { normalizeEmployeeFunctionName } from "@/lib/employee-functions";

type CreatedFunction = { id: string; name: string };
type Props = {
  onCreated: (created: CreatedFunction) => void;
  buttonLabel?: string;
  className?: string;
};

export function CreateOrganizationFunctionButton({ onCreated, buttonLabel = "Cadastrar nova função", className = "secondary-button employee-function-create-trigger" }: Props) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function close() {
    if (saving) return;
    setOpen(false);
    setName("");
    setError("");
  }

  async function createFunction() {
    const normalizedName = name.trim().replace(/\s+/g, " ");
    if (!normalizedName) { setError("Informe o nome da função."); return; }
    if (normalizedName.length > 150) { setError("Use até 150 caracteres para o nome da função."); return; }
    if (saving) return;

    setSaving(true);
    setError("");
    try {
      const supabase = createClient();
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError) throw authError;
      if (!auth.user) throw new Error("Sua sessão expirou. Entre novamente.");

      const { data: profile, error: profileError } = await getCurrentOrganizationProfile(supabase, auth.user.id, auth.user.user_metadata?.full_name);
      if (profileError) throw profileError;
      if (!profile?.organization_id) throw new Error("Não foi possível identificar a organização do usuário.");

      const { data: existingFunctions, error: existingError } = await supabase
        .from("function_templates")
        .select("name")
        .eq("organization_id", profile.organization_id);
      if (existingError) throw existingError;
      if ((existingFunctions ?? []).some((item) => normalizeEmployeeFunctionName(item.name) === normalizeEmployeeFunctionName(normalizedName))) {
        setError("Essa função já está cadastrada nesta organização.");
        return;
      }

      const { data, error: insertError } = await supabase
        .from("function_templates")
        .insert({ organization_id: profile.organization_id, name: normalizedName, source_document: null })
        .select("id,name")
        .single();
      if (insertError || !data) {
        if (insertError?.code === "23505") { setError("Essa função já está cadastrada nesta organização."); return; }
        throw insertError ?? new Error("Não foi possível cadastrar a função.");
      }

      onCreated(data as CreatedFunction);
      setOpen(false);
      setName("");
    } catch (caught) {
      setError(friendlyError(caught, "Não foi possível cadastrar a função."));
    } finally {
      setSaving(false);
    }
  }

  function handleNameKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      void createFunction();
    }
  }

  return <>
    <button type="button" className={className} onClick={() => { setError(""); setOpen(true); }}>
      <Plus size={15} /> {buttonLabel}
    </button>
    {open && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section className="modal-card employee-function-create-modal" role="dialog" aria-modal="true" aria-labelledby="employee-function-create-title">
        <div className="modal-header">
          <div><p className="eyebrow">CADASTRO DA ORGANIZAÇÃO</p><h2 id="employee-function-create-title">Nova função</h2></div>
          <button type="button" className="close-modal" onClick={close} aria-label="Fechar" disabled={saving}><X size={19} /></button>
        </div>
        <p className="employee-function-create-description">A função ficará disponível nos cadastros desta organização. A criação não define lista de materiais nem habilita assiduidade automaticamente.</p>
        <div className="material-form">
          <label htmlFor="employee-function-create-name">Nome da função
            <input id="employee-function-create-name" value={name} onChange={(event) => setName(event.target.value)} onKeyDown={handleNameKeyDown} maxLength={150} placeholder="Ex.: Técnico de manutenção" autoFocus />
          </label>
          {error && <p className="login-error" role="alert">{error}</p>}
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={close} disabled={saving}>Cancelar</button>
            <button type="button" className="primary-button" onClick={() => void createFunction()} disabled={saving || !name.trim()}>{saving ? "Cadastrando..." : "Cadastrar função"}<Plus size={15} /></button>
          </div>
        </div>
      </section>
    </div>}
  </>;
}
