/**
 * @typedef {Object} FichaColor
 * @property {string} hex
 * @property {[number, number, number]} rgb
 */

/**
 * @typedef {Object} OrganizationFichaPalette
 * @property {"dsx" | "jao" | "elcop" | "neutral"} key
 * @property {FichaColor} accent
 * @property {FichaColor} secondary
 * @property {FichaColor} surface
 * @property {FichaColor} table
 * @property {FichaColor} border
 * @property {FichaColor} ink
 * @property {FichaColor} muted
 * @property {Record<string, string>} cssVariables
 */

/** @param {string} hex */
function color(hex) {
  return {
    hex,
    rgb: [
      Number.parseInt(hex.slice(1, 3), 16),
      Number.parseInt(hex.slice(3, 5), 16),
      Number.parseInt(hex.slice(5, 7), 16),
    ],
  };
}

/**
 * @param {OrganizationFichaPalette["key"]} key
 * @param {{ accent: string; secondary: string; surface: string; table: string; border: string; ink: string; muted: string }} values
 * @returns {OrganizationFichaPalette}
 */
function createPalette(key, values) {
  const accent = color(values.accent);
  const secondary = color(values.secondary);
  const surface = color(values.surface);
  const table = color(values.table);
  const border = color(values.border);
  const ink = color(values.ink);
  const muted = color(values.muted);

  return {
    key,
    accent,
    secondary,
    surface,
    table,
    border,
    ink,
    muted,
    cssVariables: {
      "--ficha-accent": accent.hex,
      "--ficha-secondary": secondary.hex,
      "--ficha-surface": surface.hex,
      "--ficha-table": table.hex,
      "--ficha-border": border.hex,
      "--ficha-ink": ink.hex,
      "--ficha-muted": muted.hex,
    },
  };
}

const palettes = {
  dsx: createPalette("dsx", {
    accent: "#D2CC00",
    secondary: "#243452",
    surface: "#FFFDF0",
    table: "#F2EFCA",
    border: "#AEB5C0",
    ink: "#243452",
    muted: "#596983",
  }),
  jao: createPalette("jao", {
    accent: "#1732B5",
    secondary: "#B51D27",
    surface: "#EEF3FF",
    table: "#E7EDFF",
    border: "#B8C5E6",
    ink: "#1B2C54",
    muted: "#53627D",
  }),
  elcop: createPalette("elcop", {
    accent: "#8B1E26",
    secondary: "#3A383A",
    surface: "#FFF2F2",
    table: "#F7E7E8",
    border: "#D9B6B9",
    ink: "#313033",
    muted: "#635B5C",
  }),
  neutral: createPalette("neutral", {
    accent: "#7762D6",
    secondary: "#243452",
    surface: "#F4F2FF",
    table: "#F0EDFD",
    border: "#D5D0EA",
    ink: "#243452",
    muted: "#596983",
  }),
};

/** @param {unknown} organizationName */
function normalizeOrganizationName(organizationName) {
  return String(organizationName ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleUpperCase("pt-BR");
}

/** @param {unknown} organizationName @returns {OrganizationFichaPalette} */
export function resolveOrganizationFichaPalette(organizationName) {
  const normalized = normalizeOrganizationName(organizationName);
  if (normalized === "DSX") return palettes.dsx;
  if (normalized === "JAO") return palettes.jao;
  if (normalized === "ELCOP") return palettes.elcop;
  return palettes.neutral;
}