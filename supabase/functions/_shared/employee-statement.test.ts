import { normalizeOptionalEmployeeStatement } from "./employee-statement.ts";

Deno.test("relato é opcional quando o campo não é enviado", () => {
  const result = normalizeOptionalEmployeeStatement(undefined, false);
  if (!result.ok || result.text !== "") {
    throw new Error("Campo ausente deve ser aceito sem relato.");
  }
});

Deno.test("normaliza espaços e remove controles do relato", () => {
  const result = normalizeOptionalEmployeeStatement("  linha 1\r\nlinha\u0000 2  ", true);
  if (!result.ok || result.text !== "linha 1\nlinha 2") {
    throw new Error("Relato deve ser normalizado antes de entrar no PDF.");
  }
});

Deno.test("rejeita relato maior que 2.000 caracteres", () => {
  const result = normalizeOptionalEmployeeStatement("x".repeat(2001), true);
  if (result.ok) throw new Error("Relato acima do limite deve ser rejeitado.");
});

Deno.test("rejeita relato em ficha que não é de desconto", () => {
  const result = normalizeOptionalEmployeeStatement("manifestação", false);
  if (result.ok) throw new Error("Relato não deve ser aceito em outros tipos de ficha.");
});
