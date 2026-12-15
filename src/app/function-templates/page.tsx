"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { Boxes, Check, LoaderCircle, Pencil, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { getCurrentOrganizationProfile } from "@/lib/organization-context";
import { friendlyError } from "@/lib/ui-feedback";
import { FeedbackMessage } from "@/components/feedback-message";
import { CreateOrganizationFunctionButton } from "@/components/create-organization-function-button";
import { useCurrentUser } from "@/components/app-shell";
import { getContractAnnexNumbers, type ContractAnnexAssociation } from "@/lib/contract-annex";

type ItemType = "EPI" | "EPC" | "FERRAMENTAL";
type TemplateItem = { id?: string; material_id?: string | null; material_name: string; quantity: number; item_type: ItemType };
type ContractScenario = { id: string; code: string; name: string; source_annex: string };
type Template = { id: string; name: string; source_document: string | null; function_group: string | null; contract_scenario_id: string | null; contract_scenario: ContractScenario | null; function_template_items: TemplateItem[] };
type MaterialOption = { id: string; name: string; type: ItemType; unit: string; contract_item_code: string | null; contract_source: string | null };
type AnnexSetting = { annex_number: string; active: boolean };
type MaterialContractAnnex = ContractAnnexAssociation & { material_id: string };
type DraftItem = { material_id: string; material_name: string; quantity: string; item_type: ItemType };

const emptyItem = (): DraftItem => ({ material_id: "", material_name: "", quantity: "1", item_type: "EPI" });
function annexNumber(value: string | null | undefined) { return value?.match(/\d{1,2}/)?.[0].padStart(2, "0") ?? null; }
function isAnnexEnabled(sourceAnnex: string | null | undefined, enabledAnnexes: Set<string>) { const number = annexNumber(sourceAnnex); return !number || enabledAnnexes.has(number); }

export default function FunctionTemplatesPage() {
  const { role } = useCurrentUser();
  const canCreateOrganizationFunctions = role === "admin" || role === "rh";
  const [templates, setTemplates] = useState<Template[]>([]);
  const [materials, setMaterials] = useState<MaterialOption[]>([]);
  const [allMaterials, setAllMaterials] = useState<MaterialOption[]>([]);
  const [scenarios, setScenarios] = useState<ContractScenario[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [scenarioId, setScenarioId] = useState("");
  const [items, setItems] = useState<DraftItem[]>([emptyItem()]);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [retryKey, setRetryKey] = useState(0);
  const loadVersion = useRef(0);
  const saveLockRef = useRef(false);
  const selected = templates.find((template) => template.id === selectedId) ?? templates[0];

  async function load(preferredId?: string) {
    const version = ++loadVersion.current;
    setLoading(true);
    setError("");
    setTemplates([]);
    setMaterials([]);
    setAllMaterials([]);
    setScenarios([]);
    try {
      const supabase = createClient();
      const [{ data: templateData, error: templateError }, { data: materialData, error: materialError }, { data: scenarioData, error: scenarioError }, { data: annexSettings, error: annexSettingsError }, { data: annexData, error: annexError }] = await Promise.all([
        supabase.from("function_templates").select("id, name, source_document, function_group, contract_scenario_id, contract_scenario:contract_scenarios(id, code, name, source_annex), function_template_items(id, material_id, material_name, quantity, item_type)").order("name"),
        supabase.from("materials").select("id, name, type, unit, contract_item_code, contract_source").eq("status", "active").order("name"),
        supabase.from("contract_scenarios").select("id, code, name, source_annex").order("name"),
        supabase.from("organization_annex_settings").select("annex_number,active"),
        supabase.from("material_contract_annexes").select("material_id,annex_number,contract_item_code,contract_source"),
      ]);
      if (version !== loadVersion.current) return;
      if (templateError || materialError || scenarioError || annexSettingsError || annexError) setError(friendlyError(templateError ?? materialError ?? scenarioError ?? annexSettingsError ?? annexError, "Não foi possível carregar as listas."));
      else {
        const rows = (templateData ?? []) as unknown as Template[];
        const enabledAnnexes = new Set(((annexSettings ?? []) as AnnexSetting[]).filter((setting) => setting.active).map((setting) => annexNumber(setting.annex_number) ?? ""));
        const associationsByMaterial = new Map<string, MaterialContractAnnex[]>();
        for (const association of (annexData ?? []) as MaterialContractAnnex[]) {
          const links = associationsByMaterial.get(association.material_id) ?? [];
          links.push(association);
          associationsByMaterial.set(association.material_id, links);
        }
        setTemplates(rows);
        setMaterials(((materialData ?? []) as MaterialOption[]).filter((material) => {
          const annexes = getContractAnnexNumbers(material, associationsByMaterial.get(material.id) ?? []);
          return !annexes.length || annexes.some((annex) => enabledAnnexes.has(annex));
        }));
        setAllMaterials((materialData ?? []) as MaterialOption[]);
        setScenarios(((scenarioData ?? []) as ContractScenario[]).filter((scenario) => isAnnexEnabled(scenario.source_annex, enabledAnnexes)));
        setSelectedId(preferredId && rows.some((template) => template.id === preferredId) ? preferredId : rows[0]?.id ?? "");
      }
    } catch (caught) {
      if (version === loadVersion.current) setError(friendlyError(caught, "Não foi possível carregar as listas."));
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }

  useEffect(() => { void Promise.resolve().then(() => load()); return () => { loadVersion.current += 1; }; }, [retryKey]);

  function retryLoad() { setRetryKey((current) => current + 1); }

  function openNew() {
    setEditingId(null); setName(""); setScenarioId(""); setItems([emptyItem()]); setError(""); setSuccess(""); setShowForm(true);
  }

  function openEdit() {
    if (!selected) return;
    setEditingId(selected.id); setName(selected.name); setScenarioId(selected.contract_scenario_id ?? "");
    setItems(selected.function_template_items.map((item) => ({ material_id: item.material_id ?? "", material_name: item.material_name, quantity: String(item.quantity), item_type: item.item_type })));
    setError(""); setSuccess(""); setShowForm(true);
  }

  function updateItem(index: number, field: keyof DraftItem, value: string) {
    setItems((current) => current.map((item, itemIndex) => {
      if (itemIndex !== index) return item;
      return field === "material_name"
        ? { ...item, material_name: value, material_id: "" }
        : { ...item, [field]: value };
    }));
  }

  function chooseMaterial(index: number, materialId: string) {
    const material = materials.find((item) => item.id === materialId);
    if (!material) return;
    setItems((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, material_id: material.id, material_name: material.name, item_type: material.type } : item));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || saveLockRef.current) return;
    setError(""); setSuccess("");
    let atomicItems = items.map((item) => ({ material_id: item.material_id || null, material_name: item.material_name.trim().toLocaleUpperCase("pt-BR"), quantity: Number(item.quantity), item_type: item.item_type }))
      .filter((item) => item.material_name && Number.isInteger(item.quantity) && item.quantity > 0);
    if (!name.trim()) { setError("Informe o nome da função."); return; }
    if (scenarioId && !scenarios.some((scenario) => scenario.id === scenarioId)) { setError("O cenário escolhido pertence a um anexo inativo. Selecione um cenário habilitado ou remova o vínculo."); return; }
    const unavailableMaterial = atomicItems.find((item) => item.material_id && !materials.some((material) => material.id === item.material_id));
    if (unavailableMaterial) { setError(`“${unavailableMaterial.material_name}” está vinculado a um anexo inativo. Remova o item ou selecione um material disponível.`); return; }
    const inactiveMaterialName = atomicItems.find((item) => !item.material_id && allMaterials.some((material) => material.name.trim().toLocaleLowerCase("pt-BR") === item.material_name.toLocaleLowerCase("pt-BR")) && !materials.some((material) => material.name.trim().toLocaleLowerCase("pt-BR") === item.material_name.toLocaleLowerCase("pt-BR")));
    if (inactiveMaterialName) { setError(`“${inactiveMaterialName.material_name}” existe apenas em um anexo inativo. Selecione outro material ou ajuste o vínculo contratual.`); return; }
    if (!atomicItems.length || atomicItems.length !== items.length) { setError("Informe o material e uma quantidade maior que zero em todos os itens."); return; }
    if (new Set(atomicItems.map((item) => item.material_name.toLocaleLowerCase("pt-BR"))).size !== atomicItems.length) { setError("Não repita o mesmo material na lista."); return; }
    saveLockRef.current = true;
    setSaving(true);
    try {
      const supabase = createClient();
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError) { setError(friendlyError(authError, "Não foi possível concluir a operação.")); return; }
      if (!auth.user) { setError("Sua sessão expirou. Entre novamente."); return; }
      const { data: profile, error: profileError } = await getCurrentOrganizationProfile(supabase, auth.user.id, auth.user.user_metadata?.full_name);
      if (profileError) { setError(friendlyError(profileError, "Não foi possível concluir a operação.")); return; }
      if (!profile?.organization_id) { setError("Não foi possível identificar a organização do usuário."); return; }
      const materialByName = new Map(materials.map((material) => [material.name.trim().toLocaleLowerCase("pt-BR"), material.id]));
      const missingCatalogItems = atomicItems.filter((item) => !materialByName.has(item.material_name.toLocaleLowerCase("pt-BR"))).map((item) => ({
        organization_id: profile.organization_id, internal_code: null, name: item.material_name.toLocaleUpperCase("pt-BR"), type: item.item_type, unit: "un.",
        minimum_stock: 0, status: "active",
        notes: "Cadastro criado a partir de Lista por função. Conferir CA, marca, modelo, custos e estoque mínimo.",
      }));
      if (missingCatalogItems.length) {
        const { error: materialError } = await supabase.from("materials").insert(missingCatalogItems);
        if (materialError) { setError(friendlyError(materialError, "Não foi possível concluir a operação.")); return; }
        const { data: refreshedMaterials, error: refreshError } = await supabase.from("materials").select("id,name,type,unit").eq("organization_id", profile.organization_id).eq("status", "active");
        if (refreshError) { setError(friendlyError(refreshError, "Não foi possível atualizar a lista.")); return; }
        refreshedMaterials?.forEach((material) => materialByName.set(material.name.trim().toLocaleLowerCase("pt-BR"), material.id));
      }
      atomicItems = atomicItems.map((item) => ({ ...item, material_id: item.material_id ?? materialByName.get(item.material_name.toLocaleLowerCase("pt-BR")) ?? null }));
      const { data: savedTemplateId, error: saveError } = await supabase.rpc("save_function_template", {
        p_template_id: editingId,
        p_name: name.trim(),
        p_source_document: editingId ? selected?.source_document ?? null : null,
        p_contract_scenario_id: scenarioId || null,
        p_items: atomicItems,
      });
      if (saveError || !savedTemplateId) { setError(friendlyError(saveError, "Não foi possível salvar a lista.")); return; }
      setSuccess(editingId ? "Lista por função atualizada." : "Nova função e sua lista foram cadastradas.");
      setShowForm(false); await load(savedTemplateId);
    } catch (caught) {
      setError(friendlyError(caught, "Não foi possível salvar a lista."));
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
    return;
    /*
    event.preventDefault();
    setError(""); setSuccess("");
    const validItems = items.map((item) => ({ material_id: item.material_id || null, material_name: item.material_name.trim(), quantity: Number(item.quantity), item_type: item.item_type }))
      .filter((item) => item.material_name && Number.isInteger(item.quantity) && item.quantity > 0);
    if (!name.trim()) { setError("Informe o nome da função."); return; }
    if (!validItems.length || validItems.length !== items.length) { setError("Informe o material e uma quantidade maior que zero em todos os itens."); return; }
    if (new Set(validItems.map((item) => item.material_name.toLocaleLowerCase("pt-BR"))).size !== validItems.length) { setError("Não repita o mesmo material na lista."); return; }

    setSaving(true);
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getUser();
    const { data: profile } = auth.user ? await getCurrentOrganizationProfile(supabase, auth.user.id, auth.user.user_metadata?.full_name) : { data: null };
    if (!profile?.organization_id) { setError("Não foi possível identificar a organização do usuário."); setSaving(false); return; }

    let templateId = editingId;
    if (templateId) {
      const { error: updateError } = await supabase.from("function_templates").update({ name: name.trim(), source_document: sourceDocument.trim() || null, contract_scenario_id: scenarioId || null }).eq("id", templateId);
      if (updateError) { setError(friendlyError(updateError, "Não foi possível concluir a operação.")); setSaving(false); return; }
      const { error: deleteError } = await supabase.from("function_template_items").delete().eq("template_id", templateId);
      if (deleteError) { setError(friendlyError(deleteError, "Não foi possível concluir a operação.")); setSaving(false); return; }
    } else {
      const { data, error: insertError } = await supabase.from("function_templates").insert({ organization_id: profile.organization_id, name: name.trim(), source_document: sourceDocument.trim() || null, contract_scenario_id: scenarioId || null }).select("id").single();
      if (insertError || !data) { setError(friendlyError(insertError, "Não foi possível criar a função.")); setSaving(false); return; }
      templateId = data.id;
    }

    const knownNames = new Set(materials.map((item) => item.name.trim().toLocaleLowerCase("pt-BR")));
    const missingCatalogItems = validItems.filter((item) => !knownNames.has(item.material_name.toLocaleLowerCase("pt-BR"))).map((item) => ({
      organization_id: profile.organization_id, internal_code: null, name: item.material_name, type: item.item_type, unit: "un.",
      minimum_stock: 0, status: "active",
      notes: "Cadastro criado a partir de Lista por função. Conferir CA, marca, modelo, custos e estoque mínimo.",
    }));
    if (missingCatalogItems.length) {
      const { error: materialError } = await supabase.from("materials").insert(missingCatalogItems);
      if (materialError) { setError(friendlyError(materialError, "Não foi possível concluir a operação.")); setSaving(false); return; }
      const { data: refreshedMaterials } = await supabase.from("materials").select("id,name,type,unit").eq("organization_id", profile.organization_id).eq("status", "active");
      const byName = new Map((refreshedMaterials ?? []).map((material) => [material.name.trim().toLocaleLowerCase("pt-BR"), material.id]));
      validItems.forEach((item) => { if (!item.material_id) item.material_id = byName.get(item.material_name.toLocaleLowerCase("pt-BR")) ?? null; });
    }

    const { error: itemError } = await supabase.from("function_template_items").insert(validItems.map((item) => ({ ...item, organization_id: profile.organization_id, template_id: templateId })));
    if (itemError) { setError(friendlyError(itemError, "Não foi possível concluir a operação.")); setSaving(false); return; }
    setSuccess(editingId ? "Lista por função atualizada." : "Nova função e sua lista foram cadastradas.");
    setShowForm(false); await load(templateId ?? undefined); setSaving(false);
    */
  }

  return <main className="module-shell function-templates-page">
    <header className="module-header"><div><p className="eyebrow">PADRÕES DE DISTRIBUIÇÃO</p><h1>Listas por função</h1><p className="module-subtitle">Defina materiais sugeridos e cadastre funções da organização.</p></div><div className="header-actions">{canCreateOrganizationFunctions && <CreateOrganizationFunctionButton buttonLabel="Cadastrar função" onCreated={(created) => { setSuccess(`Função “${created.name}” cadastrada nesta organização.`); void load(created.id); }} />}<button className="primary-button" onClick={openNew}><Plus size={17} /> Nova lista</button></div></header>
    {success && <div className="feedback success-feedback" role="status"><Check size={17} /> {success}</div>}
    {error && !showForm && <FeedbackMessage onRetry={retryLoad}>{error}</FeedbackMessage>}
    {loading ? <div className="module-loading"><LoaderCircle className="spin" size={22} /> Carregando listas...</div> : <section className="function-template-layout"><div className="panel template-selector"><div className="panel-header"><div><h2>Funções cadastradas</h2><p>{templates.length} função(ões) disponíveis</p></div></div><div className="template-options">{templates.map((template) => <button type="button" key={template.id} className={template.id === selected?.id ? "selected" : ""} onClick={() => setSelectedId(template.id)}><span className="template-option-icon"><Boxes size={17} /></span><span><strong>{template.name}</strong><small>{template.function_template_items.length ? `${template.function_template_items.length} materiais` : "Sem lista de materiais"}</small></span></button>)}</div>{!templates.length && <div className="empty-state"><ShieldCheck size={27} /><strong>Nenhuma função cadastrada</strong><span>Cadastre uma função ou crie uma nova lista de materiais.</span></div>}</div>{selected && <section className="panel template-detail"><div className="panel-header"><div><p className="eyebrow">{selected.function_template_items.length ? "LISTA PRÉ-DEFINIDA" : "FUNÇÃO DA ORGANIZAÇÃO"}</p><h2>{selected.name}</h2><p>{selected.function_template_items.length ? `${selected.function_template_items.length} itens · quantidades sugeridas` : "Disponível nos campos de função; ainda sem lista de materiais."}</p></div><button type="button" className="action-button" onClick={openEdit}><Pencil size={14} /> {selected.function_template_items.length ? "Editar lista" : "Adicionar materiais"}</button></div>{selected.function_template_items.length ? <div className="table-wrap"><table aria-label={`Materiais da lista ${selected.name}`}><thead><tr><th scope="col">MATERIAL</th><th scope="col">TIPO</th><th scope="col">QUANTIDADE</th></tr></thead><tbody>{selected.function_template_items.map((item) => <tr key={item.id ?? item.material_name}><td><strong>{item.material_name}</strong></td><td><span className={`type-badge ${item.item_type === "EPI" ? "epi" : item.item_type === "EPC" ? "epc" : "ferramental"}`}>{item.item_type === "FERRAMENTAL" ? "Ferramental" : item.item_type}</span></td><td><strong>{item.quantity}</strong> un.</td></tr>)}</tbody></table></div> : <div className="empty-state"><Boxes size={25} /><strong>Função cadastrada sem materiais predefinidos</strong><span>Ela já pode ser selecionada no cadastro de funcionários. Se necessário, adicione depois uma lista para sugerir materiais na entrega.</span><button type="button" className="secondary-button" onClick={openEdit}>Adicionar materiais sugeridos</button></div>}</section>}</section>}
    {showForm && <div className="modal-backdrop"><section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="function-template-dialog-title"><div className="modal-header"><div><p className="eyebrow">{editingId ? "ATUALIZAR LISTA" : "NOVA LISTA"}</p><h2 id="function-template-dialog-title">{editingId ? "Editar materiais da função" : "Cadastrar nova função"}</h2></div><button type="button" className="close-modal" onClick={() => setShowForm(false)} aria-label="Fechar"><X size={19} /></button></div><form className="material-form" onSubmit={save}><label>Função<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Eletricista de linha viva" required /></label><label>Cenário contratual (opcional)<select value={scenarioId} onChange={(event) => setScenarioId(event.target.value)}><option value="">Sem vínculo a cenário</option>{scenarios.map((scenario) => <option key={scenario.id} value={scenario.id}>{scenario.name} · {scenario.source_annex}</option>)}</select></label><div className="delivery-items-header"><div><h3>Materiais pré-definidos</h3><p>Selecione do catálogo ou informe um novo material para cadastrá-lo.</p></div><button className="secondary-button" type="button" onClick={() => setItems((current) => [...current, emptyItem()])}><Plus size={15} /> Adicionar material</button></div><div className="delivery-items">{items.map((item, index) => <div className="delivery-item-row" key={index}><span className="item-index">{index + 1}</span><label>Material<select value="" onChange={(event) => chooseMaterial(index, event.target.value)}><option value="">Selecionar do catálogo</option>{materials.map((material) => <option key={material.id} value={material.id}>{material.name} ({material.type})</option>)}</select><input value={item.material_name} onChange={(event) => updateItem(index, "material_name", event.target.value)} placeholder="Ou digite um novo material" required /></label><label>Tipo<select value={item.item_type} onChange={(event) => updateItem(index, "item_type", event.target.value)}><option value="EPI">EPI</option><option value="EPC">EPC</option><option value="FERRAMENTAL">Ferramental</option></select></label><label>Quantidade<input type="number" min="1" step="1" value={item.quantity} onChange={(event) => updateItem(index, "quantity", event.target.value)} required /></label>{items.length > 1 && <button type="button" className="remove-item" aria-label={`Remover material ${index + 1}`} onClick={() => setItems((current) => current.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={17} /></button>}</div>)}</div>{error && <p className="login-error">{error}</p>}<div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setShowForm(false)}>Cancelar</button><button className="primary-button" disabled={saving}>{saving ? "Salvando..." : editingId ? "Salvar lista" : "Cadastrar função"}<Check size={16} /></button></div></form></section></div>}
  </main>;
}
