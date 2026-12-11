import { randomBytes } from "node:crypto";
import { PAGE_PERMISSIONS } from "@/lib/access-control";
import { createClient } from "@/lib/supabase/server";
import { isTrustedApplicationOrigin } from "@/lib/request-origin";

type OrganizationSummary = { id: string; name: string };

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function invitationEmail(organizationName: string, invitationUrl: string) {
  const safeName = escapeHtml(organizationName);
  return {
    subject: `Convite para administrar ${organizationName.replace(/[\r\n]+/g, " ")} no EPIS+`,
    text: `Você foi convidado para ser o primeiro administrador de ${organizationName} no EPIS+.\n\nAcesse o link para criar sua conta e aceitar o convite:\n${invitationUrl}\n\nO link expira em 7 dias.`,
    html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#172033;max-width:560px;margin:0 auto;padding:24px"><h1 style="font-size:22px">Convite para administrar uma organização</h1><p>Você foi convidado para ser o primeiro administrador de <strong>${safeName}</strong> no EPIS+.</p><p>Use o botão abaixo para criar sua conta e aceitar o convite:</p><p style="margin:28px 0"><a href="${escapeHtml(invitationUrl)}" style="background:#b42318;color:#fff;text-decoration:none;padding:12px 20px;border-radius:6px;display:inline-block">Criar conta e aceitar convite</a></p><p>O link expira em 7 dias. Se você não esperava este convite, ignore esta mensagem.</p></div>`,
  };
}

function getAppBaseUrl() {
  const configuredUrl = process.env.APP_BASE_URL?.trim();
  if (!configuredUrl) return null;
  try {
    const url = new URL(configuredUrl);
    const localHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if ((url.protocol !== "https:" && !(localHost && url.protocol === "http:"))
      || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) {
    return Response.json({ error: "Entre novamente para enviar o convite." }, { status: 401 });
  }

  const { data: isPlatformAdmin, error: adminError } = await supabase.rpc("current_user_is_platform_admin");
  if (adminError || isPlatformAdmin !== true) {
    return Response.json({ error: "Apenas administradores da plataforma podem enviar este convite." }, { status: 403 });
  }

  const appBaseUrl = getAppBaseUrl();
  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  const resendFrom = process.env.RESEND_FROM_EMAIL?.trim();
  const supabaseAdminKey = process.env.SUPABASE_SECRET_KEY?.trim()
    || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!appBaseUrl || !resendApiKey || !resendFrom || !supabaseAdminKey) {
    return Response.json({ error: "O envio de convites ainda não está configurado." }, { status: 503 });
  }

  if (!isTrustedApplicationOrigin(request, appBaseUrl.origin)) {
    return Response.json({ error: "Origem da solicitação inválida." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Dados do convite inválidos." }, { status: 400 });
  }

  if (!body || typeof body !== "object" || !("organization_id" in body) || !("email" in body)) {
    return Response.json({ error: "Informe a organização e o e-mail do administrador." }, { status: 400 });
  }

  const organizationId = body.organization_id;
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (typeof organizationId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(organizationId)
    || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return Response.json({ error: "Informe uma organização e um e-mail válidos." }, { status: 400 });
  }

  const { data: organizationsData, error: organizationsError } = await supabase.rpc("list_platform_organizations");
  if (organizationsError) {
    return Response.json({ error: "Não foi possível consultar a organização." }, { status: 500 });
  }
  const organizations = (organizationsData ?? []) as OrganizationSummary[];
  const organization = organizations.find((candidate) => candidate.id === organizationId);
  if (!organization) {
    return Response.json({ error: "Organização não encontrada." }, { status: 404 });
  }

  const token = randomBytes(32).toString("hex");
  const { data: invitationData, error: invitationError } = await supabase.rpc("invite_first_organization_admin", {
    p_organization_id: organizationId,
    p_email: email,
    p_page_paths: PAGE_PERMISSIONS.map(([path]) => path),
    p_token: token,
  });
  const invitation = (invitationData as { invitation_id: string; expires_at: string }[] | null)?.[0];
  if (invitationError || !invitation) {
    return Response.json({ error: invitationError?.message ?? "Não foi possível criar o convite." }, { status: 400 });
  }

  const invitationUrl = new URL(`/invite/${token}`, appBaseUrl).toString();
  const emailContent = invitationEmail(organization.name, invitationUrl);
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: resendFrom,
        to: [email],
        subject: emailContent.subject,
        text: emailContent.text,
        html: emailContent.html,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      return Response.json({ error: "O convite foi criado, mas o e-mail não foi enviado. Você pode copiar o link abaixo ou tentar novamente.", invitation_url: invitationUrl }, { status: 502 });
    }
  } catch {
    return Response.json({ error: "O convite foi criado, mas não foi possível confirmar o envio do e-mail. Você pode copiar o link abaixo ou tentar novamente.", invitation_url: invitationUrl }, { status: 502 });
  }

  return Response.json({ sent: true, invitation_url: invitationUrl, expires_at: invitation.expires_at });
}
