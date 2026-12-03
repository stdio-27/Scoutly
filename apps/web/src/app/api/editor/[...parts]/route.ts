import { apiBase } from "../../../../lib/auth-server";

const projectId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const methods: Record<string, string[]> = {
  profile: ["GET", "PUT"],
  projects: ["GET", "POST"],
  project: ["GET", "PUT", "DELETE"],
  skills: ["GET"],
};

async function forward(
  request: Request,
  { params }: { params: Promise<{ parts: string[] }> },
) {
  const { parts } = await params;
  const [section, id, third, fourth, fifth] = parts;
  const github =
    section === "github" &&
    ((parts.length === 1 && ["GET", "DELETE"].includes(request.method)) ||
      (parts.length === 2 &&
        ["connect", "callback", "imports"].includes(id) &&
        request.method === "POST") ||
      (parts.length === 3 &&
        id === "imports" &&
        /^\d{1,20}$/.test(third) &&
        request.method === "GET"));
  const upload =
    section === "projects" &&
    projectId.test(id ?? "") &&
    third === "uploads" &&
    request.method === "POST" &&
    (parts.length === 3 ||
      (parts.length === 5 && projectId.test(fourth) && fifth === "complete"));
  const target =
    parts.length === 1
      ? section
      : parts.length === 2 && section === "projects" && projectId.test(id)
        ? "project"
        : "";
  if (
    !github &&
    !upload &&
    (!Object.hasOwn(methods, target) ||
      !methods[target].includes(request.method))
  )
    return new Response(null, { status: 404 });

  const endpoint = target === "skills" ? "/skills" : "/me/" + parts.join("/");
  const url = new URL(endpoint, apiBase());
  if (target === "skills")
    url.searchParams.set("q", new URL(request.url).searchParams.get("q") ?? "");

  const headers = new Headers();
  for (const name of ["cookie", "origin", "content-type"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  try {
    const upstream = await fetch(url, {
      method: request.method,
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
      body: ["POST", "PUT", "DELETE"].includes(request.method)
        ? await request.text()
        : undefined,
    });
    const responseHeaders = new Headers({ "Cache-Control": "no-store" });
    for (const name of ["X-Request-Id", "Retry-After"]) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }
    const contentType = upstream.headers.get("content-type");
    if (contentType) responseHeaders.set("content-type", contentType);
    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch {
    return Response.json(
      { message: "Profile service is unavailable" },
      { status: 503 },
    );
  }
}

export { forward as GET, forward as POST, forward as PUT, forward as DELETE };
