import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "@supabase/supabase-js";
import {
  isAllowedSignatureOrigin,
  signatureCorsHeaders,
} from "../_shared/term-signature-cors.mjs";

const maxPendingIds = 180;
const pageSize = 1000;
const maxHistoryRows = 10000;
const deliveryPage = "/deliveries";
const visibleStatuses = ["pending_signature", "completed", "cancelled"];

type LinkStatus = {
  id: string;
  pending_delivery_id: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

function respond(body: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...signatureCorsHeaders(origin),
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function isUuid(value: unknown): value is string {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function canManageDeliveries(role: string, pagePaths: unknown) {
  if (role === "admin") return true;
  if (Array.isArray(pagePaths)) return pagePaths.includes(deliveryPage);
  const defaults: Record<string, string[]> = {
    rh: ["/employees", deliveryPage, "/returns", "/discounts", "/requests", "/stock", "/validities", "/reports"],
    tst: ["/entries", deliveryPage, "/returns", "/stock", "/validities", "/tests", "/ca", "/reports"],
    user: [],
  };
  return (defaults[role] ?? []).includes(deliveryPage);
}

async function organizationLifecycleStatus(organizationId: string) {
  const { data, error } = await admin.from("organizations")
    .select("lifecycle_status")
    .eq("id", organizationId)
    .maybeSingle();
  return !error && typeof data?.lifecycle_status === "string"
    ? data.lifecycle_status
    : null;
}

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const publishableKeys = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
const publishableKey = (publishableKeys ? JSON.parse(publishableKeys).default : "")
  || Deno.env.get("SUPABASE_PUBLISHABLE_KEY")
  || Deno.env.get("SUPABASE_ANON_KEY")
  || "";
const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
const serviceKey = (secretKeys ? JSON.parse(secretKeys).default : "")
  || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")
  || Deno.env.get("SUPABASE_SECRET_KEY")
  || "";
const admin = createClient(supabaseUrl, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  if (!isAllowedSignatureOrigin(origin)) return respond({ error: "Origem não autorizada." }, 403, origin);
  if (request.method === "OPTIONS") return new Response("ok", { headers: signatureCorsHeaders(origin) });
  if (request.method !== "POST") return respond({ error: "Método não permitido." }, 405, origin);
  if (!supabaseUrl || !publishableKey || !serviceKey) {
    return respond({ error: "Configuração do serviço indisponível." }, 500, origin);
  }

  const authorization = request.headers.get("authorization") ?? "";
  const accessToken = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!accessToken || accessToken.length > 4096) return respond({ error: "Entre novamente para consultar as fichas." }, 401, origin);

  const userClient = createClient(supabaseUrl, publishableKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
  const user = authData.user;
  if (authError || !user) return respond({ error: "Sua sessão expirou. Entre novamente." }, 401, origin);

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    body = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return respond({ error: "Solicitação inválida." }, 400, origin);
  }

  if (!Array.isArray(body.pending_delivery_ids) || body.pending_delivery_ids.length > maxPendingIds) {
    return respond({ error: "Lista de fichas inválida." }, 400, origin);
  }
  const requestedIds = [...new Set(body.pending_delivery_ids)];
  if (!requestedIds.every(isUuid)) return respond({ error: "Lista de fichas inválida." }, 400, origin);

  const { data: profile, error: profileError } = await userClient
    .from("profiles")
    .select("organization_id,role")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError || !profile?.organization_id) {
    return respond({ error: "Não foi possível identificar sua organização." }, 403, origin);
  }

  let pagePaths: unknown = null;
  const role = String(profile.role ?? "user");
  if (role !== "admin") {
    const [overrideResult, roleAccessResult] = await Promise.all([
      userClient.from("profile_access_overrides")
        .select("page_paths")
        .eq("profile_id", user.id)
        .eq("organization_id", profile.organization_id)
        .maybeSingle(),
      userClient.from("organization_role_access")
        .select("page_paths")
        .eq("organization_id", profile.organization_id)
        .eq("role", role)
        .maybeSingle(),
    ]);
    if (overrideResult.error || roleAccessResult.error) {
      return respond({ error: "Não foi possível validar suas permissões." }, 403, origin);
    }
    pagePaths = overrideResult.data?.page_paths ?? roleAccessResult.data?.page_paths ?? null;
  }
  if (!canManageDeliveries(role, pagePaths)) {
    return respond({ error: "Seu perfil não tem acesso às entregas." }, 403, origin);
  }

  const lifecycleStatus = await organizationLifecycleStatus(profile.organization_id);
  let hasValidTestAccess = false;
  if (lifecycleStatus !== null && lifecycleStatus !== "active") {
    const { data: lifecycleRows, error: lifecycleError } = await userClient.rpc("get_my_organization_lifecycle_status");
    hasValidTestAccess = !lifecycleError && Array.isArray(lifecycleRows) && lifecycleRows.some((row) =>
      row && typeof row === "object" && (row as { lifecycle_status?: unknown }).lifecycle_status === "active"
    );
  }
  if (lifecycleStatus !== "active" && !hasValidTestAccess) {
    return respond({ error: "A organização está temporariamente indisponível." }, 403, origin);
  }

  if (requestedIds.length === 0) return respond({ links: [] }, 200, origin);

  // Resolve IDs through the caller's RLS context first. This enforces
  // organization, page, and assigned-base access before the service query.
  const { data: visiblePending, error: pendingError } = await userClient
    .from("pending_deliveries")
    .select("id")
    .eq("organization_id", profile.organization_id)
    .in("id", requestedIds)
    .in("status", visibleStatuses);
  if (pendingError) return respond({ error: "Não foi possível validar as fichas de entrega." }, 403, origin);

  const visibleIds = [...new Set((visiblePending ?? []).map((record) => record.id).filter(isUuid))];
  if (visibleIds.length === 0) return respond({ links: [] }, 200, origin);

  const latestByPending = new Map<string, LinkStatus>();
  let offset = 0;
  while (offset < maxHistoryRows) {
    const { data: links, error: linksError } = await admin
      .from("term_signature_links")
      .select("id,pending_delivery_id,expires_at,used_at,revoked_at,created_at")
      .eq("organization_id", profile.organization_id)
      .in("pending_delivery_id", visibleIds)
      .order("created_at", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (linksError) return respond({ error: "Não foi possível carregar os prazos dos links." }, 500, origin);

    for (const link of (links ?? []) as LinkStatus[]) {
      if (link.pending_delivery_id && !latestByPending.has(link.pending_delivery_id)) {
        latestByPending.set(link.pending_delivery_id, link);
      }
    }
    if ((links?.length ?? 0) < pageSize || latestByPending.size === visibleIds.length) break;
    offset += pageSize;
  }

  if (offset >= maxHistoryRows && latestByPending.size < visibleIds.length) {
    return respond({ error: "Não foi possível consultar todo o histórico de links. Tente novamente." }, 500, origin);
  }

  return respond({ links: [...latestByPending.values()] }, 200, origin);
});
