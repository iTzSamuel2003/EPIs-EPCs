export const PRODUCTION_SIGNATURE_ORIGIN = "https://episplus.com.br";

const allowedOrigins = new Set([
  PRODUCTION_SIGNATURE_ORIGIN,
  "https://www.episplus.com.br",
  "https://epis-epcs.vercel.app",
  "https://epis-epcs-itzsamuel2003s-projects.vercel.app",
  "https://epis-epcs-git-main-itzsamuel2003s-projects.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
]);

export function isAllowedSignatureOrigin(origin) {
  return origin === null || allowedOrigins.has(origin);
}

export function signatureCorsHeaders(origin) {
  const allowedOrigin = origin && allowedOrigins.has(origin)
    ? origin
    : PRODUCTION_SIGNATURE_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
