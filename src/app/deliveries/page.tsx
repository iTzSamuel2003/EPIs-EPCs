"use client";

import { ChangeEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, ClipboardCheck, LoaderCircle, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { getCurrentOrganizationProfile } from "@/lib/organization-context";
import { friendlyError } from "@/lib/ui-feedback";
import { RecentDeliveries } from "@/components/recent-deliveries";
import { DeliveryTermPrintSheet, type DeliveryTermSnapshot } from "@/components/delivery-term-print-sheet";
import { uploadTransactionPhotos } from "@/lib/transaction-attachments";
import { FeedbackMessage } from "@/components/feedback-message";
import { getContractAnnexNumbers, type ContractAnnexAssociation } from "@/lib/contract-annex";

type Employee = { id: string; full_name: string; registration: string; department: string | null; unit: string | null; base_id: string | null; job_title?: string | null; function_name?: string | null };
type Material = { id: string; name: string; internal_code: string; unit: string; replacement_interval_days: number | null; test_required: boolean; report_required: boolean; ca_required: boolean; contract_item_code: string | null; contract_source: string | null };
type MaterialVariant = { id: string; material_id: string; name: string; size: string | null; active: boolean };
type TestLot = { base_id: string; material_id: string; variant_id: string | null; lot_number: string; entry_date: string; available_quantity: number; expires_at: string | null; ca_number: string | null; ca_expires_at: string | null; test_number: string | null; test_performed_at: string | null; test_expires_at: string | null; test_report_number: string | null };
type CaCertificate = { ca_number: string; valid_until: string | null; status: string | null };
type DeliveryItem = { material_id: string; materialQuery: string; variant_id: string; quantity: string; expected_replacement_at: string; ca_number: string; ca_expires_at: string; test_performed_at: string; test_expires_at: string; test_report_number: string; return_enabled: boolean; return_delivery_item_id: string; return_quantity: string; return_equipment_condition: string; return_destination: string; return_incident_type: string; return_incident_description: string; return_deduction_requested: boolean };
type EmployeeHeldItem = { id: string; quantity: number; returned: number; pending_return: number; material_id: string; variant_id: string | null; material: { name: string; unit: string } | null; variant: { name: string; size: string | null } | null };
type FunctionTemplate = { id: string; name: string; contract_scenario: { source_annex: string } | { source_annex: string }[] | null; items: Array<{ material_name: string; material_id: string | null; quantity: number }> };
type AnnexSetting = { annex_number: string; active: boolean };
type MaterialContractAnnex = ContractAnnexAssociation & { material_id: string };
type DeliverySnapshot = DeliveryTermSnapshot;
type PendingDelivery = { id: string; organization_id: string; employee_id: string; requested_by: string; delivered_at: string; reason: string; notes: string | null; request_items: Array<{ material_id: string; variant_id: string | null; quantity: number; expected_replacement_at: string | null }>; exchange_return_id: string | null; snapshot: DeliverySnapshot | null; status: "pending_signature" | "completed" | "cancelled"; cancellation_reason: "manual" | "expired" | null; stock_reserved: boolean; completed_delivery_id: string | null; created_at: string; employee: { full_name: string; registration: string | null } | null };
type PendingSignatureLink = { pending_delivery_id: string; expires_at: string; used_at: string | null; revoked_at: string | null; created_at?: string };
type PendingLink = { id: string; url: string; expires_at: string; snapshot: DeliverySnapshot };
const newDeliveryItem = (): DeliveryItem => ({ material_id: "", materialQuery: "", variant_id: "", quantity: "1", expected_replacement_at: "", ca_number: "", ca_expires_at: "", test_performed_at: "", test_expires_at: "", test_report_number: "", return_enabled: false, return_delivery_item_id: "", return_quantity: "1", return_equipment_condition: "good", return_destination: "stock", return_incident_type: "normal", return_incident_description: "", return_deduction_requested: false });
function calculateReplacementDate(deliveredAt: string, intervalDays: number | null) { if (!deliveredAt || !intervalDays) return ""; const date = new Date(`${deliveredAt}T00:00:00`); date.setDate(date.getDate() + intervalDays); return localDateValue(date); }
function localDateValue(date = new Date()) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function signatureTimeRemaining(expiresAt: string, now: number) { const remaining = Date.parse(expiresAt) - now; if (!Number.isFinite(remaining) || remaining <= 0) return "prazo encerrado"; const minutes = Math.ceil(remaining / 60000); const days = Math.floor(minutes / 1440); const hours = Math.floor((minutes % 1440) / 60); const rest = minutes % 60; if (days) return `expira em ${days}d ${hours}h`; if (hours) return `expira em ${hours}h ${rest}min`; return `expira em ${rest}min`; }
function normalize(value: string) { return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim(); }
function annexNumber(value: string | null | undefined) { return value?.match(/\d{1,2}/)?.[0].padStart(2, "0") ?? null; }
function isAnnexEnabled(sourceAnnex: string | null | undefined, enabledAnnexes: Set<string>) { const number = annexNumber(sourceAnnex); return !number || enabledAnnexes.has(number); }
function templateAnnex(template: Pick<FunctionTemplate, "contract_scenario">) { const scenario = Array.isArray(template.contract_scenario) ? template.contract_scenario[0] : template.contract_scenario; return scenario?.source_annex; }
function isValidDateValue(value: string) { if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false; const [year, month, day] = value.split("-").map(Number); const date = new Date(year, month - 1, day); return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day; }
function functionKey(value: string) { return normalize(value).replace(/\s+(vi|v|iv|iii|ii|i)$/, "").replace(/\beletricista\s+lm\b/g, "eletricista de linha morta").replace(/\beletricista\s+lv\b/g, "eletricista de linha viva").replace(/\beletricista\s+linha\s+morta\b/g, "eletricista de linha morta").replace(/\beletricista\s+linha\s+viva\b/g, "eletricista de linha viva").replace(/\bmotorista\s+operador\s+munck\b/g, "motorista operador de munck"); }
const reasons = [["admission", "Admissão"], ["periodic_change", "Troca periódica"], ["damaged", "Equipamento danificado"], ["lost", "Equipamento perdido"], ["role_change", "Alteração de função"], ["replacement", "Substituição"], ["other", "Outro"]];
const returnReasons = [["replacement", "Substituição"], ["termination", "Desligamento"], ["role_change", "Alteração de função"], ["damaged", "Equipamento danificado"], ["voluntary", "Devolução voluntária"], ["other", "Outro"]];
const returnIncidentLabels: Record<string, string> = { normal: "Devolução normal", misuse: "Mau uso", loss: "Extravio", theft: "Furto", damage: "Dano", other: "Outra ocorrência" };

export default function DeliveriesPage() {
  const [variants, setVariants] = useState<MaterialVariant[]>([]); const [testLots, setTestLots] = useState<TestLot[]>([]); const [caCertificates, setCaCertificates] = useState<Record<string, CaCertificate>>({});
  const [employeeHeldItems, setEmployeeHeldItems] = useState<EmployeeHeldItem[]>([]); const [exchangeEnabled, setExchangeEnabled] = useState(false); const [existingAssignmentMode, setExistingAssignmentMode] = useState(false); const [exchangeLoading, setExchangeLoading] = useState(false); const [exchangeLoadError, setExchangeLoadError] = useState(""); const [exchangeReturnReason, setExchangeReturnReason] = useState("replacement");
  const [employees, setEmployees] = useState<Employee[]>([]); const [materials, setMaterials] = useState<Material[]>([]); const [allMaterials, setAllMaterials] = useState<Material[]>([]); const [templates, setTemplates] = useState<FunctionTemplate[]>([]); const [employeeId, setEmployeeId] = useState(""); const [employeeFunction, setEmployeeFunction] = useState(""); const [employeeQuery, setEmployeeQuery] = useState(""); const [employeeSuggestionsOpen, setEmployeeSuggestionsOpen] = useState(false); const [materialSuggestionsOpen, setMaterialSuggestionsOpen] = useState<number | null>(null); const [reason, setReason] = useState("admission"); const [deliveredAt, setDeliveredAt] = useState(localDateValue()); const [notes, setNotes] = useState(""); const [items, setItems] = useState<DeliveryItem[]>([newDeliveryItem()]); const [photoFiles, setPhotoFiles] = useState<File[]>([]); const [loading, setLoading] = useState(true); const [variantsLoading, setVariantsLoading] = useState(true); const [saving, setSaving] = useState(false); const [error, setError] = useState(""); const [success, setSuccess] = useState(""); const [canRetryLoad, setCanRetryLoad] = useState(true);
  const loadOptionsRequestRef = useRef(0);
  const exchangeLoadRequestRef = useRef(0);
  const submitLockRef = useRef(false);
  const mountedRef = useRef(true);
  const [pendingDeliveries, setPendingDeliveries] = useState<PendingDelivery[]>([]);
  const [cancelledDeliveries, setCancelledDeliveries] = useState<PendingDelivery[]>([]);
  const [pendingLinks, setPendingLinks] = useState<Record<string, PendingSignatureLink>>({});
  const [clockNow, setClockNow] = useState(() => Date.now());
  const [activePendingLink, setActivePendingLink] = useState<PendingLink | null>(null);
  const [pendingBusyId, setPendingBusyId] = useState("");
  const [pendingLinkBusyId, setPendingLinkBusyId] = useState("");
  const [pendingFeedback, setPendingFeedback] = useState("");
  const [pendingError, setPendingError] = useState("");
  const [printSnapshot, setPrintSnapshot] = useState<DeliverySnapshot | null>(null);
  const [currentUserId, setCurrentUserId] = useState("");
  const activeSignatureRef = useRef<HTMLElement | null>(null);
  const pendingStatusRef = useRef(new Map<string, string>());
  const pendingPhotosRef = useRef(new Map<string, File[]>());
  const pendingRefreshInFlightRef = useRef(false);
  useEffect(() => {
    if (!activePendingLink) return;
    const frame = window.requestAnimationFrame(() => {
      activeSignatureRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      activeSignatureRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activePendingLink]);
  function clearLoadedOptions() {
    setEmployees([]);
    setMaterials([]);
    setAllMaterials([]);
    setTemplates([]);
    setVariants([]); setTestLots([]); setCaCertificates({});
  }
  function selectPhotos(event: ChangeEvent<HTMLInputElement>) { setCanRetryLoad(false); const files = Array.from(event.target.files ?? []); event.target.value = ""; const invalid = files.find((file) => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024); if (invalid) { setError(invalid.size > 10 * 1024 * 1024 ? "Cada foto deve ter no máximo 10 MB." : "As fotos devem estar em formato JPG, PNG ou WEBP."); return; } setPhotoFiles((current) => [...current, ...files].slice(0, 5)); }
  const loadOptions = useCallback(async () => {
    mountedRef.current = true;
    const requestId = ++loadOptionsRequestRef.current;
    setLoading(true);
    try {
      const supabase = createClient();
      const [{ data: employeeData, error: employeeError }, { data: materialData, error: materialError }, { data: lotData, error: lotError }, { data: templateData, error: templateError }, { data: annexSettings, error: annexSettingsError }, { data: annexData, error: annexError }] = await Promise.all([
        supabase.from("employees").select("id, full_name, registration, department, unit, base_id, job_title, function_name").eq("status", "active").order("full_name"),
        supabase.from("materials").select("id, name, internal_code, unit, replacement_interval_days, test_required, report_required, ca_required, contract_item_code, contract_source").eq("status", "active").order("name"),
        supabase.from("material_lots").select("base_id, material_id, variant_id, lot_number, entry_date, expires_at, available_quantity, ca_number, ca_expires_at, test_number, test_performed_at, test_expires_at, test_report_number"),
        supabase.from("function_templates").select("id, name, contract_scenario:contract_scenarios(source_annex), function_template_items(material_name, material_id, quantity)").order("name"),
        supabase.from("organization_annex_settings").select("annex_number,active"),
        supabase.from("material_contract_annexes").select("material_id,annex_number,contract_item_code,contract_source"),
      ]);
      if (!mountedRef.current || requestId !== loadOptionsRequestRef.current) return;
      const firstError = employeeError ?? materialError ?? lotError ?? templateError ?? annexSettingsError ?? annexError;
      if (firstError) {
        clearLoadedOptions();
        setCanRetryLoad(true);
        setError(friendlyError(firstError, "Não foi possível carregar os dados."));
        return;
      }
      const caNumbers = [...new Set((lotData ?? []).map((lot) => lot.ca_number?.trim()).filter((number): number is string => Boolean(number)))];
      if (caNumbers.length) {
        const { data: certificateData } = await supabase.from("ca_certificates").select("ca_number,valid_until,status").in("ca_number", caNumbers);
        if (!mountedRef.current || requestId !== loadOptionsRequestRef.current) return;
        setCaCertificates((certificateData ?? []).reduce<Record<string, CaCertificate>>((sum, certificate) => { sum[certificate.ca_number] = certificate as CaCertificate; return sum; }, {}));
      } else {
        setCaCertificates({});
      }
      const enabledAnnexes = new Set(((annexSettings ?? []) as AnnexSetting[]).filter((setting) => setting.active).map((setting) => annexNumber(setting.annex_number) ?? ""));
      const associationsByMaterial = new Map<string, MaterialContractAnnex[]>();
      for (const association of (annexData ?? []) as MaterialContractAnnex[]) {
        const links = associationsByMaterial.get(association.material_id) ?? [];
        links.push(association);
        associationsByMaterial.set(association.material_id, links);
      }
      const loadedMaterials = (materialData ?? []) as Material[];
      const availableMaterials = loadedMaterials.filter((material) => {
        const annexes = getContractAnnexNumbers(material, associationsByMaterial.get(material.id) ?? []);
        return !annexes.length || annexes.some((annex) => enabledAnnexes.has(annex));
      });
      setEmployees((employeeData ?? []) as Employee[]);
      setAllMaterials(loadedMaterials);
      setTestLots((lotData ?? []) as TestLot[]);
      setMaterials(availableMaterials);
      setTemplates(((templateData ?? []) as Array<{ id: string; name: string; contract_scenario: { source_annex: string } | { source_annex: string }[] | null; function_template_items: Array<{ material_name: string; material_id: string | null; quantity: number }> }>).filter((template) => isAnnexEnabled(templateAnnex(template), enabledAnnexes)).map((template) => ({ id: template.id, name: template.name, contract_scenario: template.contract_scenario, items: template.function_template_items })));
    } catch (unexpectedError) {
      if (mountedRef.current && requestId === loadOptionsRequestRef.current) {
        clearLoadedOptions();
        setCanRetryLoad(true);
        setError(friendlyError(unexpectedError, "Não foi possível carregar os dados."));
      }
    } finally {
      if (mountedRef.current && requestId === loadOptionsRequestRef.current) setLoading(false);
    }
  }, []);
  const refreshPendingDeliveries = useCallback(async () => {
    if (pendingRefreshInFlightRef.current) return;
    pendingRefreshInFlightRef.current = true;
    try {
      const supabase = createClient();
      const [{ data: authData }, { data: activeData, error: activeError }, { data: cancelledData, error: cancelledError }] = await Promise.all([
        supabase.auth.getUser(),
        supabase.from("pending_deliveries").select("id,organization_id,employee_id,requested_by,delivered_at,reason,notes,request_items,exchange_return_id,snapshot,status,cancellation_reason,stock_reserved,completed_delivery_id,created_at,employee:employees(full_name,registration)").in("status", ["pending_signature", "completed"]).order("created_at", { ascending: false }).limit(80),
        supabase.from("pending_deliveries").select("id,organization_id,employee_id,requested_by,delivered_at,reason,notes,request_items,exchange_return_id,snapshot,status,cancellation_reason,stock_reserved,completed_delivery_id,created_at,employee:employees(full_name,registration)").eq("status", "cancelled").order("created_at", { ascending: false }).limit(100),
      ]);
      if (authData.user) setCurrentUserId(authData.user.id);
      if (activeError || cancelledError) { setPendingError(friendlyError(activeError ?? cancelledError, "Não foi possível carregar as fichas de entrega.")); return; }
      setPendingError("");
      const records = [...(activeData ?? []), ...(cancelledData ?? [])] as unknown as PendingDelivery[];
      const currentPending = records.filter((record) => record.status === "pending_signature");
      const cancelled = records.filter((record) => record.status === "cancelled");
      setPendingDeliveries(currentPending);
      setCancelledDeliveries(cancelled);
      const pendingIds = records.map((record) => record.id);
      if (pendingIds.length) {
        const { data: statusResponse, error: linksError } = await supabase.functions.invoke("list-pending-delivery-link-statuses", { body: { pending_delivery_ids: pendingIds } });
        if (linksError) { setPendingError(friendlyError(linksError, "Não foi possível carregar os prazos dos links.")); return; }
        const links = (statusResponse as { links?: PendingSignatureLink[] } | null)?.links;
        if (!Array.isArray(links)) { setPendingError("Não foi possível carregar os prazos dos links."); return; }
        const latestLinks: Record<string, PendingSignatureLink> = {};
        for (const link of (links ?? []) as PendingSignatureLink[]) if (!latestLinks[link.pending_delivery_id]) latestLinks[link.pending_delivery_id] = link;
        setPendingLinks(latestLinks);
      } else setPendingLinks({});
      for (const record of records) {
        const previousStatus = pendingStatusRef.current.get(record.id);
        if (previousStatus === "pending_signature" && record.status === "completed") {
          window.dispatchEvent(new Event("delivery-created"));
          const files = pendingPhotosRef.current.get(record.id);
          if (files?.length && record.completed_delivery_id) {
            const photoResult = await uploadTransactionPhotos(supabase, { files, recordId: record.completed_delivery_id, type: "delivery" });
            const returnPhotoResult = record.exchange_return_id
              ? await uploadTransactionPhotos(supabase, { files, recordId: record.exchange_return_id, type: "return" })
              : null;
            if (photoResult.error || returnPhotoResult?.error) setPendingError("O recebimento foi registrado, mas uma ou mais fotos não foram anexadas. Anexe-as depois nas fichas da entrega/devolução.");
            pendingPhotosRef.current.delete(record.id);
          }
        }
        pendingStatusRef.current.set(record.id, record.status);
      }
    } catch (caught) { setPendingError(friendlyError(caught, "Não foi possível atualizar as fichas pendentes.")); }
    finally { pendingRefreshInFlightRef.current = false; }
  }, []);
  useEffect(() => {
    void refreshPendingDeliveries();
    const timer = window.setInterval(() => void refreshPendingDeliveries(), 12000);
    window.addEventListener("focus", refreshPendingDeliveries);
    window.addEventListener("delivery-created", refreshPendingDeliveries);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshPendingDeliveries);
      window.removeEventListener("delivery-created", refreshPendingDeliveries);
    };
  }, [refreshPendingDeliveries]);
  useEffect(() => { const refresh = () => void loadOptions(); const events = ["delivery-created", "stock-reservation-updated", "return-created", "stock-entry-created", "stock-entry-updated", "stock-entry-deleted"]; events.forEach((eventName) => window.addEventListener(eventName, refresh)); void loadOptions(); return () => { mountedRef.current = false; events.forEach((eventName) => window.removeEventListener(eventName, refresh)); }; }, [loadOptions]);
  useEffect(() => { if (!success) return; const timer = window.setTimeout(() => setSuccess(""), 4500); return () => window.clearTimeout(timer); }, [success]);
  useEffect(() => { const timer = window.setInterval(() => setClockNow(Date.now()), 15000); return () => window.clearInterval(timer); }, []);
  function retryLoadOptions() { if (!canRetryLoad && !error) return; setLoading(true); setError(""); void loadOptions(); }
  useEffect(() => {
    let active = true;
    setVariantsLoading(true);
    async function loadVariants() {
      try {
        const { data, error: variantError } = await createClient().from("material_variants").select("id,material_id,name,size,active").eq("active", true).order("name");
        if (!active) return;
        if (variantError) {
          setVariants([]);
          setCanRetryLoad(true);
          setError(friendlyError(variantError, "Não foi possível carregar as variações."));
          return;
        }
        setVariants((data ?? []) as MaterialVariant[]);
      } catch (unexpectedError) {
        if (active) {
          setVariants([]);
          setCanRetryLoad(true);
          setError(friendlyError(unexpectedError, "Não foi possível carregar as variações."));
        }
      } finally {
        if (active) setVariantsLoading(false);
      }
    }
    void loadVariants();
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!exchangeEnabled || !employeeId) {
      exchangeLoadRequestRef.current += 1;
      setEmployeeHeldItems([]);
      setExchangeLoading(false);
      setExchangeLoadError("");
      return;
    }
    let active = true;
    const requestId = ++exchangeLoadRequestRef.current;
    setExchangeLoading(true);
    setExchangeLoadError("");
    async function loadHeldItems() {
      try {
        const supabase = createClient();
        const { data: deliveryData, error: deliveryError } = await supabase.from("deliveries")
          .select("id")
          .eq("employee_id", employeeId);
        if (deliveryError) throw deliveryError;
        const deliveryIds = (deliveryData ?? []).map((delivery) => delivery.id);
        if (!deliveryIds.length) {
          if (active && requestId === exchangeLoadRequestRef.current) setEmployeeHeldItems([]);
          return;
        }
        const { data: deliveredData, error: deliveredError } = await supabase.from("delivery_items")
          .select("id,quantity,material_id,variant_id,material:materials(name,unit),variant:material_variants(name,size)")
          .in("delivery_id", deliveryIds);
        if (deliveredError) throw deliveredError;
        const deliveredItems = (deliveredData ?? []) as unknown as Array<Omit<EmployeeHeldItem, "returned" | "pending_return">>;
        if (!deliveredItems.length) {
          if (active && requestId === exchangeLoadRequestRef.current) setEmployeeHeldItems([]);
          return;
        }
        const { data: returnData, error: returnError } = await supabase.from("return_items")
          .select("delivery_item_id,quantity,destination,return:returns(term_signed_at)")
          .in("delivery_item_id", deliveredItems.map((item) => item.id));
        if (returnError) throw returnError;
        const returnedByItem = new Map<string, number>();
        const pendingByItem = new Map<string, number>();
        for (const returned of (returnData ?? []) as unknown as Array<{ delivery_item_id: string | null; quantity: number; destination: string | null; return: { term_signed_at: string | null } | { term_signed_at: string | null }[] | null }>) {
          if (!returned.delivery_item_id) continue;
          const relatedReturn = Array.isArray(returned.return) ? returned.return[0] : returned.return;
          const target = returned.destination === "not_returned" && !relatedReturn?.term_signed_at ? pendingByItem : returnedByItem;
          target.set(returned.delivery_item_id, (target.get(returned.delivery_item_id) ?? 0) + Number(returned.quantity || 0));
        }
        const heldItems = deliveredItems.map((item) => ({
          ...item,
          quantity: Number(item.quantity) || 0,
          returned: returnedByItem.get(item.id) ?? 0,
          pending_return: pendingByItem.get(item.id) ?? 0,
        })).filter((item) => item.quantity > item.returned + item.pending_return);
        if (active && requestId === exchangeLoadRequestRef.current) setEmployeeHeldItems(heldItems);
      } catch (caught) {
        if (active && requestId === exchangeLoadRequestRef.current) {
          setEmployeeHeldItems([]);
          setExchangeLoadError(friendlyError(caught, "Não foi possível consultar os materiais vinculados ao colaborador."));
        }
      } finally {
        if (active && requestId === exchangeLoadRequestRef.current) setExchangeLoading(false);
      }
    }
    void loadHeldItems();
    return () => { active = false; };
  }, [exchangeEnabled, employeeId]);
  useEffect(() => { if (materialSuggestionsOpen !== null && items[materialSuggestionsOpen]?.material_id) setMaterialSuggestionsOpen(null); }, [items, materialSuggestionsOpen]);
  const normalizedEmployeeQuery = normalize(employeeQuery);
  const filteredEmployees = employees.filter((employee) => normalize(`${employee.full_name} ${employee.registration} ${employee.department ?? ""} ${employee.function_name ?? ""} ${employee.job_title ?? ""}`).includes(normalizedEmployeeQuery)).slice(0, 8);
  function filteredMaterials(query: string, includeAllActive = false) { const normalizedQuery = normalize(query); return (includeAllActive ? allMaterials : materials).filter((material) => normalize(`${material.name} ${material.internal_code}`).includes(normalizedQuery)).slice(0, 8); }
  function isRubberBoot(material: Material | undefined) { return Boolean(material && normalize(material.name).includes("bota de borracha")); }
  function variantsFor(materialId: string) { return variants.filter((variant) => variant.material_id === materialId && variant.active); }
  function eligibleLotsFor(materialId: string, variantId: string | null = null, includeAllVariants = false) {
    const material = materials.find((candidate) => candidate.id === materialId);
    const selectedEmployee = employees.find((employee) => employee.id === employeeId);
    if (!material || !selectedEmployee?.base_id) return [];
    return testLots.filter((lot) => {
      if (lot.base_id !== selectedEmployee.base_id || lot.material_id !== materialId || (variantId ? lot.variant_id !== variantId : !includeAllVariants && lot.variant_id !== null) || Number(lot.available_quantity) <= 0) return false;
      if (lot.expires_at && lot.expires_at < deliveredAt) return false;
      if (material.ca_required) {
        const caNumber = lot.ca_number?.trim() ?? "";
        const certificate = caCertificates[caNumber];
        const caExpiry = certificate?.valid_until || lot.ca_expires_at;
        const status = normalize(certificate?.status ?? "");
        if (!caNumber || ["PENDENTE", "N/A"].includes(caNumber.toUpperCase())) return false;
        if (caExpiry && caExpiry < deliveredAt) return false;
        if (["cancel", "suspens", "revog", "inativ", "inval", "vencid", "expir"].some((word) => status.includes(word))) return false;
      }
      if (material.test_required) {
        if (!lot.test_performed_at || !lot.test_expires_at || lot.test_performed_at > deliveredAt || lot.test_expires_at < deliveredAt) return false;
        if (material.report_required && !lot.test_report_number?.trim()) return false;
      }
      return true;
    });
  }
  function availableFor(item: DeliveryItem) {
    const includeAllVariants = !item.variant_id && variantsFor(item.material_id).length > 0;
    return eligibleLotsFor(item.material_id, item.variant_id || null, includeAllVariants).reduce((sum, lot) => sum + Number(lot.available_quantity), 0);
  }
  function availableForVariant(materialId: string, variantId: string) { return eligibleLotsFor(materialId, variantId).reduce((sum, lot) => sum + Number(lot.available_quantity), 0); }
  function selectEmployee(employee: Employee) {
    const employeeChanged = employee.id !== employeeId;
    setEmployeeId(employee.id);
    setEmployeeFunction(employee.function_name || employee.job_title || "");
    setEmployeeQuery(employee.full_name);
    setEmployeeSuggestionsOpen(false);
    if (employeeChanged) {
      setItems([newDeliveryItem()]);
      setMaterialSuggestionsOpen(null);
      setExchangeEnabled(false);
      setEmployeeHeldItems([]);
      setExchangeReturnReason("replacement");
    }
  }
  const selectedTemplate = templates.find((template) => employeeFunction && template.items.length > 0 && functionKey(template.name) === functionKey(employeeFunction));
  function loadFunctionMaterials() { if (!selectedTemplate) return; const missing: string[] = []; const loaded = selectedTemplate.items.map((templateItem) => { const material = materials.find((candidate) => candidate.id === templateItem.material_id) ?? materials.find((candidate) => normalize(candidate.name) === normalize(templateItem.material_name)); if (!material) { missing.push(templateItem.material_name); return null; } return { ...newDeliveryItem(), material_id: material.id, materialQuery: material.name, quantity: String(templateItem.quantity), expected_replacement_at: calculateReplacementDate(deliveredAt, material.replacement_interval_days) }; }).filter((item): item is DeliveryItem => item !== null); setItems(loaded.length ? loaded : [newDeliveryItem()]); setError(missing.length ? `Alguns materiais da função não foram encontrados no catálogo: ${missing.join(", ")}.` : ""); }
  function selectMaterial(index: number, material: Material) { setItems((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, material_id: material.id, materialQuery: material.name, variant_id: "", quantity: "1", expected_replacement_at: calculateReplacementDate(deliveredAt, material.replacement_interval_days), ca_number: "", ca_expires_at: "", test_performed_at: "", test_expires_at: "", test_report_number: "", return_enabled: false, return_delivery_item_id: "", return_quantity: "1", return_equipment_condition: "good", return_destination: "stock", return_incident_type: "normal", return_incident_description: "", return_deduction_requested: false } : item)); setMaterialSuggestionsOpen(null); }
  function updateDeliveryDate(value: string) { setDeliveredAt(value); setItems((current) => current.map((item) => { const material = allMaterials.find((candidate) => candidate.id === item.material_id); return { ...item, expected_replacement_at: calculateReplacementDate(value, material?.replacement_interval_days ?? null) }; })); }
  function updateItem(index: number, field: keyof DeliveryItem, value: string) { setItems((current) => current.map((item, itemIndex) => { if (itemIndex !== index) return item; const next = { ...item, [field]: value }; if (field === "variant_id" && value && !existingAssignmentMode) { const variantStock = availableForVariant(item.material_id, value); next.quantity = variantStock > 0 ? String(Math.min(Math.max(Number(item.quantity) || 1, 1), variantStock)) : item.quantity; } return next; })); }
  function updateExistingCaNumber(index: number, value: string) { setItems((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, ca_number: value, ca_expires_at: "" } : item)); }
  async function lookupExistingCa(index: number) {
    const caNumber = items[index]?.ca_number.trim();
    if (!caNumber) return;
    const { data, error: lookupError } = await createClient().from("ca_certificates").select("valid_until").eq("ca_number", caNumber).maybeSingle();
    if (lookupError || !data?.valid_until) return;
    setItems((current) => current.map((item, itemIndex) => itemIndex === index && item.ca_number.trim() === caNumber ? { ...item, ca_expires_at: data.valid_until } : item));
  }
  function availableHeldQuantity(heldItemId: string, currentIndex: number) {
    const heldItem = employeeHeldItems.find((candidate) => candidate.id === heldItemId);
    if (!heldItem) return 0;
    const allocatedElsewhere = items.reduce((sum, item, index) => index !== currentIndex && item.return_enabled && item.return_delivery_item_id === heldItemId ? sum + (Number(item.return_quantity) || 0) : sum, 0);
    return Math.max(0, heldItem.quantity - heldItem.returned - heldItem.pending_return - allocatedElsewhere);
  }
  function updateExchangeLine(index: number, field: keyof DeliveryItem, value: string | boolean) {
    setItems((current) => current.map((item, itemIndex) => {
      if (itemIndex !== index) return item;
      const next = { ...item, [field]: value };
      if (field === "return_enabled" && value === false) next.return_delivery_item_id = "";
      if (field === "return_incident_type") {
        const incident = String(value);
        next.return_destination = incident === "normal" ? "stock" : incident === "loss" || incident === "theft" ? "not_returned" : "maintenance";
        next.return_equipment_condition = incident === "normal" ? "good" : incident === "misuse" || incident === "damage" ? "damaged" : "unusable";
        next.return_deduction_requested = incident !== "normal";
      } else if (field === "return_equipment_condition" && item.return_incident_type === "normal") {
        next.return_destination = value === "damaged" || value === "unusable" ? "maintenance" : "stock";
      }
      return next;
    }));
  }
  function matchingHeldItems(item: DeliveryItem, index: number) {
    if (!item.material_id || (variantsFor(item.material_id).length > 0 && !item.variant_id)) return [];
    return employeeHeldItems.filter((heldItem) => heldItem.material_id === item.material_id
      && (availableHeldQuantity(heldItem.id, index) > 0 || item.return_delivery_item_id === heldItem.id));
  }
  const requestedByStockKey = items.reduce<Record<string, number>>((sum, item) => { const key = item.variant_id || item.material_id; const quantity = Number(item.quantity); if (key) sum[key] = (sum[key] ?? 0) + (Number.isFinite(quantity) ? quantity : 0); return sum; }, {});
  const formLoading = loading || variantsLoading;
  const hasInsufficientStock = !existingAssignmentMode && items.some((item) => { const available = availableFor(item); const requested = requestedByStockKey[item.variant_id || item.material_id] ?? Number(item.quantity); return !item.material_id || !Number.isInteger(Number(item.quantity)) || available <= 0 || requested <= 0 || requested > available; });
  const hasInvalidItems = !items.length || items.some((item) => !item.material_id || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) <= 0);
  const selectedEmployee = employees.find((employee) => employee.id === employeeId);
  const hasMissingRequiredVariant = items.some((item) => variantsFor(item.material_id).length > 0 && !item.variant_id);
  function hasInvalidComplianceForItem(item: DeliveryItem) {
    const material = allMaterials.find((candidate) => candidate.id === item.material_id);
    if (!material) return false;
    const caNumber = item.ca_number.trim().toUpperCase();
    const invalidCa = Boolean(material.ca_required && (!caNumber || ["PENDENTE", "N/A"].includes(caNumber) || !isValidDateValue(item.ca_expires_at)))
      || Boolean(item.ca_expires_at && !isValidDateValue(item.ca_expires_at));
    const invalidTest = Boolean(material.test_required && (
      !isValidDateValue(item.test_performed_at)
      || !isValidDateValue(item.test_expires_at)
      || item.test_performed_at > deliveredAt
      || item.test_expires_at < item.test_performed_at
      || (material.report_required && !item.test_report_number.trim())
    ));
    return invalidCa || invalidTest;
  }
  const hasInvalidCompliance = existingAssignmentMode && items.some(hasInvalidComplianceForItem);
  async function generatePendingLink(pendingId: string) {
    setPendingBusyId(pendingId); setPendingLinkBusyId(pendingId); setPendingError(""); setPendingFeedback("");
    try {
      const { data, error: invokeError } = await createClient().functions.invoke("create-term-signature-link", { body: { record_type: "pending_delivery", record_id: pendingId } });
      if (invokeError) throw invokeError;
      const result = data as { url?: string; expires_at?: string; snapshot?: DeliverySnapshot } | null;
      if (!result?.url || !result.expires_at || !result.snapshot) throw new Error("O serviço não retornou a ficha e o link de assinatura.");
      const link = { id: pendingId, url: result.url, expires_at: result.expires_at, snapshot: result.snapshot };
      setActivePendingLink(link);
      setPendingLinks((current) => ({ ...current, [pendingId]: { pending_delivery_id: pendingId, expires_at: result.expires_at!, used_at: null, revoked_at: null, created_at: new Date().toISOString() } }));
      setPendingDeliveries((current) => current.map((pending) => pending.id === pendingId ? { ...pending, snapshot: result.snapshot ?? pending.snapshot } : pending));
      return link;
    } catch (caught) {
      setPendingError(friendlyError(caught, "Não foi possível gerar o link de assinatura."));
      return null;
    } finally { setPendingBusyId(""); setPendingLinkBusyId(""); }
  }
  async function copyPendingLink(pendingId: string) {
    const cachedLink = activePendingLink?.id === pendingId && Date.parse(activePendingLink.expires_at) > Date.now() ? activePendingLink : null;
    const link = cachedLink ?? await generatePendingLink(pendingId);
    if (!link) return;
    try { await navigator.clipboard.writeText(link.url); setPendingFeedback(link.snapshot.exchange_return_items?.length ? "Link copiado. Uma única assinatura confirma a entrega dos novos materiais e a devolução registrada." : "Link copiado. Peça ao colaborador para conferir os itens e assinar no ato em que receber os materiais."); }
    catch { setPendingError("Não foi possível copiar automaticamente. Selecione e copie o link exibido abaixo."); }
  }
  async function printPendingSheet(pending: PendingDelivery) {
    const snapshot = pending.snapshot ?? (activePendingLink?.id === pending.id ? activePendingLink.snapshot : null);
    const link = snapshot ? null : await generatePendingLink(pending.id);
    const printable = snapshot ?? link?.snapshot;
    if (!printable) return;
    await printDeliverySheet(printable);
  }
  async function printDeliverySheet(snapshot: DeliverySnapshot) {
    setPrintSnapshot(snapshot);
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())));
    const logo = document.querySelector<HTMLImageElement>(".pending-delivery-print img");
    if (logo) await logo.decode().catch(() => undefined);
    window.addEventListener("afterprint", () => setPrintSnapshot(null), { once: true });
    window.print();
  }
  async function uploadPhysicalSignature(pending: PendingDelivery, event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file || pendingBusyId) return;
    if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type)) { setPendingError("Anexe um PDF, JPG, PNG ou WEBP da ficha assinada."); return; }
    if (file.size > 10 * 1024 * 1024) { setPendingError("O arquivo da ficha assinada deve ter no máximo 10 MB."); return; }
    setPendingBusyId(pending.id); setPendingError(""); setPendingFeedback("");
    const supabase = createClient(); let uploadedPath = "";
    try {
      const { data: auth, error: authError } = await supabase.auth.getUser();
      if (authError || !auth.user) throw authError ?? new Error("Sua sessão expirou. Entre novamente.");
      const { data: profile, error: profileError } = await getCurrentOrganizationProfile(supabase, auth.user.id, auth.user.user_metadata?.full_name);
      if (profileError || !profile?.organization_id) throw profileError ?? new Error("Não foi possível identificar sua organização.");
      const safeName = file.name.replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(-100) || "ficha-assinada";
      uploadedPath = `${profile.organization_id}/${pending.id}/physical-${crypto.randomUUID()}-${safeName}`;
      const { error: uploadError } = await supabase.storage.from("delivery-terms").upload(uploadedPath, file, { contentType: file.type, upsert: false });
      if (uploadError) throw uploadError;
      const { data: deliveryId, error: finalizeError } = await supabase.rpc("confirm_pending_delivery_physical", { p_pending_delivery_id: pending.id, p_signature_file_path: uploadedPath });
      if (finalizeError || !deliveryId) throw finalizeError ?? new Error("Não foi possível concluir a entrega com a ficha física assinada.");
      uploadedPath = "";
      setPendingFeedback("Ficha física assinada e anexada. Recebimento registrado e estoque atualizado.");
      setActivePendingLink(null); window.dispatchEvent(new Event("delivery-created")); void refreshPendingDeliveries();
    } catch (caught) {
      if (uploadedPath) await supabase.storage.from("delivery-terms").remove([uploadedPath]);
      setPendingError(friendlyError(caught, "Não foi possível registrar a assinatura física."));
    } finally { setPendingBusyId(""); }
  }
  async function cancelPending(pendingId: string) {
    setPendingBusyId(pendingId); setPendingError(""); setPendingFeedback("");
    const { error: cancelError } = await createClient().rpc("cancel_pending_delivery", { p_pending_delivery_id: pendingId });
    if (cancelError) setPendingError(friendlyError(cancelError, "Não foi possível cancelar a ficha pendente."));
    else { const pending = pendingDeliveries.find((record) => record.id === pendingId); const photosWereSelected = pendingPhotosRef.current.has(pendingId); pendingPhotosRef.current.delete(pendingId); setPendingFeedback(pending?.exchange_return_id ? `Entrega cancelada e saldo liberado. A devolução já recebida permanece registrada e pode ser assinada pela ficha de devoluções.${photosWereSelected ? " As fotos selecionadas não foram anexadas; adicione-as depois às fichas correspondentes." : ""}` : "Ficha cancelada. A reserva foi liberada e os materiais voltaram a ficar disponíveis."); setActivePendingLink((current) => current?.id === pendingId ? null : current); window.dispatchEvent(new Event("stock-reservation-updated")); void refreshPendingDeliveries(); }
    setPendingBusyId("");
  }
  async function renewExpiredDelivery(pending: PendingDelivery) {
    if (pendingBusyId) return;
    setPendingBusyId(pending.id); setPendingError(""); setPendingFeedback("");
    const { error: renewError } = await createClient().rpc("renew_expired_pending_delivery", { p_pending_delivery_id: pending.id });
    setPendingBusyId("");
    if (renewError) { setPendingError(friendlyError(renewError, "Não foi possível reservar os materiais e renovar o link.")); return; }
    window.dispatchEvent(new Event("stock-reservation-updated"));
    await refreshPendingDeliveries();
    const link = await generatePendingLink(pending.id);
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setPendingFeedback("Novo link copiado. Ele fica disponível por 48 horas; a devolução vinculada permanece registrada sem duplicação.");
    } catch {
      setPendingFeedback("Novo link gerado e exibido na página. Copie-o no campo abaixo; ele fica disponível por 48 horas.");
    }
  }
  function retryCancelledDelivery(pending: PendingDelivery) {
    const employee = employees.find((candidate) => candidate.id === pending.employee_id);
    if (!employee) { setPendingError("O colaborador não está ativo ou disponível para uma nova entrega."); return; }
    const missing: string[] = [];
    const today = localDateValue();
    const retryItems = pending.request_items.flatMap((request) => {
      const material = materials.find((candidate) => candidate.id === request.material_id);
      const variant = request.variant_id ? variants.find((candidate) => candidate.id === request.variant_id) : undefined;
      if (!material || (request.variant_id && !variant)) { missing.push(allMaterials.find((candidate) => candidate.id === request.material_id)?.name || "Material ou variação inativa"); return []; }
      return [{ ...newDeliveryItem(), material_id: material.id, materialQuery: material.name, variant_id: variant?.id || "", quantity: String(request.quantity), expected_replacement_at: calculateReplacementDate(today, material.replacement_interval_days) }];
    });
    if (!retryItems.length) { setPendingError(`Não há materiais ativos para refazer esta entrega: ${missing.join(", ")}.`); return; }
    selectEmployee(employee);
    setDeliveredAt(today);
    setReason(pending.reason);
    setNotes(pending.notes || "");
    setExistingAssignmentMode(false);
    setExchangeEnabled(false);
    setItems(retryItems);
    setPhotoFiles([]);
    setError(missing.length ? `Itens indisponíveis e ignorados: ${missing.join(", ")}.` : "");
    document.querySelector(".delivery-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || submitLockRef.current) return;
    setError("");
    setSuccess("");
    setPendingError("");
    setCanRetryLoad(false);
    if (formLoading) {
      setError("Aguarde o carregamento completo do catálogo e do estoque.");
      return;
    }
    if (!employeeId || !selectedEmployee?.base_id) {
      setError(!employeeId ? "Selecione o funcionário que receberá os equipamentos." : "Este funcionário ainda não tem base atribuída. Solicite ao RH a vinculação antes de gerar a entrega.");
      return;
    }
    if (!isValidDateValue(deliveredAt)) {
      setError("Informe uma data de entrega válida.");
      return;
    }
    if (hasInvalidItems) {
      setError("Informe um material e uma quantidade inteira maior que zero em cada linha.");
      return;
    }
    if (hasInvalidCompliance) {
      setError("Preencha os dados de CA e de ensaio/laudo exigidos no cadastro de cada material.");
      return;
    }
    if (hasInsufficientStock) {
      setError("Não é possível confirmar: informe quantidades inteiras e suficientes para o saldo disponível.");
      return;
    }
    if (hasMissingRequiredVariant) {
      setError("Selecione a numeração ou variação obrigatória do material.");
      return;
    }
    const selectedReturnLines = items.filter((item) => item.return_enabled);
    if (selectedReturnLines.some((item) => !item.return_delivery_item_id)) {
      setError("Selecione qual material vinculado está sendo devolvido em cada troca marcada.");
      return;
    }
    if (selectedReturnLines.some((item) => {
      const lineIndex = items.indexOf(item);
      const quantity = Number(item.return_quantity);
      return !Number.isInteger(quantity) || quantity <= 0 || quantity > availableHeldQuantity(item.return_delivery_item_id, lineIndex);
    })) {
      setError("Confira a quantidade dos materiais que estão sendo devolvidos.");
      return;
    }
    if (new Set(selectedReturnLines.map((item) => item.return_delivery_item_id)).size !== selectedReturnLines.length) {
      setError("O mesmo material vinculado não pode ser devolvido em mais de uma linha.");
      return;
    }
    if (!existingAssignmentMode && items.some((item) => item.material_id && availableFor(item) <= 0)) {
      setError("Não há lote com CA e ensaio válidos para um dos materiais na data da entrega.");
      return;
    }
    const itemKeys = items.map((item) => `${item.material_id}:${item.variant_id || "none"}`);
    if (new Set(itemKeys).size !== itemKeys.length) {
      setError("O mesmo material e variação aparecem mais de uma vez. Ajuste a quantidade em uma única linha.");
      return;
    }
    submitLockRef.current = true;
    setSaving(true);
    try {
      const supabase = createClient();
      const deliveryPayload = items.map((item) => ({
        material_id: item.material_id,
        variant_id: item.variant_id || null,
        quantity: Number(item.quantity),
        expected_replacement_at: item.expected_replacement_at || null,
        ...(existingAssignmentMode ? {
          ca_number: item.ca_number.trim() || null,
          ca_expires_at: item.ca_expires_at || null,
          test_performed_at: item.test_performed_at || null,
          test_expires_at: item.test_expires_at || null,
          test_report_number: item.test_report_number.trim() || null,
        } : {}),
      }));
      const returnPayload = selectedReturnLines.map((item) => ({
        delivery_item_id: item.return_delivery_item_id,
        quantity: Number(item.return_quantity),
        equipment_condition: item.return_equipment_condition,
        destination: item.return_destination,
        incident_type: item.return_incident_type,
        incident_description: item.return_incident_description || null,
        deduction_requested: item.return_deduction_requested,
      }));
      if (existingAssignmentMode) {
        const { data: deliveryId, error: registerError } = await supabase.rpc("register_existing_employee_materials", {
          p_employee_id: employeeId,
          // O RPC aceita os motivos de entrega existentes; record_source identifica esta regularização.
          p_reason: "other",
          p_delivered_at: deliveredAt,
          p_items: deliveryPayload,
          p_notes: notes || null,
        });
        if (registerError || !deliveryId) {
          setError(friendlyError(registerError, "Não foi possível registrar os materiais que já estavam com o colaborador."));
          return;
        }
        let photoError = "";
        if (photoFiles.length) {
          const result = await uploadTransactionPhotos(supabase, { files: photoFiles, recordId: String(deliveryId), type: "delivery" });
          photoError = result.error || "";
        }
        window.dispatchEvent(new Event("stock-reservation-updated"));
        window.dispatchEvent(new Event("delivery-created"));
        setSuccess("Saldo inicial registrado. O disponível em estoque não foi reduzido; os itens agora aparecem no total como entregues. O registro não marca assinatura automaticamente: você pode imprimir a ficha ou enviar o link pelo histórico de entregas.");
        if (photoError) setPendingError(`O lançamento foi salvo, mas as fotos não foram anexadas: ${photoError}`);
        setEmployeeId("");
        setEmployeeFunction("");
        setEmployeeQuery("");
        setItems([newDeliveryItem()]);
        setNotes("");
        setPhotoFiles([]);
        setReason("admission");
        setExistingAssignmentMode(false);
        setExchangeEnabled(false);
        setExchangeReturnReason("replacement");
        return;
      }
      const { data: pendingId, error: prepareError } = selectedReturnLines.length
        ? await supabase.rpc("prepare_delivery_exchange_for_signature", {
            p_employee_id: employeeId,
            p_delivery_reason: reason,
            p_delivered_at: deliveredAt,
            p_delivery_items: deliveryPayload,
            p_notes: notes || null,
            p_return_reason: exchangeReturnReason,
            p_return_items: returnPayload,
          })
        : await supabase.rpc("prepare_delivery_for_signature", {
            p_employee_id: employeeId,
            p_reason: reason,
            p_delivered_at: deliveredAt,
            p_items: deliveryPayload,
            p_notes: notes || null,
          });
      if (prepareError || !pendingId) {
        setError(prepareError?.message.includes("Estoque insuficiente") ? "Estoque insuficiente para um dos materiais selecionados." : friendlyError(prepareError, "Não foi possível preparar a ficha para assinatura."));
        return;
      }
      window.dispatchEvent(new Event("stock-reservation-updated"));
      const pendingKey = String(pendingId);
      const { error: historyFlagError } = await supabase.rpc("enable_pending_delivery_history_entry", { p_pending_delivery_id: pendingKey });
      if (historyFlagError) {
        const { error: cancelError } = await supabase.rpc("cancel_pending_delivery", { p_pending_delivery_id: pendingKey });
        setError(`${friendlyError(historyFlagError, "Não foi possível registrar a entrega no histórico.")}${cancelError ? " A ficha ficou pendente e precisa ser cancelada manualmente." : selectedReturnLines.length ? " A entrega foi cancelada e a reserva liberada; a devolução já recebida permanece registrada e pendente de assinatura." : " A ficha foi cancelada e a reserva de estoque foi liberada."}`);
        if (cancelError) void refreshPendingDeliveries();
        else window.dispatchEvent(new Event("stock-reservation-updated"));
        return;
      }
      if (photoFiles.length) pendingPhotosRef.current.set(pendingKey, photoFiles);
      const link = await generatePendingLink(pendingKey);
      setSuccess(link ? selectedReturnLines.length ? "Entrega e devolução registradas na mesma operação. Envie o link: uma assinatura confirma os dois registros; o saldo dos novos itens fica reservado até a confirmação." : "Recibo gerado. Imprima-o ou envie o link. Os materiais ficam reservados enquanto aguardam assinatura; se o link vencer sem assinatura, a ficha será cancelada e o saldo liberado na próxima verificação automática, feita a cada minuto." : "Recibo salvo como pendente e materiais reservados. Gere um link para iniciar o prazo de assinatura ou cancele a ficha para liberar o saldo.");
      setEmployeeId("");
      setEmployeeFunction("");
      setEmployeeQuery("");
      setItems([newDeliveryItem()]);
      setNotes("");
      setPhotoFiles([]);
      setReason("admission");
      setExistingAssignmentMode(false);
      setExchangeEnabled(false);
      setExchangeReturnReason("replacement");
      void refreshPendingDeliveries();
    } catch (unexpectedError) {
      setError(friendlyError(unexpectedError, "Não foi possível preparar a ficha para assinatura."));
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  }
  return <main className={`module-shell${printSnapshot ? " print-pending-delivery" : ""}`}>
    <header className="module-header"><div><p className="eyebrow">MOVIMENTAÇÃO DE EQUIPAMENTOS</p><h1>Nova entrega</h1><p className="module-subtitle">Registre vários EPIs/EPCs em uma única entrega para o funcionário.</p></div><Link className="secondary-button" href="/employees"><ArrowLeft size={16} /> Funcionários</Link></header>
    {success && <div className="feedback success-feedback" role="status"><Check size={17} /> {success}</div>}
    {error && <FeedbackMessage onRetry={canRetryLoad ? retryLoadOptions : undefined}>{error}</FeedbackMessage>}
    {pendingFeedback && <div className="feedback success-feedback pending-signature-feedback" role="status">{pendingFeedback}</div>}
    {pendingError && <FeedbackMessage>{pendingError}</FeedbackMessage>}
     {activePendingLink && <section ref={activeSignatureRef} className="panel pending-signature-active" tabIndex={-1} aria-label="Link de assinatura gerado"><div><p className="eyebrow">FICHA PRONTA PARA ASSINATURA</p><h2>Envie o link ao colaborador</h2><p>Os materiais estão reservados até a assinatura. Se o link vencer, a ficha será cancelada e o saldo liberado; depois você poderá reservar novamente e emitir outro link.</p></div><label>Link de assinatura<input value={activePendingLink.url} readOnly onFocus={(event) => event.currentTarget.select()} aria-label="Link de assinatura do colaborador" /></label><small>Uso único · {signatureTimeRemaining(activePendingLink.expires_at, clockNow)} · vence em {new Date(activePendingLink.expires_at).toLocaleString("pt-BR")}</small><div className="pending-signature-actions"><button type="button" className="primary-button" onClick={() => void copyPendingLink(activePendingLink.id)}><ClipboardCheck size={15} /> Copiar link para o colaborador</button><button type="button" className="secondary-button" onClick={() => void printDeliverySheet(activePendingLink.snapshot)}>Imprimir ficha para assinatura</button></div></section>}
    {pendingDeliveries.length > 0 && <section className="panel pending-deliveries-panel"><div className="panel-header"><div><p className="eyebrow">AGUARDANDO CONFIRMAÇÃO</p><h2>Entregas pendentes de recebimento</h2><p>Os itens ficam reservados até a assinatura. O prazo do link aparece em cada ficha; ao vencer, o saldo é liberado na próxima verificação automática, feita a cada minuto.</p></div><span className="pending-count">{pendingDeliveries.length}</span></div><div className="pending-delivery-list">{pendingDeliveries.map((pending) => {
      const employee = pending.employee?.full_name || employees.find((candidate) => candidate.id === pending.employee_id)?.full_name || "Colaborador";
      const canManage = pending.requested_by === currentUserId;
      const link = pendingLinks[pending.id];
      const itemSummary = pending.request_items.map((request) => {
        const material = allMaterials.find((candidate) => candidate.id === request.material_id);
        const variant = variants.find((candidate) => candidate.id === request.variant_id);
        return `${request.quantity}× ${material?.name || "Material"}${variant ? ` · ${variant.size || variant.name}` : ""}`;
      }).join("; ") + (pending.exchange_return_id ? " · inclui devolução vinculada" : "");
      const linkStatus = !link ? "Link ainda não gerado; o prazo começa quando ele for criado." : link.used_at ? "Link já utilizado." : link.revoked_at ? "Link substituído por outro." : `Link de uso único · ${signatureTimeRemaining(link.expires_at, clockNow)} (até ${new Date(link.expires_at).toLocaleString("pt-BR")})`;
      return <article className="pending-delivery-card" key={pending.id}><div className="pending-delivery-copy"><strong>{employee}</strong><small>{new Date(`${pending.delivered_at}T12:00:00`).toLocaleDateString("pt-BR")} · {reasons.find(([value]) => value === pending.reason)?.[1] || pending.reason}</small><p>{itemSummary}</p><span className="delivery-term-status pending">Aguardando assinatura · {pending.stock_reserved ? "saldo reservado" : "ficha sem reserva"}</span><small>{linkStatus}</small></div><div className="pending-delivery-actions"><button type="button" className="action-button" onClick={() => void copyPendingLink(pending.id)} disabled={Boolean(pendingBusyId)} aria-busy={pendingLinkBusyId === pending.id}>{pendingLinkBusyId === pending.id ? <><LoaderCircle className="spin" size={14} aria-hidden="true" /> Gerando link...</> : link && Date.parse(link.expires_at) > clockNow && !link.used_at && !link.revoked_at ? "Gerar outro link" : "Gerar link"}</button><button type="button" className="action-button" onClick={() => void printPendingSheet(pending)} disabled={Boolean(pendingBusyId)}>Imprimir ficha para assinatura</button>{canManage && <label className="action-button upload-term-button">{pendingBusyId === pending.id ? "Enviando..." : "Anexar ficha assinada"}<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => void uploadPhysicalSignature(pending, event)} disabled={Boolean(pendingBusyId)} /></label>}{canManage && <button type="button" className="action-button" onClick={() => void cancelPending(pending.id)} disabled={Boolean(pendingBusyId)}>Cancelar ficha</button>}</div></article>;
    })}</div></section>}
    {printSnapshot && <DeliveryTermPrintSheet snapshot={printSnapshot} />}
    <section className="panel entry-card delivery-card">
      <div className="entry-intro"><div className="entry-icon"><ClipboardCheck size={22} /></div><div><h2>Ficha de entrega</h2><p>{existingAssignmentMode ? "Regularize materiais que já estavam com o colaborador antes do uso deste fluxo." : "Prepare o recibo com os dados do lote (CA e ensaio). O colaborador assina no ato em que recebe os materiais."}</p></div></div>
      <form className="material-form" onSubmit={submit}>
        <div className="form-grid three">
          <label className="employee-picker">Funcionário<div className="employee-picker-control"><input value={employeeQuery} onChange={(event) => { setEmployeeQuery(event.target.value); setEmployeeId(""); setEmployeeFunction(""); setEmployeeSuggestionsOpen(true); }} onFocus={() => { if (!employeeId) setEmployeeSuggestionsOpen(true); }} placeholder="Digite nome, matrícula ou setor" required disabled={loading} autoComplete="off" />{employeeSuggestionsOpen && employeeQuery && <div className="employee-suggestions">{filteredEmployees.map((employee) => <button type="button" key={employee.id} onMouseDown={() => selectEmployee(employee)}><strong>{employee.full_name}</strong><small>{employee.registration}{employee.department ? ` · ${employee.department}` : ""}{employee.unit ? ` · ${employee.unit}` : " · Sem base atribuída"}</small></button>)}{!filteredEmployees.length && <span>Nenhum funcionário encontrado.</span>}</div>}</div>{employeeId && <><small className="employee-function-info">Matrícula: {selectedEmployee?.registration || "Não informada"}</small><small className="employee-function-info">Função: {employeeFunction || "Não informada"}</small><small className="employee-function-info">Base: {selectedEmployee?.unit || "Sem base atribuída"}</small></>}</label>
          <label>Data da entrega<input type="date" value={deliveredAt} onChange={(event) => updateDeliveryDate(event.target.value)} required /></label>
          {existingAssignmentMode
            ? <label>Motivo do lançamento<input value="Regularização de material já em posse do colaborador" readOnly aria-readonly="true" /></label>
            : <label>Motivo<select value={reason} onChange={(event) => setReason(event.target.value)}>{reasons.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
        </div>
        <section className="delivery-exchange-panel existing-assignment-panel" aria-label="Tipo de lançamento de entrega">
          <label className="delivery-exchange-toggle"><input type="checkbox" checked={existingAssignmentMode} disabled={!employeeId || saving} onChange={(event) => { const enabled = event.target.checked; setExistingAssignmentMode(enabled); if (enabled) { setExchangeEnabled(false); setItems((current) => current.map((item) => ({ ...item, return_enabled: false, return_delivery_item_id: "" }))); } }} /><span><strong>Registrar material que já está com o colaborador</strong><small>Use para regularizar itens entregues antes do controle pelo sistema. O sistema aumenta o saldo total e a quantidade entregue, sem reduzir o disponível em estoque.</small></span></label>
          <p>{existingAssignmentMode ? "O lançamento entra imediatamente no histórico, sem declarar que houve assinatura. Depois, você pode imprimir a ficha ou enviar o link pelo histórico de entregas." : "No fluxo normal, os materiais são reservados no estoque e a entrega só é concluída após a assinatura do colaborador."}</p>
        </section>
        <small className="employee-function-info">{existingAssignmentMode ? "Este lançamento não representa compra/entrada física e não preenche CA ou ensaios que não tenham sido informados." : "Toda entrega será incluída automaticamente no histórico do colaborador após a assinatura."}</small>
        {!existingAssignmentMode && <section className="delivery-exchange-panel" aria-label="Devolução ou troca de material">
          <label className="delivery-exchange-toggle"><input type="checkbox" checked={exchangeEnabled} disabled={!employeeId || saving} onChange={(event) => { const enabled = event.target.checked; setExchangeEnabled(enabled); if (!enabled) setItems((current) => current.map((item) => ({ ...item, return_enabled: false, return_delivery_item_id: "" }))); }} /><span><strong>Registrar devolução/troca nesta entrega</strong><small>Se o colaborador entregar um item que já está vinculado a ele, registre os dois movimentos em uma única ficha de assinatura.</small></span></label>
          {exchangeEnabled && employeeId && <div className="delivery-exchange-options">
            <p>Os itens devolvidos serão registrados separadamente no histórico. Material perdido/furtado não volta ao estoque; itens recebidos fisicamente seguem o destino indicado. Se a entrega for cancelada ou o link vencer, a devolução já recebida permanece registrada.</p>
            <label>Motivo da devolução<select value={exchangeReturnReason} onChange={(event) => setExchangeReturnReason(event.target.value)}>{returnReasons.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            {exchangeLoading && <small>Consultando os materiais vinculados ao colaborador…</small>}
            {exchangeLoadError && <small className="delivery-exchange-error">{exchangeLoadError}</small>}
          </div>}
        </section>}
        <div className="delivery-items-header"><div><h3>{existingAssignmentMode ? "Materiais já em posse" : "Equipamentos entregues"}</h3><p>{existingAssignmentMode ? "Selecione os itens que já estão com o colaborador; o saldo disponível não será consumido." : "O sistema aplica FEFO e seleciona somente lotes com documentação válida."}</p></div>{!existingAssignmentMode && selectedTemplate && <button type="button" className="template-load-button" onClick={loadFunctionMaterials}>Carregar materiais da função</button>}<button type="button" className="secondary-button" onClick={() => setItems((current) => [...current, newDeliveryItem()])}><Plus size={15} /> Adicionar item</button></div>
        <div className="delivery-items">{items.map((item, index) => {
          const selectableMaterials = existingAssignmentMode ? allMaterials : materials;
          const selectedMaterial = selectableMaterials.find((material) => material.id === item.material_id);
          const hasVariants = variantsFor(item.material_id).length > 0;
          const waitingForVariant = hasVariants && !item.variant_id;
          const eligibleLots = (existingAssignmentMode ? [] : eligibleLotsFor(item.material_id, item.variant_id || null, waitingForVariant)).slice().sort((a, b) => (a.expires_at || "9999-12-31").localeCompare(b.expires_at || "9999-12-31") || a.entry_date.localeCompare(b.entry_date));
          const available = existingAssignmentMode ? 0 : eligibleLots.reduce((sum, lot) => sum + Number(lot.available_quantity), 0);
          const requested = Number(item.quantity) || 0;
          const isTestable = Boolean(selectedMaterial?.test_required);
          const firstLot = waitingForVariant ? undefined : eligibleLots[0];
          const firstCertificate = firstLot?.ca_number ? caCertificates[firstLot.ca_number] : undefined;
          const caExpiry = firstCertificate?.valid_until || firstLot?.ca_expires_at;
          const heldMatches = exchangeEnabled ? matchingHeldItems(item, index) : [];
          const selectedHeldItem = employeeHeldItems.find((heldItem) => heldItem.id === item.return_delivery_item_id);
          const availableHeld = selectedHeldItem ? availableHeldQuantity(selectedHeldItem.id, index) : 0;
          return <div key={`${index}-${item.material_id}`} style={{ display: "grid", gap: 9 }}>
            <div className="delivery-item-row">
            <span className="item-index">{index + 1}</span>
            <label className="material-picker">Material
              <div className="material-picker-control">
                <input value={item.materialQuery} onChange={(event) => { setItems((current) => current.map((currentItem, itemIndex) => itemIndex === index ? { ...currentItem, material_id: "", materialQuery: event.target.value, quantity: "1" } : currentItem)); setMaterialSuggestionsOpen(index); }} onFocus={() => { if (!item.material_id) setMaterialSuggestionsOpen(index); }} placeholder="Digite nome ou código" required disabled={loading} autoComplete="off" />
                {materialSuggestionsOpen === index && !item.material_id && item.materialQuery && <div className="employee-suggestions">
                {filteredMaterials(item.materialQuery, existingAssignmentMode).map((material) => {
                    const hasMaterialVariants = variantsFor(material.id).length > 0;
                    const materialAvailable = existingAssignmentMode ? 0 : eligibleLotsFor(material.id, null, hasMaterialVariants).reduce((sum, lot) => sum + Number(lot.available_quantity), 0);
                    const availabilityLabel = existingAssignmentMode
                      ? "já está com o colaborador; não haverá baixa do disponível"
                      : selectedEmployee?.base_id
                      ? `${materialAvailable} disponíveis nesta base com documentação elegível${hasMaterialVariants ? " (somando tamanhos)" : ""}`
                      : "Selecione um funcionário para consultar o saldo da base";
                    return <button type="button" key={material.id} onMouseDown={() => selectMaterial(index, material)}><strong>{material.name}</strong><small>{material.internal_code || "Código não informado"} · {availabilityLabel}</small></button>;
                  })}
                  {!filteredMaterials(item.materialQuery, existingAssignmentMode).length && <span>Nenhum material encontrado.</span>}
                </div>}
              </div>
              {item.material_id && (existingAssignmentMode ? <span className="stock-availability">Já em posse do colaborador; não será descontado do disponível.</span> : <span className={`stock-availability ${available <= requested ? "stock-availability-danger" : "stock-availability-warning"}`}>{available} disponíveis {waitingForVariant ? "somando os tamanhos; selecione uma numeração" : "em lotes elegíveis nesta base"}</span>)}
              {!existingAssignmentMode && item.material_id && available <= 0 && <span className="stock-availability stock-availability-danger">Sem lote elegível nesta base. Confira o saldo, o CA e os dados/validade do ensaio no Estoque.</span>}
              {!existingAssignmentMode && item.material_id && available > 0 && requested > available && <span className="stock-availability stock-availability-danger">Quantidade solicitada maior que o saldo elegível.</span>}
              {!existingAssignmentMode && isTestable && <span className="material-test-badge">Material ensaiável — dados do lote</span>}
              {firstLot?.ca_number && <span className="material-compliance-info">CA {firstLot.ca_number}{caExpiry ? ` · validade oficial até ${new Date(`${caExpiry}T00:00:00`).toLocaleDateString("pt-BR")}` : " · validade não confirmada"}</span>}
              {isTestable && firstLot?.test_performed_at && <span className="material-compliance-info">{firstLot.test_number ? `Ensaio ${firstLot.test_number} · ` : "Ensaio em "}{new Date(`${firstLot.test_performed_at}T00:00:00`).toLocaleDateString("pt-BR")} · validade até {firstLot.test_expires_at ? new Date(`${firstLot.test_expires_at}T00:00:00`).toLocaleDateString("pt-BR") : "não informada"}{firstLot.test_report_number ? ` · Laudo ${firstLot.test_report_number}` : ""}</span>}
            </label>
            {variantsFor(item.material_id).length > 0 && <label>{isRubberBoot(selectedMaterial) ? "Número da bota" : "Tamanho"}<select value={item.variant_id} onChange={(event) => updateItem(index, "variant_id", event.target.value)} required><option value="">Selecione o tamanho</option>{variantsFor(item.material_id).map((variant) => { const label = variant.size || variant.name; const variantStock = availableForVariant(item.material_id, variant.id); return <option key={variant.id} value={variant.id} disabled={!existingAssignmentMode && variantStock <= 0}>{existingAssignmentMode ? label : `${label} · ${variantStock} disponíveis`}</option>; })}</select></label>}
            <label>Quantidade<input type="number" min="1" max={existingAssignmentMode ? 10000 : item.material_id ? available : undefined} value={item.quantity} onChange={(event) => updateItem(index, "quantity", !existingAssignmentMode && item.material_id && available > 0 ? String(Math.min(Number(event.target.value) || 1, available)) : event.target.value)} required disabled={!existingAssignmentMode && Boolean(item.material_id && (available <= 0 || waitingForVariant))} /></label>
            {!isTestable && <label>Troca prevista (automática)<input type="date" value={item.expected_replacement_at} onChange={(event) => updateItem(index, "expected_replacement_at", event.target.value)} readOnly placeholder="Configure no material" /></label>}
            {items.length > 1 && <button type="button" className="remove-item" aria-label={`Remover item ${index + 1}`} onClick={() => setItems((current) => current.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={17} /></button>}
            {exchangeEnabled && item.material_id && <section className="delivery-exchange-line">
              <strong>Devolução do material vinculado</strong>
              {exchangeLoading && <small>Consultando itens do colaborador…</small>}
              {!exchangeLoading && !exchangeLoadError && !heldMatches.length && <small>Nenhum item equivalente disponível para devolução. Esta entrega seguirá sem devolução vinculada.</small>}
              {heldMatches.length > 0 && <>
                <label className="delivery-exchange-choice"><input type="checkbox" checked={item.return_enabled} onChange={(event) => updateExchangeLine(index, "return_enabled", event.target.checked)} /><span>Registrar também a devolução deste material</span></label>
                {item.return_enabled && <div className="delivery-exchange-fields">
                  <label>Material atualmente com o colaborador<select value={item.return_delivery_item_id} onChange={(event) => {
                    const nextId = event.target.value;
                    const nextAvailable = availableHeldQuantity(nextId, index);
                    updateExchangeLine(index, "return_delivery_item_id", nextId);
                    updateExchangeLine(index, "return_quantity", String(Math.max(1, Math.min(Number(item.return_quantity) || 1, nextAvailable || 1))));
                  }} required><option value="">Selecione o material que será devolvido</option>{heldMatches.map((heldItem) => <option key={heldItem.id} value={heldItem.id}>{heldItem.material?.name || "Material"}{heldItem.variant ? ` · ${heldItem.variant.size || heldItem.variant.name}` : ""} · {availableHeldQuantity(heldItem.id, index)} {heldItem.material?.unit || "un."} disponíveis</option>)}</select></label>
                  {selectedHeldItem && <>
                    <label>Quantidade devolvida<input type="number" min="1" max={availableHeld} value={item.return_quantity} onChange={(event) => updateExchangeLine(index, "return_quantity", event.target.value)} required /></label>
                    <label>Condição<select value={item.return_equipment_condition} onChange={(event) => updateExchangeLine(index, "return_equipment_condition", event.target.value)}><option value="good">Bom</option><option value="used">Usado</option><option value="damaged">Danificado</option><option value="unusable">Inutilizado</option></select></label>
                    <label>Destino<select value={item.return_destination} disabled={item.return_destination === "not_returned"} onChange={(event) => updateExchangeLine(index, "return_destination", event.target.value)}>{item.return_destination === "not_returned" ? <option value="not_returned">Não devolvido</option> : <>{item.return_incident_type === "normal" && item.return_equipment_condition !== "damaged" && item.return_equipment_condition !== "unusable" && <option value="stock">Retorno ao estoque</option>}<option value="maintenance">Manutenção</option><option value="disposal">Descarte</option></>}</select></label>
                    <label>Ocorrência<select value={item.return_incident_type} onChange={(event) => updateExchangeLine(index, "return_incident_type", event.target.value)}>{Object.entries(returnIncidentLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                    {item.return_incident_type !== "normal" && <label className="delivery-exchange-description">Descrição da ocorrência<textarea value={item.return_incident_description} onChange={(event) => updateExchangeLine(index, "return_incident_description", event.target.value)} rows={2} /></label>}
                  </>}
                </div>}
              </>}
            </section>}
            </div>
            {existingAssignmentMode && item.material_id && (selectedMaterial?.ca_required || selectedMaterial?.test_required) && <section className="entry-ca-fields existing-assignment-compliance" aria-label={`Dados de CA e ensaio de ${selectedMaterial.name}`}>
              <div className="entry-ca-fields-intro"><strong>Dados de CA e ensaio</strong><span>Os campos aparecem conforme os requisitos cadastrados para este material. O identificador interno do ensaio é gerado pelo sistema.</span></div>
              <div className="entry-ca-lot-card">
                <strong>{selectedMaterial.name}</strong>
                {selectedMaterial.ca_required && <div className="form-grid two">
                  <label>Número do CA <em>obrigatório</em><input value={item.ca_number} onChange={(event) => updateExistingCaNumber(index, event.target.value)} onBlur={() => void lookupExistingCa(index)} placeholder="Digite o número do CA" required /></label>
                  <label>Validade oficial do CA <em>obrigatória</em><input type="date" value={item.ca_expires_at} onChange={(event) => updateItem(index, "ca_expires_at", event.target.value)} required /></label>
                </div>}
                {selectedMaterial.test_required && <div className="form-grid three">
                  <label>Data do ensaio <em>obrigatória</em><input type="date" value={item.test_performed_at} onChange={(event) => updateItem(index, "test_performed_at", event.target.value)} required /></label>
                  <label>Validade do ensaio <em>obrigatória</em><input type="date" value={item.test_expires_at} onChange={(event) => updateItem(index, "test_expires_at", event.target.value)} required /></label>
                  <label>Número do laudo/ensaio {selectedMaterial.report_required ? <em>obrigatório</em> : <em>opcional</em>}<input value={item.test_report_number} onChange={(event) => updateItem(index, "test_report_number", event.target.value)} placeholder="Referência do documento" required={selectedMaterial.report_required} /></label>
                </div>}
              </div>
              {hasInvalidComplianceForItem(item) && <small className="stock-availability stock-availability-danger">Preencha os campos obrigatórios e confira as datas antes de registrar.</small>}
            </section>}
          </div>;
        })}</div>
        <div className="transaction-photo-field"><div><strong>{exchangeEnabled ? "Fotos da troca" : existingAssignmentMode ? "Fotos do material já em posse" : "Fotos da entrega"}</strong><span>{exchangeEnabled ? "Opcional: as imagens serão anexadas aos registros da entrega e da devolução após a assinatura." : "Opcional: registre os materiais entregues."}</span></div><label className="action-button upload-term-button">Adicionar fotos<input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={selectPhotos} /></label>{photoFiles.length > 0 && <div className="transaction-photo-list">{photoFiles.map((file, index) => <span key={`${file.name}-${index}`}>{file.name}<button type="button" onClick={() => setPhotoFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))}>×</button></span>)}</div>}</div>
        <label>{existingAssignmentMode ? "Observações do lançamento" : "Observações"}<textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder={existingAssignmentMode ? "Ex.: material entregue antes da implantação do sistema" : "Termo, condições ou observações da entrega"} rows={3} /></label>
        <div className="modal-actions"><Link className="secondary-button" href="/stock">Consultar estoque</Link><button className="primary-button" disabled={saving || loading || !employees.length || (existingAssignmentMode ? !allMaterials.length : !materials.length) || !selectedEmployee?.base_id || (!existingAssignmentMode && hasInsufficientStock) || hasInvalidItems || hasMissingRequiredVariant}>{saving ? existingAssignmentMode ? "Registrando material..." : "Gerando ficha..." : existingAssignmentMode ? "Registrar saldo inicial" : items.some((item) => item.return_enabled) ? "Gerar ficha de entrega e devolução" : "Gerar ficha para assinatura"}<Check size={16} /></button></div>
      </form>
    </section>
    {cancelledDeliveries.length > 0 && <section className="panel pending-deliveries-panel"><div className="panel-header"><div><p className="eyebrow">HISTÓRICO</p><h2>Fichas canceladas ou expiradas recentes</h2><p>Mostrando até 100 fichas. As devoluções já registradas permanecem no histórico e não são repetidas ao refazer a entrega.</p></div><span className="pending-count">{cancelledDeliveries.length}</span></div><div className="pending-delivery-list">{cancelledDeliveries.map((pending) => {
      const employee = pending.employee?.full_name || employees.find((candidate) => candidate.id === pending.employee_id)?.full_name || "Colaborador";
      const link = pendingLinks[pending.id];
      const expiredLink = Boolean(link && !link.used_at && !link.revoked_at && Date.parse(link.expires_at) <= clockNow);
      const expired = pending.cancellation_reason === "expired" || (pending.cancellation_reason === null && expiredLink);
      const itemSummary = pending.request_items.map((request) => {
        const material = allMaterials.find((candidate) => candidate.id === request.material_id);
        const variant = variants.find((candidate) => candidate.id === request.variant_id);
        return `${request.quantity}× ${material?.name || "Material"}${variant ? ` · ${variant.size || variant.name}` : ""}`;
      }).join("; ") + (pending.exchange_return_id ? " · devolução já registrada" : "");
      const reasonLabel = expired ? "Link expirado · reserva liberada" : pending.cancellation_reason === "manual" ? "Cancelada manualmente" : "Cancelada · motivo anterior não registrado";
      return <article className="pending-delivery-card" key={pending.id}><div className="pending-delivery-copy"><strong>{employee}</strong><small>{new Date(`${pending.delivered_at}T12:00:00`).toLocaleDateString("pt-BR")} · {reasons.find(([value]) => value === pending.reason)?.[1] || pending.reason} · {reasonLabel}</small><p>{itemSummary}</p>{link && <small>{link.used_at ? "Link utilizado" : link.revoked_at ? "Link substituído" : expiredLink ? `Link expirou em ${new Date(link.expires_at).toLocaleString("pt-BR")}` : `Link válido até ${new Date(link.expires_at).toLocaleString("pt-BR")}`}</small>}</div><div className="pending-delivery-actions">{expired ? <button type="button" className="action-button" onClick={() => void renewExpiredDelivery(pending)} disabled={Boolean(pendingBusyId)}>{pendingBusyId === pending.id ? "Reservando materiais..." : "Gerar novo link (48 horas)"}</button> : <button type="button" className="action-button" onClick={() => retryCancelledDelivery(pending)}>Refazer entrega</button>}</div></article>;
    })}</div></section>}
    <RecentDeliveries onPrintTerm={printDeliverySheet} />
  </main>;
}
