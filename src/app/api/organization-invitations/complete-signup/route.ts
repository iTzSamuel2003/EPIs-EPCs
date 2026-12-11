import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { isTrustedApplicationOrigin } from "@/lib/request-origin";

const invitationTokenPattern = /^[0-9a-fA-F]{32,128}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getExpectedOrigin() {
  const configuredUrl = process.env.APP_BASE_URL?.trim();
  if (!configuredUrl) return null;
  try {
    const url = new URL(configuredUrl);
    const localHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if ((url.protocol !== "https:" && !(localHost && url.protocol === "http:"))
      || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function createPublicClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!supabaseUrl || !publishableKey) return null;
  return createSupabaseClient(supabaseUrl, publishableKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

function getSafeAuthErrorDetails(error: unknown) {
  const candidate = error && typeof error === "object"
    ? error as { name?: unknown; code?: unknown; status?: unknown }
    : {};
  const safeText = (value: unknown) => typeof value === "string"
    ? value.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 80)
    : null;

  return {
    name: safeText(candidate.name),
    code: safeText(candidate.code),
    status: typeof candidate.status === "number" ? candidate.status : null,
  };
}

async function findUserByEmail(client: SupabaseClient, email: string): Promise<{ user: User | null; failed: boolean }> {
  const perPage = 1000;
  let page = 1;
  while (true) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage });
    if (error) return { user: null, failed: true };
    const user = data.users.find((candidate) => candidate.email?.trim().toLowerCase() === email);
    if (user) return { user, failed: false };
    if (data.users.length < perPage) return { user: null, failed: false };
    page += 1;
  }
}

export async function POST(request: Request) {
  const expectedOrigin = getExpectedOrigin();
  if (!expectedOrigin) {
    return Response.json({ error: "A conclusão do convite ainda não está configurada." }, { status: 503 });
  }
  if (!isTrustedApplicationOrigin(request, expectedOrigin)) {
    return Response.json({ error: "Origem da solicitação inválida." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Dados do cadastro inválidos." }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return Response.json({ error: "Dados do cadastro inválidos." }, { status: 400 });
  }

  const input = body as Record<string, unknown>;
  const token = typeof input.token === "string" ? input.token.trim() : "";
  const fullName = typeof input.full_name === "string" ? input.full_name.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  if (!invitationTokenPattern.test(token) || !fullName || fullName.length > 200 || password.length < 6) {
    return Response.json({ error: "Confira o convite, o nome e a senha informados." }, { status: 400 });
  }

  const publicClient = createPublicClient();
  const adminClient = createAdminClient();
  if (!publicClient || !adminClient) {
    return Response.json({ error: "A conclusão do convite ainda não está configurada." }, { status: 503 });
  }

  const { data: invitationEmailData, error: invitationError } = await publicClient.rpc(
    "get_organization_invitation_signup_email",
    { p_token: token },
  );
  const invitationEmail = typeof invitationEmailData === "string"
    ? invitationEmailData.trim().toLowerCase()
    : "";
  if (invitationError || !emailPattern.test(invitationEmail)) {
    return Response.json({ error: "Convite inválido, expirado ou revogado." }, { status: 400 });
  }

  let createError: { code?: string; status?: number; name?: string } | null = null;
  try {
    const result = await adminClient.auth.admin.createUser({
      email: invitationEmail,
      password,
      email_confirm: true,
    });
    createError = result.error;
  } catch (error) {
    console.error("organization_invitation_signup_create_user_failed", getSafeAuthErrorDetails(error));
    return Response.json({ error: "Não foi possível criar o acesso. Tente novamente." }, { status: 500 });
  }
  if (!createError) return Response.json({ created: true, email: invitationEmail });

  if (createError.code === "weak_password" || createError.code === "validation_failed") {
    return Response.json({ error: "A senha não foi aceita. Escolha outra e tente novamente." }, { status: 400 });
  }
  if (createError.code === "over_request_rate_limit") {
    return Response.json({ error: "Muitas tentativas. Aguarde um pouco e tente novamente." }, { status: 429 });
  }
  if (createError.code !== "email_exists" && createError.code !== "user_already_exists") {
    console.error("organization_invitation_signup_create_user_failed", getSafeAuthErrorDetails(createError));
    return Response.json({ error: "Não foi possível criar o acesso. Tente novamente." }, { status: 500 });
  }

  const existing = await findUserByEmail(adminClient, invitationEmail);
  if (existing.failed) {
    return Response.json({ error: "Não foi possível verificar a conta existente. Tente novamente." }, { status: 503 });
  }
  if (!existing.user) {
    return Response.json({ error: "Não foi possível concluir o cadastro. Tente novamente." }, { status: 500 });
  }
  if (existing.user.email_confirmed_at) {
    return Response.json({
      code: "account_exists",
      error: "Já existe uma conta com este e-mail. Entre com ela para aceitar o convite.",
    }, { status: 409 });
  }

  const { error: updateError } = await adminClient.auth.admin.updateUserById(existing.user.id, {
    password,
    email_confirm: true,
  });
  if (updateError) {
    if (updateError.code === "weak_password" || updateError.code === "validation_failed") {
      return Response.json({ error: "A senha não foi aceita. Escolha outra e tente novamente." }, { status: 400 });
    }
    return Response.json({ error: "Não foi possível concluir o cadastro. Tente novamente." }, { status: 500 });
  }

  return Response.json({ created: true, email: invitationEmail });
}
