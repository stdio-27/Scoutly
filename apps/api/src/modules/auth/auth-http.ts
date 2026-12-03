import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import {
  type CallHandler,
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  type NestInterceptor,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { from, lastValueFrom } from "rxjs";
import { loadConfig } from "../../config";
import { DatabaseService } from "../../database/database.service";
import type { RequestContext } from "../../database/request-context";
import type { Prisma } from "../../generated/prisma/client";
import { AuthService } from "./auth.service";
import { RouteLimits } from "../../security/route-limits";

const PUBLIC = Symbol("public_route");
const ROLES = Symbol("required_roles");
const ALLOW_PENDING_POLICIES = Symbol("allow_pending_policies");
export const Public = () => SetMetadata(PUBLIC, true);
export const AllowPendingPolicies = () =>
  SetMetadata(ALLOW_PENDING_POLICIES, true);
export const RequireRoles = (...roles: RequestContext["role"][]) =>
  SetMetadata(ROLES, roles);

export const accessCookie = "__Host-scoutly-access";
export const refreshCookie = "__Host-scoutly-refresh";
export const cookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
};

export interface AuthRequest {
  method: string;
  path?: string;
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  socket: { remoteAddress?: string };
  identity?: RequestContext;
  db?: Prisma.TransactionClient;
}

export function readCookie(request: AuthRequest, name: string) {
  const header = request.headers.cookie;
  if (typeof header !== "string") return undefined;
  return header
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(name + "="))
    ?.slice(name.length + 1);
}

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly config = loadConfig();

  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
    private readonly limits: RouteLimits,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    if (
      !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
      request.headers.origin !== this.config.AUTH_ORIGIN
    ) {
      throw new ForbiddenException("Invalid request origin");
    }
    const targets = [context.getHandler(), context.getClass()];
    const response = context
      .switchToHttp()
      .getResponse<{ setHeader(name: string, value: string): void }>();
    const limit = (actor: string) =>
      this.limits.enforce(
        request.path ?? "",
        request.method,
        actor,
        (seconds) => response.setHeader("Retry-After", String(seconds)),
      );
    const anonymous = () =>
      "ip:" + getClientIp(request, this.config.AUTH_PROXY_SECRET);
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) {
      await limit(anonymous());
      return true;
    }
    const identity = await this.auth
      .authenticate(readCookie(request, accessCookie))
      .catch(async (error: unknown) => {
        if (error instanceof UnauthorizedException) await limit(anonymous());
        throw error;
      });
    await limit("account:" + identity.userId);
    const roles = this.reflector.getAllAndOverride<RequestContext["role"][]>(
      ROLES,
      targets,
    );
    if (roles && !roles.includes(identity.role)) throw new ForbiddenException();
    request.identity = identity;
    return true;
  }
}

@Injectable()
export class TenancyInterceptor implements NestInterceptor {
  constructor(
    private readonly database: DatabaseService,
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    if (!request.identity) return next.handle();
    const identity = request.identity;
    return from(
      this.database.withRequestTransaction(identity, async (tx) => {
        const allowPending =
          this.reflector.getAllAndOverride<boolean>(ALLOW_PENDING_POLICIES, [
            context.getHandler(),
            context.getClass(),
          ]) ?? false;
        const access = await this.auth.requestAccess(
          tx,
          identity,
          allowPending,
        );
        if (!access) throw new UnauthorizedException();
        if (!access.allowed)
          throw new ForbiddenException(
            "Current policy acceptance is required.",
          );
        request.db = tx;
        try {
          return await lastValueFrom(next.handle());
        } finally {
          delete request.db;
        }
      }),
    );
  }
}

export function getClientIp(
  request: AuthRequest,
  proxySecret: string | undefined,
) {
  const ip = request.headers["x-scoutly-client-ip"];
  const signature = request.headers["x-scoutly-client-signature"];
  if (
    proxySecret &&
    typeof ip === "string" &&
    isIP(ip) &&
    typeof signature === "string" &&
    /^[a-f0-9]{64}$/.test(signature)
  ) {
    const expected = createHmac("sha256", proxySecret).update(ip).digest();
    if (timingSafeEqual(expected, Buffer.from(signature, "hex"))) return ip;
  }
  return request.ip ?? request.socket.remoteAddress ?? "unknown";
}
