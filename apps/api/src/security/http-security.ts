import { Injectable, type NestMiddleware } from "@nestjs/common";
import { loadConfig } from "../config";

type Request = {
  method: string;
  headers: Record<string, string | string[] | undefined>;
};
type Response = {
  setHeader(name: string, value: string): void;
  status(code: number): Response;
  end(): void;
};

const methods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const corsHeaders = ["content-type"];

@Injectable()
export class HttpSecurityMiddleware implements NestMiddleware {
  private readonly config = loadConfig();

  use(request: Request, response: Response, next: () => void) {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=()",
    );
    response.setHeader(
      "Content-Security-Policy",
      "frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    );
    if (this.config.NODE_ENV === "production")
      response.setHeader("Strict-Transport-Security", "max-age=31536000");

    const {
      origin,
      "access-control-request-method": method,
      "access-control-request-headers": headers,
    } = request.headers;
    response.setHeader(
      "Vary",
      "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
    );
    if (origin === this.config.AUTH_ORIGIN) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Access-Control-Allow-Credentials", "true");
      response.setHeader(
        "Access-Control-Expose-Headers",
        "Retry-After, Content-Disposition, X-Request-Id, X-Next-Cursor",
      );
    }
    if (
      request.method === "OPTIONS" &&
      (origin !== undefined || method !== undefined)
    ) {
      const requestedHeaders =
        typeof headers === "string"
          ? headers.split(",").map((value) => value.trim().toLowerCase())
          : [];
      if (
        origin !== this.config.AUTH_ORIGIN ||
        typeof method !== "string" ||
        !methods.includes(method) ||
        Array.isArray(headers) ||
        requestedHeaders.some((value) => !corsHeaders.includes(value))
      ) {
        response.status(403).end();
        return;
      }
      response.setHeader("Access-Control-Allow-Methods", methods.join(", "));
      response.setHeader(
        "Access-Control-Allow-Headers",
        corsHeaders.join(", "),
      );
      response.setHeader("Access-Control-Max-Age", "600");
      response.status(204).end();
      return;
    }
    next();
  }
}
