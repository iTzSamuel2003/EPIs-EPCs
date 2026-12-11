import { randomBytes } from "node:crypto";
import { PAGE_PERMISSIONS } from "@/lib/access-control";
import { createClient } from "@/lib/supabase/server";
import { isTrustedApplicationOrigin } from "@/lib/request-origin";

export const runtime = "nodejs";

const allowedRoles = new Set(["admin", "rh", "tst", "almoxarife", "user"]);
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonResponse(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

async function sendInvitationEmail({
  apiKey,
  sender,
  email,
  organizationName,
  invitationUrl,
}: {
  apiKey: string;
  sender: string;
  email: string;
  organizationName: string;
  invitationUrl: string;
}) {
  const cleanOrganizationName = organizationName.replace(/[\r\n]+/g, " ").trim();
  const safeOrganizationName = escapeHtml(cleanOrganizationName);
  const safeInvitationUrl = escapeHtml(invitationUrl);
  const subject = `Convite para acessar ${cleanOrganizationName} no EPIS+`;
  const text = [
    `Você foi convidado para acessar ${cleanOrganizationName} no EPIS+.`,
    "Abra o link para criar seu acesso ou entrar com sua conta e concluir o convite:",
    invitationUrl,
    "O link é válido por 7 dias e só pode ser aceito pelo e-mail que recebeu esta mensagem.",
  ].join("\n\n");
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f5f6fb;padding:32px 16px;font-family:Arial,sans-serif;color:#18233d"><main style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e4e8f1;border-radius:16px;padding:32px"><p style="margin:0 0 8px;color:#705bd0;font-size:12px;font-weight:700;letter-spacing:.08em">CONVITE DE ACESSO</p><h1 style="margin:0 0 16px;font-size:24px">Você foi convidado para o EPIS+</h1><p style="margin:0 0 12px;line-height:1.6">Foi criado um acesso para você na organização <strong>${safeOrganizationName}</strong>.</p><p style="margin:0 0 24px;line-height:1.6">Abra o convite. Se ainda não tiver uma conta, crie seu acesso com este e-mail; se já tiver, entre com sua conta para concluir o acesso.</p><p style="margin:0 0 24px"><a href="${safeInvitationUrl}" style="display:inline-block;background:#735ce0;color:#fff;text-decoration:none;font-weight:700;padding:13px 20px;border-radius:9px">Abrir convite</a></p><p style="margin:0 0 8px;color:#69758d;font-size:13px;line-height:1.5">Este convite é válido por 7 dias e só pode ser aceito pelo endereço de e-mail que recebeu esta mensagem.</p><p style="margin:0;color:#69758d;font-size:13px;line-height:1.5">Se o botão não abrir, copie este endereço para o navegador:<br><a href="${safeInvitationUrl}" style="color:#5e4bc4;word-break:break-all">${safeInvitationUrl}</a></p></main><p style="max-width:560px;margin:16px auto 0;color:#8a94a8;text-align:center;font-size:12px">Mensagem automática do EPIS+.</p></body></html>`;

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: sender, to: [email], subject, html, text }),
    signal: AbortSignal.timeout(10_000),
  });
  return response.ok;
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) {
      return jsonResponse({ error: "Sua sessão expirou. Entre novamente para enviar o convite." }, 401);
    }

    const appBaseUrl = getAppBaseUrl();
    const apiKey = process.env.RESEND_API_KEY?.trim();
    const sender = process.env.RESEND_FROM_EMAIL?.trim();
    if (!appBaseUrl || !apiKey || !sender || sender.length > 255 || /[\r\n]/.test(sender)) {
      return jsonResponse({ error: "O envio de convites ainda não está configurado. Nenhum convite foi criado." }, 503);
    }

    if (!isTrustedApplicationOrigin(request, appBaseUrl.origin)) {
      return jsonResponse({ error: "Origem da solicitação inválida." }, 403);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Dados do convite inválidos." }, 400);
    }
    if (!isRecord(body) || typeof body.email !== "string" || typeof body.role !== "string") {
      return jsonResponse({ error: "Informe o e-mail e a função do usuário." }, 400);
    }

    const email = body.email.trim().toLowerCase();
    if (!email || email.length > 320 || !emailPattern.test(email) || !allowedRoles.has(body.role)) {
      return jsonResponse({ error: "Informe um e-mail válido e uma função disponível." }, 400);
    }

    let baseIds: string[] = [];
    if (body.role === "tst") {
      if (!Array.isArray(body.base_ids) || body.base_ids.length === 0 || body.base_ids.length > 100
        || !body.base_ids.every((baseId) => typeof baseId === "string" && uuidPattern.test(baseId))) {
        return jsonResponse({ error: "Selecione pelo menos uma base válida para o acesso TST." }, 400);
      }
      baseIds = [...new Set(body.base_ids as string[])];
    } else if (body.base_ids !== undefined && (!Array.isArray(body.base_ids) || body.base_ids.length > 0)) {
      return jsonResponse({ error: "A seleção de bases está disponível apenas para convites TST." }, 400);
    }

    const allowedPaths = new Set<string>(PAGE_PERMISSIONS.map(([path]) => path));
    let pagePaths: string[];
    if (body.role === "admin") {
      pagePaths = PAGE_PERMISSIONS.map(([path]) => path);
    } else {
      if (!Array.isArray(body.page_paths) || body.page_paths.length > PAGE_PERMISSIONS.length
        || !body.page_paths.every((path) => typeof path === "string" && allowedPaths.has(path))) {
        return jsonResponse({ error: "Confira as páginas liberadas para esta função." }, 400);
      }
      pagePaths = [...new Set(body.page_paths as string[])];
    }

    const token = randomBytes(32).toString("hex");
    const { data: invitationData, error: invitationError } = await supabase.rpc("create_organization_invitation_with_bases", {
      p_email: email,
      p_role: body.role,
      p_page_paths: pagePaths,
      p_token: token,
      p_base_ids: baseIds,
    });
    const invitation = (invitationData as { invitation_id: string; expires_at: string }[] | null)?.[0];
    if (invitationError || !invitation) {
      const duplicateInvite = invitationError?.message.toLocaleLowerCase("pt-BR").includes("convite pendente");
      return jsonResponse({
        error: duplicateInvite
          ? "Já existe convite pendente para este e-mail. Confira a lista de convites pendentes abaixo e cancele o da organização atual para criar outro. Se ele não aparecer na lista, pertence a outra organização e deve ser cancelado pelo administrador dela."
          : "Não foi possível criar o convite. Confira suas permissões e tente novamente.",
      }, 400);
    }

    let organizationName = "sua organização";
    const { data: organizationId } = await supabase.rpc("current_organization_id");
    if (typeof organizationId === "string") {
      const { data: organization } = await supabase
        .from("organizations")
        .select("name")
        .eq("id", organizationId)
        .maybeSingle();
      if (typeof organization?.name === "string" && organization.name.trim()) {
        organizationName = organization.name.trim();
      }
    }

    const invitationUrl = new URL(`/invite/${token}`, appBaseUrl).toString();
    let emailSent = false;
    try {
      emailSent = await sendInvitationEmail({ apiKey, sender, email, organizationName, invitationUrl });
    } catch {
      emailSent = false;
    }

    if (!emailSent) {
      return jsonResponse({
        invitationCreated: true,
        invitationUrl,
        expiresAt: invitation.expires_at,
        emailSent: false,
        emailMessage: "O convite foi criado, mas o Resend não confirmou o envio. Copie o link abaixo e envie manualmente.",
      }, 502);
    }

    return jsonResponse({
      invitationCreated: true,
      invitationUrl,
      expiresAt: invitation.expires_at,
      emailSent: true,
      emailMessage: "O Resend aceitou o convite para envio. A entrega pode levar alguns instantes; o link também está disponível para cópia.",
    });
  } catch {
    return jsonResponse({ error: "Não foi possível processar o convite. Tente novamente." }, 500);
  }
}

export async function DELETE(request: Request) {
  try {
    const supabase = await createClient();
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError || !userData.user) {
      return jsonResponse({ error: "Sua sessão expirou. Entre novamente para cancelar o convite." }, 401);
    }

    const appBaseUrl = getAppBaseUrl();
    if (!appBaseUrl || !isTrustedApplicationOrigin(request, appBaseUrl.origin)) {
      return jsonResponse({ error: "Origem da solicitação inválida." }, 403);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Informe qual convite deseja cancelar." }, 400);
    }

    if (!isRecord(body) || typeof body.invitation_id !== "string"
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.invitation_id)) {
      return jsonResponse({ error: "O identificador do convite é inválido." }, 400);
    }

    const { data: revokedInvitation, error: revokeError } = await supabase
      .from("organization_invitations")
      .update({ revoked_at: new Date().toISOString(), revoked_by: userData.user.id })
      .eq("id", body.invitation_id)
      .eq("invite_kind", "member")
      .is("accepted_at", null)
      .is("revoked_at", null)
      .select("id")
      .maybeSingle();
    if (revokeError) {
      if (revokeError.code === "42501" || revokeError.code === "PGRST204") {
        return jsonResponse({ error: "O cancelamento ainda não está disponível. A atualização de segurança do banco precisa ser aplicada; o convite continua ativo." }, 503);
      }
      return jsonResponse({ error: "Não foi possível cancelar o convite. Ele continua ativo." }, 400);
    }
    if (!revokedInvitation) {
      return jsonResponse({ error: "Este convite não está mais pendente nesta organização. Atualize a lista e confira o status." }, 404);
    }

    return jsonResponse({ canceled: true });
  } catch {
    return jsonResponse({ error: "Não foi possível processar o cancelamento. O convite continua ativo." }, 500);
  }
}
