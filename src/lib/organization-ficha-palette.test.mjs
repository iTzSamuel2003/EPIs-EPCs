import assert from "node:assert/strict";
import test from "node:test";

const loadedModule = await import(
  new URL("./organization-ficha-palette.mjs", import.meta.url).href
).catch(() => null);
const resolvePalette = loadedModule?.resolveOrganizationFichaPalette;

test("mantém o tema amarelo-oliva da DSX", () => {
  const palette = resolvePalette?.("  dsx  ");
  assert.equal(palette?.key, "dsx");
  assert.equal(palette?.accent?.hex, "#D2CC00");
  assert.equal(palette?.surface?.hex, "#FFFDF0");
});

test("normaliza JAÓ para azul-cobalto com detalhe vermelho", () => {
  const palette = resolvePalette?.("JAÓ");
  assert.equal(palette?.key, "jao");
  assert.equal(palette?.accent?.hex, "#1732B5");
  assert.equal(palette?.secondary?.hex, "#B51D27");
});

test("resolve Elcop sem diferenciar caixa", () => {
  const palette = resolvePalette?.("elcop");
  assert.equal(palette?.key, "elcop");
  assert.equal(palette?.accent?.hex, "#8B1E26");
  assert.equal(palette?.secondary?.hex, "#3A383A");
});

test("usa o tema neutro para organização não mapeada ou nome ausente", () => {
  assert.equal(resolvePalette?.("Outra Organização")?.key, "neutral");
  assert.equal(resolvePalette?.("")?.key, "neutral");
  assert.equal(resolvePalette?.(null)?.key, "neutral");
});