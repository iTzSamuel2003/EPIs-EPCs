"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowUpRight, Boxes, CalendarClock, Cake, Check, ClipboardList, LoaderCircle, PackageCheck, Users, Wallet } from "lucide-react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useCurrentUser } from "@/components/app-shell";
import { friendlyError } from "@/lib/ui-feedback";
import { FeedbackMessage } from "@/components/feedback-message";

type Material = { id: string; name: string; internal_code: string; type: string; minimum_stock: number; unit: string };
type Lot = { id: string; material_id: string; available_quantity: number; received_quantity: number; unit_cost: number; expires_at: string | null; material: Material | null };
type Delivery = { id: string; delivered_at: string; reason: string; employee: { full_name: string; registration: string | null } | null; delivery_items: Array<{ quantity: number; material: { name: string; unit: string } | null }> };
type EmployeeMilestone = { employee_id: string; employee_name: string; milestone_type: "birthday" | "service_anniversary"; milestone_date: string; years_of_service: number | null; days_until: number };
type StockRow = { material: Material; quantity: number; value: number; receivedQuantity: number; receivedValue: number };

const reasons: Record<string, string> = { admission: "Admissão", periodic_change: "Troca periódica", damaged: "Dano", lost: "Extravio", role_change: "Alteração de função", replacement: "Substituição", other: "Outro" };
function money(value: number) { return `R$ ${value.toFixed(2).replace(".", ",")}`; }
function date(value: string) { const parsed = value.length === 10 ? new Date(`${value}T00:00:00`) : new Date(value); return parsed.toLocaleDateString("pt-BR"); }

export default function Home() {
  const { name: currentUserName, isTestAccess, role } = useCurrentUser();
  const [materials, setMaterials] = useState<Material[]>([]);
  const [lots, setLots] = useState<Lot[]>([]);
  const [employees, setEmployees] = useState(0);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [employeeMilestones, setEmployeeMilestones] = useState<EmployeeMilestone[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [alertDays, setAlertDays] = useState(30);
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError("");
      setMaterials([]);
      setLots([]);
      setEmployees(0);
      setDeliveries([]);
      try {
        const supabase = createClient();
        const [{ data: materialData, error: materialError }, { data: lotData, error: lotError }, { count: employeeCount, error: employeeError }, { data: deliveryData, error: deliveryError }, { data: organizationData, error: organizationError }] = await Promise.all([
          supabase.from("materials").select("id,name,internal_code,type,minimum_stock,unit").eq("status", "active"),
          supabase.from("material_lots").select("id,material_id,available_quantity,received_quantity,unit_cost,expires_at,material:materials(id,name,internal_code,type,minimum_stock,unit)"),
          supabase.from("employees").select("id", { count: "exact", head: true }).eq("status", "active"),
          supabase.from("deliveries").select("id,delivered_at,reason,employee:employees(full_name,registration),delivery_items(quantity,material:materials(name,unit))").order("delivered_at", { ascending: false }).order("created_at", { ascending: false }).limit(5),
          supabase.from("organizations").select("validity_alert_days").single(),
        ]);
        if (!active) return;
        const firstError = materialError || lotError || employeeError || deliveryError || organizationError;
        if (firstError) {
          setError(friendlyError(firstError, "Não foi possível carregar o painel."));
        } else {
          setMaterials((materialData ?? []) as Material[]);
          setLots((lotData ?? []) as unknown as Lot[]);
          setEmployees(employeeCount ?? 0);
          setDeliveries((deliveryData ?? []) as unknown as Delivery[]);
          setAlertDays(Math.max(0, Number(organizationData?.validity_alert_days ?? 30)));
        }
      } catch (unexpectedError) {
        if (active) setError(friendlyError(unexpectedError, "Não foi possível carregar o painel."));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [reloadKey]);
  useEffect(() => {
    const refresh = () => setReloadKey((current) => current + 1);
    const events = ["delivery-created", "return-created", "stock-entry-created", "stock-entry-updated", "stock-entry-deleted"];
    events.forEach((eventName) => window.addEventListener(eventName, refresh));
    return () => events.forEach((eventName) => window.removeEventListener(eventName, refresh));
  }, []);
  useEffect(() => {
    let active = true;
    if (role !== "rh" && role !== "admin") {
      setEmployeeMilestones([]);
      return () => { active = false; };
    }
    void createClient().rpc("get_hr_employee_milestone_alerts", { p_days_ahead: 30 }).then(({ data, error: milestoneError }) => {
      if (!active) return;
      setEmployeeMilestones(milestoneError ? [] : (data ?? []) as EmployeeMilestone[]);
    });
    return () => { active = false; };
  }, [role, reloadKey]);
  const stock = useMemo(() => { const result = new Map<string, StockRow>(); materials.forEach((material) => result.set(material.id, { material, quantity: 0, value: 0, receivedQuantity: 0, receivedValue: 0 })); lots.forEach((lot) => { const material = lot.material ?? materials.find((item) => item.id === lot.material_id); if (!material) return; const row = result.get(lot.material_id) ?? { material, quantity: 0, value: 0, receivedQuantity: 0, receivedValue: 0 }; const availableQuantity = Number(lot.available_quantity); const receivedQuantity = Number(lot.received_quantity); const unitCost = Number(lot.unit_cost); row.quantity += availableQuantity; row.value += availableQuantity * unitCost; row.receivedQuantity += receivedQuantity; row.receivedValue += receivedQuantity * unitCost; result.set(lot.material_id, row); }); return [...result.values()].sort((a, b) => a.material.name.localeCompare(b.material.name, "pt-BR")); }, [materials, lots]);
  const acquired = lots.reduce((sum, lot) => sum + Number(lot.received_quantity) * Number(lot.unit_cost), 0); const currentValue = lots.reduce((sum, lot) => sum + Number(lot.available_quantity) * Number(lot.unit_cost), 0); const outOfStock = stock.filter((row) => row.quantity === 0); const lowStock = stock.filter((row) => row.quantity > 0 && Number(row.material.minimum_stock) > 0 && row.quantity < Number(row.material.minimum_stock)); const expiring = lots.filter((lot) => Number(lot.available_quantity) > 0 && lot.expires_at && new Date(`${lot.expires_at}T00:00:00`).getTime() <= Date.now() + alertDays * 86400000); const forecast = stock.reduce((sum, row) => sum + Math.max(0, Number(row.material.minimum_stock) - row.quantity) * (row.receivedQuantity ? row.receivedValue / row.receivedQuantity : 0), 0); const hasAlerts = outOfStock.length > 0 || lowStock.length > 0 || expiring.length > 0 || employeeMilestones.length > 0;
  if (loading) return <main className="page-content dashboard-page"><div className="module-loading"><LoaderCircle className="spin" size={22} /> Carregando Dashboard...</div></main>;
  const greetingName = currentUserName.trim().split(/\s+/)[0] || "Usuário";

  return (
    <div className="page-content">
      <section className="welcome">
        <div>
          <p className="eyebrow">PAINEL OPERACIONAL</p>
          <h1>{isTestAccess ? "Bom dia" : `Bom dia, ${greetingName}`} <span>👋</span></h1>
          <p className="subtitle">{role === "almoxarife" ? "Acompanhe as entradas e os saldos de materiais nas bases atribuídas." : "Acompanhe estoque, movimentações e custos em tempo real."}</p>
        </div>
        <Link className="primary-button" href={role === "almoxarife" ? "/entries" : "/deliveries"}><ArrowUpRight size={17} /> {role === "almoxarife" ? "Nova entrada" : "Nova entrega"}</Link>
      </section>
      {error && <FeedbackMessage onRetry={() => window.location.reload()}>{error}</FeedbackMessage>}
      <section className="metrics-grid">
        <Metric icon={Boxes} label="Materiais cadastrados" value={String(materials.length)} detail={`${materials.filter((item) => item.type === "EPI").length} EPIs · ${materials.filter((item) => item.type === "EPC").length} EPCs · ${materials.filter((item) => item.type === "FERRAMENTAL").length} Ferramentais`} tone="purple" />
        <Metric icon={Users} label="Funcionários ativos" value={String(employees)} detail="Dados atuais do cadastro" tone="blue" />
        <Metric icon={PackageCheck} label="Itens em estoque" value={String(stock.reduce((sum, row) => sum + row.quantity, 0))} detail={`${lots.length} lotes ativos`} tone="green" />
        <Metric icon={Wallet} label="Valor em estoque" value={money(currentValue)} detail={`${money(acquired)} adquiridos`} tone="orange" />
      </section>
      <section className="dashboard-grid">
        <div className="panel alerts">
          <div className="panel-header"><div><h2>Alertas importantes</h2><p>Requerem sua atenção</p></div><AlertTriangle size={20} /></div>
          <div className="alert-list dashboard-alert-list">
            {outOfStock.length > 0 && <StockAlertGroup title="Itens sem estoque" rows={outOfStock} critical />}
            {lowStock.length > 0 && <StockAlertGroup title="Itens com estoque baixo" rows={lowStock} />}
            {expiring.length > 0 && <details className="dashboard-alert-group"><summary><span><strong>Validades próximas</strong><small>{expiring.length} lote(s) precisam de atenção</small></span><span className="alert-group-chevron">⌄</span></summary><div className="alert-group-list">{expiring.slice(0, 5).map((lot) => <Link className="alert-item" href="/validities?filter=urgent" key={`${lot.material_id}-${lot.expires_at}`}><div className="alert-icon calendar"><CalendarClock size={17} /></div><div><strong>Validade próxima</strong><p>{lot.material?.name} · vence em {date(lot.expires_at as string)}</p></div></Link>)}</div></details>}
            {employeeMilestones.length > 0 && <details className="dashboard-alert-group"><summary><span><strong>Aniversários e tempo de serviço</strong><small>{employeeMilestones.length} marco(s) nos próximos 30 dias</small></span><span className="alert-group-chevron">⌄</span></summary><div className="alert-group-list">{employeeMilestones.slice(0, 8).map((milestone) => <Link className="alert-item" href={`/employees/${milestone.employee_id}/edit`} key={`${milestone.employee_id}-${milestone.milestone_type}-${milestone.milestone_date}`}><div className="alert-icon calendar">{milestone.milestone_type === "birthday" ? <Cake size={17} /> : <CalendarClock size={17} />}</div><div><strong>{milestone.milestone_type === "birthday" ? "Aniversário" : `${milestone.years_of_service} ${milestone.years_of_service === 1 ? "ano" : "anos"} de empresa`}</strong><p>{milestone.employee_name} · {milestone.days_until === 0 ? "hoje" : `em ${milestone.days_until} dia(s)`} · {date(milestone.milestone_date)}</p></div></Link>)}</div></details>}
            {!hasAlerts && <div className="empty-state"><Check size={24} /><strong>Nenhum alerta pendente</strong><span>O estoque e as validades estão dentro dos parâmetros.</span></div>}
          </div>
          <Link className="view-all" href="/validities">Ver todos os alertas <ArrowUpRight size={15} /></Link>
        </div>
        <div className="panel stock-panel">
          <div className="panel-header"><div><h2>Resumo financeiro</h2><p>Reposição calculada pelo estoque mínimo</p></div>{role !== "almoxarife" && <Link className="text-link" href="/costs">Ver custos <ArrowUpRight size={15} /></Link>}</div>
          <div className="finance-highlight"><strong>{money(forecast)}</strong><span>previsão para recompor materiais abaixo do mínimo</span></div>
          <div className="stock-list">
            {stock.filter((row) => row.quantity > 0 && Number(row.material.minimum_stock) > 0 && row.quantity < Number(row.material.minimum_stock)).slice(0, 4).map((row) => <div className="stock-row" key={row.material.id}><div className="stock-info"><div className="material-icon"><Boxes size={17} /></div><div><strong>{row.material.name}</strong><small>{row.material.internal_code || "Código não informado"}</small></div></div><div className="stock-quantity"><strong>{row.quantity}</strong><small>/ {row.material.minimum_stock} {row.material.unit}</small></div></div>)}
          </div>
          <Link className="view-all" href="/stock">Ver estoque <ArrowUpRight size={15} /></Link>
        </div>
      </section>
      {role !== "almoxarife" && <section className="panel recent-deliveries">
        <div className="panel-header"><div><h2>Entregas recentes</h2><p>Últimas movimentações registradas</p></div><Link href="/deliveries" className="text-link">Ver todas <ArrowUpRight size={15} /></Link></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>FUNCIONÁRIO</th><th>MATRÍCULA</th><th>MATERIAIS</th><th>DATA</th><th>MOTIVO</th><th>STATUS</th></tr></thead>
            <tbody>{deliveries.map((delivery) => <tr key={delivery.id}><td>{delivery.employee?.full_name || "Funcionário não informado"}</td><td>{delivery.employee?.registration || "—"}</td><td><div className="dashboard-delivery-materials">{delivery.delivery_items?.length ? delivery.delivery_items.map((item, index) => <span key={`${delivery.id}-${index}`}>{item.quantity}x {item.material?.name || "Material"}</span>) : "—"}</div></td><td>{date(delivery.delivered_at)}</td><td>{reasons[delivery.reason] || delivery.reason}</td><td><span className="status-pill delivered">Registrada</span></td></tr>)}</tbody>
          </table>
          {!deliveries.length && <div className="empty-state"><ClipboardList size={27} /><strong>Nenhuma entrega registrada</strong><span>As próximas entregas aparecerão aqui.</span></div>}
        </div>
      </section>}
      <footer>EPIS+ Gestão inteligente de equipamentos · Dados atualizados agora</footer>
    </div>
  );
}
function StockAlertGroup({ title, rows, critical = false }: { title: string; rows: StockRow[]; critical?: boolean }) { return <details className="dashboard-alert-group"><summary><span><strong>{title}</strong><small>{rows.length} material(is) · clique para visualizar</small></span><span className="alert-group-chevron">⌄</span></summary><div className="alert-group-list">{rows.slice(0, 5).map((row) => <Link className={`alert-item ${critical ? "critical" : ""}`} href={critical ? "/stock?filter=empty" : "/stock?filter=low"} key={row.material.id}><div className="alert-icon"><AlertTriangle size={17} /></div><div><strong>{row.material.name}</strong><p>{row.quantity} {row.material.unit} disponíveis · mínimo {row.material.minimum_stock}</p></div></Link>)}</div></details>; }
function Metric({ icon: Icon, label, value, detail, tone }: { icon: typeof Boxes; label: string; value: string; detail: string; tone: string }) { return <div className="metric-card"><div className={`metric-icon ${tone}`}><Icon size={20} /></div><div className="metric-copy"><span>{label}</span><strong>{value}</strong><small>{detail}</small></div></div>; }
