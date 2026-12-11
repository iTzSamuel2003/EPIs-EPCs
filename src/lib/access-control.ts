export const PAGE_PERMISSIONS = [
  ["/", "Dashboard"], ["/bases", "Bases"], ["/materials", "Materiais"], ["/employees", "Funcionários"], ["/teams", "Equipes"], ["/units", "Unidades físicas"], ["/variants", "Variações"], ["/function-templates", "Listas por função"],
  ["/entries", "Entradas"], ["/deliveries", "Entregas"], ["/returns", "Devoluções"], ["/transfers", "Transferências"], ["/discounts", "Descontos"], ["/attendance", "Assiduidade"], ["/employee-history", "Histórico de colaboradores"], ["/asos", "ASOs"], ["/requests", "Solicitações"], ["/stock", "Estoque"], ["/validities", "Validades"], ["/ca", "Consulta CA"], ["/contract-requirements", "Requisitos contratuais"], ["/tests", "Ensaios"], ["/training-compliance", "Treinamentos"], ["/compliance", "Conformidade"], ["/costs", "Custos"], ["/reports", "Relatórios"], ["/movements", "Movimentações"], ["/audit", "Auditoria"], ["/settings", "Configurações"], ["/help", "Central de ajuda"],
] as const;

export const rolePageDefaults: Record<string, string[]> = {
  admin: PAGE_PERMISSIONS.map(([path]) => path),
  rh: ["/", "/bases", "/employees", "/deliveries", "/returns", "/transfers", "/discounts", "/attendance", "/employee-history", "/asos", "/requests", "/stock", "/validities", "/reports", "/help"],
  tst: ["/", "/materials", "/employees", "/entries", "/deliveries", "/returns", "/transfers", "/stock", "/validities", "/ca", "/contract-requirements", "/tests", "/training-compliance", "/compliance", "/costs", "/reports", "/movements", "/help"],
  almoxarife: ["/", "/materials", "/employees", "/entries", "/transfers", "/stock", "/validities", "/ca", "/movements", "/help"],
  user: ["/", "/help"],
};
