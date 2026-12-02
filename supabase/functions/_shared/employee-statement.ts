export type EmployeeStatementValidation =
  | { ok: true; text: string }
  | { ok: false };

export function normalizeOptionalEmployeeStatement(
  value: unknown,
  isDeductionTerm: boolean,
): EmployeeStatementValidation {
  if (value === undefined) return { ok: true, text: "" };
  if (!isDeductionTerm || typeof value !== "string" || value.length > 2000) {
    return { ok: false };
  }

  return {
    ok: true,
    text: value
      .replace(/\r\n?/g, "\n")
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .trim(),
  };
}
