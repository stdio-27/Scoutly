import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { apiBase } from "../../../../lib/auth-server";

const allowed = new Map([
  ["request", "POST"],
  ["verify", "POST"],
  ["verify-for-data-rights", "POST"],
  ["refresh", "POST"],
  ["logout", "POST"],
  ["me", "GET"],
  ["department", "PATCH"],
  ["policies", "GET"],
]);

const envFile = resolve(process.cwd(), "../../.env");
const fileEnv = existsSync(envFile)
  ? parseEnv(readFileSync(envFile, "utf8"))
  : {};

async function forward(
  request: Request,
  { params }: { params: Promise<{ operation: string }> },
) {
  const { operation } = await params;
  if (
    allowed.get(operation) !== request.method &&
    !(operation === "consent" && ["GET", "PUT"].includes(request.method))
  )
    return new Response(null, { status: 404 });

  const headers = new Headers();
  for (const name of ["cookie", "origin", "content-type"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  const ipHeader =
    process.env.AUTH_CLIENT_IP_HEADER ?? fileEnv.AUTH_CLIENT_IP_HEADER;
  const proxySecret =
    process.env.AUTH_PROXY_SECRET ?? fileEnv.AUTH_PROXY_SECRET;
  const clientIp = ipHeader ? request.headers.get(ipHeader) : null;
  if (clientIp && isIP(clientIp) && proxySecret) {
    headers.set("x-scoutly-client-ip", clientIp);
    headers.set(
      "x-scoutly-client-signature",
      createHmac("sha256", proxySecret).update(clientIp).digest("hex"),
    );
  }

  try {
    const upstream = await fetch(new URL("/auth/" + operation, apiBase()), {
      method: request.method,
      headers,
      body:
        operation === "request" ||
        operation === "verify" ||
        operation === "verify-for-data-rights" ||
        operation === "department" ||
        (operation === "consent" && request.method === "PUT")
          ? await request.text()
          : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });
    const response = new Headers({ "Cache-Control": "no-store" });
    for (const name of ["X-Request-Id", "Retry-After"]) {
      const value = upstream.headers.get(name);
      if (value) response.set(name, value);
    }
    const contentType = upstream.headers.get("content-type");
    if (contentType) response.set("content-type", contentType);
    for (const cookie of upstream.headers.getSetCookie())
      response.append("set-cookie", cookie);
    return new Response(upstream.body, {
      status: upstream.status,
      headers: response,
    });
  } catch {
    return Response.json(
      { message: "Authentication service is unavailable" },
      { status: 503 },
    );
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT };
