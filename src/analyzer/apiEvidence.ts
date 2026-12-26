// Source-only REST evidence. No request payload examples, values, credentials,
// executable snippets or external schema fetching are retained.
export const HTTP_METHODS = ["GET","POST","PUT","PATCH","DELETE","OPTIONS","HEAD","TRACE","ALL"] as const;
export type HttpMethod = typeof HTTP_METHODS[number];
export type ApiRequestLocation = "path" | "query" | "body" | "header" | "cookie" | "file";
export interface ApiField { name: string; type?: string; required?: boolean }
export interface ApiRequestEvidence {
  location: ApiRequestLocation;
  name?: string;
  type?: string;
  required?: boolean;
  fields?: ApiField[];
  media?: string;
  line?: number;
}
export interface ApiResponseEvidence {
  method: string;
  status?: string;
  type?: string;
  fields?: ApiField[];
  media?: string;
  line?: number;
}
export interface ApiHandlerEvidence {
  id: string;
  request: ApiRequestEvidence[];
  responses: ApiResponseEvidence[];
}
export interface ApiRouter { id: string; kind: "app" | "router" }
export type ApiRouterRef = { id: string } | { source: string; name: string };
export interface ApiMount { parent: ApiRouter; child: ApiRouterRef; prefix: string; line: number }
export interface ApiRouteRegistration { method: HttpMethod; pattern?: string; router: ApiRouter }
export interface ApiRouteFacts {
  handlers: ApiHandlerEvidence[];
  mounts: ApiMount[];
  exports: { name: string; router: ApiRouterRef }[];
}
export interface ResolvedApiRoute extends ApiRouteRegistration {
  handlers: { label: string; id?: string }[];
}

// Explicit, ordinary path templates only. Exclude query/fragment, URLs,
// control chars, embedded regex and high-entropy opaque path segments.
// Unknown/redacted paths remain registered candidates, never fabricated URLs.
export function safeApiPattern(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 512 || !value.startsWith("/") ||
      value.startsWith("//") || !/^\/[A-Za-z0-9_./:{}*~-]*$/.test(value) ||
      value.split("/").some(s => s === ".." || s === "." || /[A-Za-z0-9_-]{40,}/.test(s))) return;
  return value;
}

export function safeApiName(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z_$][\w$.-]{0,79}$/.test(value) ? value : undefined;
}
