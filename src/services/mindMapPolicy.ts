/** The source-backed Project Map is enabled unless explicitly disabled. */
export type MindMapMode = "auto" | "local" | "off";

export function normalizeMindMapMode(value: unknown): MindMapMode {
  return value === "off" || value === "local" ? value : "auto";
}
