import assert from "node:assert/strict";
import test from "node:test";
import {
  isAllowedSignatureOrigin,
  PRODUCTION_SIGNATURE_ORIGIN,
  signatureCorsHeaders,
} from "./term-signature-cors.mjs";

test("allows the configured production domains, legacy aliases, and local development", () => {
  for (const origin of [
    "https://episplus.com.br",
    "https://www.episplus.com.br",
    "https://epis-epcs.vercel.app",
    "https://epis-epcs-itzsamuel2003s-projects.vercel.app",
    "https://epis-epcs-git-main-itzsamuel2003s-projects.vercel.app",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    null,
  ]) {
    assert.equal(isAllowedSignatureOrigin(origin), true, `${origin} should be allowed`);
  }
});

test("rejects unknown origins without reflecting them in CORS headers", () => {
  const origin = "https://episplus.com.br.attacker.example";
  assert.equal(isAllowedSignatureOrigin(origin), false);
  assert.equal(signatureCorsHeaders(origin)["Access-Control-Allow-Origin"], PRODUCTION_SIGNATURE_ORIGIN);
});

test("echoes the exact allowed origin and keeps the required browser headers", () => {
  const origin = "https://www.episplus.com.br";
  const headers = signatureCorsHeaders(origin);
  assert.equal(headers["Access-Control-Allow-Origin"], origin);
  assert.equal(headers["Access-Control-Allow-Methods"], "POST, OPTIONS");
  assert.equal(headers["Access-Control-Allow-Headers"], "authorization, x-client-info, apikey, content-type");
});

test("uses the canonical production origin for requests without an Origin header", () => {
  assert.equal(signatureCorsHeaders(null)["Access-Control-Allow-Origin"], PRODUCTION_SIGNATURE_ORIGIN);
});
