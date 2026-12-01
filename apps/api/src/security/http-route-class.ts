export function routeClass(path: string, method: string) {
  path = path.toLowerCase();
  if (path === "/health" || path === "/health/") return null;
  if (path.startsWith("/auth/")) return "auth";
  if (path.startsWith("/me/privacy/")) return "privacy";
  if (/^\/me\/projects\/[^/]+\/uploads(?:\/|$)/.test(path)) return "uploads";
  return method === "GET" || method === "HEAD" ? "reads" : "writes";
}
