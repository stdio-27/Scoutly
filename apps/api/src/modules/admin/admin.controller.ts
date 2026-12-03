import {
  ApiPagination,
  paginated,
  type PageQuery,
  type PageResponse,
} from "../../http-pagination";
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { ApiBody, ApiQuery, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { type AuthRequest, RequireRoles } from "../auth/auth-http";
import { AdminService } from "./admin.service";

function input<T>(schema: z.ZodType<T>, value: unknown) {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new BadRequestException("Check the supplied fields and try again");
  return parsed.data;
}

const uuid = z.uuid();
export const reviewInput = z.strictObject({
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().trim().min(1).max(1000),
});
const domain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
export const collegeInput = z.strictObject({
  name: z.string().trim().min(1).max(160),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,59}$/),
  emailDomains: z.array(domain).min(1).max(20),
});
const actor = (req: AuthRequest) => req.identity!.userId;

@ApiTags("Platform administration")
@RequireRoles("platform_admin")
@Controller("admin")
export class AdminController {
  constructor(private readonly admin: AdminService) {}
  @Get("recruiters")
  @ApiPagination()
  queue(
    @Req() req: AuthRequest,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: PageResponse,
  ) {
    return paginated("recruiter-moderation", query, res, (page) =>
      this.admin.queue(req.db!, page),
    );
  }
  @Post("recruiters/:id/review")
  @ApiBody({
    schema: {
      type: "object",
      required: ["decision", "reason"],
      properties: {
        decision: { type: "string", enum: ["approved", "rejected"] },
        reason: { type: "string", maxLength: 1000 },
      },
    },
  })
  review(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const value = input(reviewInput, body);
    return this.admin.review(
      req.db!,
      actor(req),
      input(uuid, id),
      value.decision,
      value.reason,
    );
  }
  @Get("colleges")
  @ApiPagination()
  colleges(
    @Req() req: AuthRequest,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: PageResponse,
  ) {
    return paginated("admin-colleges", query, res, (page) =>
      this.admin.colleges(req.db!, page),
    );
  }
  @Post("colleges")
  @ApiBody({
    schema: {
      type: "object",
      required: ["name", "slug", "emailDomains"],
      properties: {
        name: { type: "string" },
        slug: { type: "string" },
        emailDomains: { type: "array", items: { type: "string" } },
      },
    },
  })
  create(@Req() req: AuthRequest, @Body() body: unknown) {
    const data = input(collegeInput, body);
    return this.admin.createCollege(req.db!, actor(req), {
      ...data,
      emailDomains: [...new Set(data.emailDomains)],
    });
  }
  @Post("colleges/:id/discovery")
  @ApiBody({
    schema: {
      type: "object",
      required: ["optedIn"],
      properties: { optedIn: { type: "boolean" } },
    },
  })
  discovery(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const { optedIn } = input(z.strictObject({ optedIn: z.boolean() }), body);
    return this.admin.setDiscovery(
      req.db!,
      actor(req),
      input(uuid, id),
      optedIn,
    );
  }

  @Post("colleges/:id/invitations")
  @ApiBody({
    schema: {
      type: "object",
      required: ["email"],
      properties: { email: { type: "string", format: "email" } },
    },
  })
  invite(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const { email } = input(
      z.strictObject({
        email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
      }),
      body,
    );
    return this.admin.invite(req.db!, actor(req), input(uuid, id), email);
  }
  @Get("users")
  @ApiQuery({ name: "q", required: false })
  users(@Req() req: AuthRequest, @Query("q") query?: string) {
    return this.admin.users(
      req.db!,
      input(z.string().trim().max(254).default(""), query),
    );
  }
  @Post("users/:id/suspend")
  suspend(@Req() req: AuthRequest, @Param("id") id: string) {
    return this.admin.suspend(req.db!, actor(req), input(uuid, id));
  }
}
