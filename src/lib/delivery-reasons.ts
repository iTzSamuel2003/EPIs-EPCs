export const EXISTING_EMPLOYEE_BALANCE_SOURCE = "existing_employee_balance" as const;

const deliveryReasons: Record<string, string> = {
  admission: "Admissão",
  periodic_change: "Troca periódica",
  damaged: "Equipamento danificado",
  lost: "Equipamento perdido",
  role_change: "Alteração de função",
  replacement: "Substituição",
  other: "Outro",
};

export function getDeliveryReasonLabel(reason: string | null | undefined, recordSource?: string | null) {
  if (recordSource === EXISTING_EMPLOYEE_BALANCE_SOURCE) {
    return "Regularização de material já em posse do colaborador";
  }

  if (!reason) return "—";
  return deliveryReasons[reason] || reason;
}
