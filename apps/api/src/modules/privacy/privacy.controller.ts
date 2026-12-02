import { ApiPagination, type PageQuery } from "../../http-pagination";
import { ExportPages } from "./export-pages";
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import {
  ApiAcceptedResponse,
  ApiBody,
  ApiOkResponse,
  ApiTags,
} from "@nestjs/swagger";
import { z } from "zod";
import { httpSchema, parseHttp } from "../../http-schema";
import {
  accessCookie,
  AllowPendingPolicies,
  cookieOptions,
  refreshCookie,
  type AuthRequest,
} from "../auth/auth-http";
import { PrivacyService } from "./privacy.service";

const confirmation = z.strictObject({ confirm: z.literal("DELETE") });

@ApiTags("Data rights")
@AllowPendingPolicies()
@Controller("me/privacy")
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Get("export")
  @ApiPagination()
  @Header("Cache-Control", "no-store")
  @Header("Content-Disposition", 'attachment; filename="scoutly-data.json"')
  @ApiOkResponse({ schema: { type: "object", additionalProperties: true } })
  export(@Req() req: AuthRequest, @Query() query: PageQuery) {
    return this.privacy.export(
      req.db!,
      req.identity!,
      new ExportPages(req.identity!.userId, query),
    );
  }

  @Post("deletion")
  @Header("Cache-Control", "no-store")
  @HttpCode(202)
  @ApiBody({ schema: httpSchema(confirmation, "input") })
  @ApiAcceptedResponse({
    schema: httpSchema(z.object({ purgeAt: z.iso.datetime() })),
  })
  async delete(
    @Req() req: AuthRequest,
    @Body() body: unknown,
    @Res({ passthrough: true })
    response: {
      clearCookie(name: string, options: typeof cookieOptions): void;
    },
  ) {
    parseHttp(confirmation, body);
    const result = await this.privacy.requestDeletion(req.db!, req.identity!);
    response.clearCookie(accessCookie, cookieOptions);
    response.clearCookie(refreshCookie, cookieOptions);
    return result;
  }
}
