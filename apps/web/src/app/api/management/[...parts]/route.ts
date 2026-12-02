import { apiBase } from "../../../../lib/auth-server";

const rules = [
  { path: /^me\/safety\/reports$/, methods: ["POST"] },
  { path: /^me\/safety\/blocks\/[0-9a-f-]{36}$/, methods: ["POST"] },
  { path: /^admin\/moderation\/[0-9a-f-]{36}$/, methods: ["PATCH"] },
  { path: /^me\/privacy\/deletion$/, methods: ["POST"] },
  { path: /^me\/privacy\/export$/, methods: ["GET"] },
  { path: /^discovery\/students$/, methods: ["GET"] },
  { path: /^recruiter\/onboarding$/, methods: ["GET", "PUT"] },
  { path: /^recruiter\/openings$/, methods: ["GET", "POST"] },
  {
    path: /^recruiter\/openings\/[0-9a-f-]{36}$/,
    methods: ["GET", "PUT", "DELETE"],
  },
  {
    path: /^recruiter\/openings\/[0-9a-f-]{36}\/(publish|pause|close|fill)$/,
    methods: ["POST"],
  },
  { path: /^openings\/[0-9a-f-]{36}\/applications$/, methods: ["POST"] },
  { path: /^me\/applications\/[0-9a-f-]{36}\/withdraw$/, methods: ["POST"] },
  { path: /^me\/contacts\/preferences$/, methods: ["PUT"] },
  {
    path: /^me\/contacts\/(student-outreach|recruiter-outreach)$/,
    methods: ["POST"],
  },
  {
    path: /^me\/contacts\/[0-9a-f-]{36}\/(decision|reveal)$/,
    methods: ["POST"],
  },
  { path: /^me\/contacts\/[0-9a-f-]{36}\/consent$/, methods: ["PUT"] },
  {
    path: /^me\/contacts\/saved-students\/[a-z0-9_-]{1,100}$/,
    methods: ["PUT", "DELETE"],
  },
  { path: /^me\/notifications\/preferences$/, methods: ["PUT"] },
  { path: /^me\/notifications\/[0-9a-f-]{36}\/read$/, methods: ["POST"] },
  {
    path: /^recruiter\/openings\/[0-9a-f-]{36}\/applications\/[0-9a-f-]{36}\/review$/,
    methods: ["POST"],
  },
  { path: /^admin\/(recruiters|colleges|users)$/, methods: ["GET"] },
  { path: /^admin\/colleges$/, methods: ["POST"] },
  {
    path: /^admin\/(recruiters\/[0-9a-f-]{36}\/review|colleges\/[0-9a-f-]{36}\/(invitations|discovery)|users\/[0-9a-f-]{36}\/suspend)$/,
    methods: ["POST"],
  },
];

async function forward(
  request: Request,
  { params }: { params: Promise<{ parts: string[] }> },
) {
  const path = (await params).parts.join("/");
  if (
    !rules.some(
      (rule) => rule.methods.includes(request.method) && rule.path.test(path),
    )
  )
    return new Response(null, { status: 404 });
  const target = new URL("/" + path, apiBase());
  if (path === "admin/users")
    target.searchParams.set(
      "q",
      new URL(request.url).searchParams.get("q") ?? "",
    );
  if (
    ["discovery/students", "me/privacy/export", "recruiter/openings"].includes(
      path,
    )
  )
    target.search = new URL(request.url).search;
  const requestHeaders = new Headers();
  for (const name of ["cookie", "origin", "content-type"]) {
    const value = request.headers.get(name);
    if (value) requestHeaders.set(name, value);
  }
  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers: requestHeaders,
      cache: "no-store",
      body:
        request.method === "GET" || request.method === "DELETE"
          ? undefined
          : await request.text(),
      signal: AbortSignal.timeout(10000),
    });
    const headers = new Headers({ "cache-control": "no-store" });
    const requestId = upstream.headers.get("x-request-id");
    if (requestId) headers.set("x-request-id", requestId);
    const mime = upstream.headers.get("content-type");
    if (mime) headers.set("content-type", mime);
    const nextCursor = upstream.headers.get("x-next-cursor");
    if (nextCursor) headers.set("x-next-cursor", nextCursor);
    if (path === "me/privacy/export") {
      const disposition = upstream.headers.get("content-disposition");
      if (disposition) headers.set("content-disposition", disposition);
    }
    if (path === "me/privacy/deletion")
      for (const cookie of upstream.headers.getSetCookie())
        headers.append("set-cookie", cookie);
    const retryAfter = upstream.headers.get("retry-after");
    if (retryAfter) headers.set("retry-after", retryAfter);
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    return Response.json(
      { message: "The service is temporarily unavailable." },
      { status: 503 },
    );
  }
}

export {
  forward as GET,
  forward as POST,
  forward as PUT,
  forward as DELETE,
  forward as PATCH,
};
