import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Req,
} from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { httpSchema, parseHttp } from "../../http-schema";
import { type AuthRequest, RequireRoles } from "../auth/auth-http";
import { disposition, reportEntry, reportInput } from "./safety-contract";
import { SafetyService } from "./safety.service";

@ApiTags("Safety")
@Controller()
export class SafetyController {
  constructor(private readonly safety: SafetyService) {}

  @RequireRoles("student")
  @Post("me/safety/blocks/:contactId")
  @HttpCode(204)
  block(@Req() req: AuthRequest, @Param("contactId") id: string) {
    return this.safety.block(req.db!, req.identity!, parseHttp(z.uuid(), id));
  }

  @Post("me/safety/reports")
  @HttpCode(204)
  @ApiBody({ schema: httpSchema(reportInput, "input") })
  report(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.safety.report(
      req.db!,
      req.identity!,
      parseHttp(reportInput, body),
    );
  }

  @RequireRoles("platform_admin")
  @Get("admin/moderation")
  @Header("Cache-Control", "no-store")
  @ApiOkResponse({ schema: httpSchema(z.array(reportEntry)) })
  queue(@Req() req: AuthRequest) {
    return this.safety.queue(req.db!);
  }

  @RequireRoles("platform_admin")
  @Patch("admin/moderation/:id")
  @HttpCode(204)
  @ApiBody({ schema: httpSchema(disposition, "input") })
  resolve(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.safety.resolve(
      req.db!,
      req.identity!,
      parseHttp(z.uuid(), id),
      parseHttp(disposition, body),
    );
  }
}
