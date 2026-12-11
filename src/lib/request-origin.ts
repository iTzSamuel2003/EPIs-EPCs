const verifiedApplicationOrigins = new Set([
  "https://episplus.com.br",
  "https://www.episplus.com.br",
]);

export function isTrustedApplicationOrigin(request: Request, configuredOrigin: string) {
  const origin = request.headers.get("origin");
  if (!origin || request.headers.get("sec-fetch-site") === "cross-site") return false;
  return origin === configuredOrigin || verifiedApplicationOrigins.has(origin);
}
