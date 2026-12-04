/** Mind maps follow the selected documentation mode unless explicitly disabled. */
export type MindMapMode = "auto" | "local" | "off";

export function normalizeMindMapMode(value: unknown): MindMapMode {
  return value === "off" || value === "local" ? value : "auto";
}
