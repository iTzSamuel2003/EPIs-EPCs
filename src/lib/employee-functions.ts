export type EmployeeFunctionOption = {
  id: string;
  name: string;
  contract_scenario: { source_annex: string } | { source_annex: string }[] | null;
};

export const SHARED_EMPLOYEE_FUNCTION_NAMES = [
  "Coordenador Operacional",
  "Recursos Humanos",
  "Departamento Pessoal",
  "Técnico de medição",
  "Supervisor de almoxarifado",
  "Auxiliar de almoxarifado",
  "Técnico de segurança do trabalho",
  "Fechamento de obra",
] as const;

export function normalizeEmployeeFunctionName(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("pt-BR");
}

export function employeeFunctionLabel(value: string) {
  return value.replace(/\s+(VI|V|IV|III|II|I)$/i, "");
}

export function withSharedEmployeeFunctions(templates: EmployeeFunctionOption[]): EmployeeFunctionOption[] {
  const sharedNames = new Set(SHARED_EMPLOYEE_FUNCTION_NAMES.map((name) => normalizeEmployeeFunctionName(name)));
  const organizationFunctions = templates.filter((template) => !sharedNames.has(normalizeEmployeeFunctionName(employeeFunctionLabel(template.name))));
  const sharedFunctions = SHARED_EMPLOYEE_FUNCTION_NAMES.map((name, index) => ({
    id: `shared-employee-function-${index + 1}`,
    name,
    contract_scenario: null,
  }));
  return [...organizationFunctions, ...sharedFunctions].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}
