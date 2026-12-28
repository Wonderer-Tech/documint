// Unresolved, versioned source facts. No database connection or schema values.
export type ErFormat = "SQL" | "Prisma" | "Drizzle" | "Mongoose" | "MongoDB";
export interface ErSite { file: string; line: number }
export interface ErField { name: string; storageName?: string; type?: string; nullable?: boolean; file?: string; line: number }
export interface ErKey { kind: "PK" | "UNIQUE"; fields: string[]; site: ErSite }
export interface ErReference {
  fields: string[]; target: string; targetFields: string[]; site: ErSite;
  kind: "foreign key" | "relation" | "document reference" | "lookup" | "inferred document reference";
  targetBinding?: { source?: string; name: string };
  many?: boolean; implicitTargetKey?: boolean;
}
export interface ErEntity {
  id: string; name: string; format: ErFormat; site: ErSite; fields: ErField[];
  keys: ErKey[]; references: ErReference[]; binding?: string; exports?: string[];
}
export interface ErAlter { table: string; keys: ErKey[]; references: ErReference[] }
export interface ErFacts { entities: ErEntity[]; alters: ErAlter[]; limitations: ErSite[] }
export const emptyErFacts = (): ErFacts => ({entities:[],alters:[],limitations:[]});
export const erName = (s: unknown): string | undefined =>
  typeof s === "string" && /^[\p{L}_$][\p{L}\p{N}_$ .-]{0,127}$/u.test(s) ? s : undefined;
export const erId = (format: ErFormat, file: string, line: number, name:string) => JSON.stringify([format,file,line,name]);
