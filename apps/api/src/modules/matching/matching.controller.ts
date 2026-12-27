import {
  ApiPagination,
  Page,
  type PageQuery,
  type PageResponse,
} from "../../http-pagination";
import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import {
  ApiOkResponse,
  ApiQuery,
  type ApiResponseSchemaHost,
  ApiTags,
} from "@nestjs/swagger";
import { z } from "zod";
import { type AuthRequest, RequireRoles } from "../auth/auth-http";
import { MatchingService } from "./matching.service";
import {
  rankingSchema,
  rankQuery,
  studentMatchSchema,
  studentMatchesSchema,
} from "./matching-contract";

function schema(value: z.ZodType) {
  return z.toJSONSchema(value, {
    target: "openapi-3.0",
  }) as ApiResponseSchemaHost["schema"];
}
function parse<T>(validator: z.ZodType<T>, data: unknown) {
  const value = validator.safeParse(data);
  if (!value.success)
    throw new BadRequestException(value.error.issues[0].message);
  return value.data;
}
const uuid = z.uuid();

@ApiTags("Matching")
@Controller()
export class MatchingController {
  constructor(private readonly matching: MatchingService) {}

  @RequireRoles("student")
  @Get("matches/openings")
  @ApiPagination()
  @ApiQuery({ name: "includeOpening", required: false, type: Boolean })
  @ApiOkResponse({ schema: schema(studentMatchesSchema) })
  async list(
    @Req() req: AuthRequest,
    @Query() query: PageQuery & { includeOpening?: unknown },
    @Res({ passthrough: true }) res: PageResponse,
  ) {
    const page = new Page("student-match-list", { limit: query.limit });
    const includeOpening =
      parse(z.literal("true").optional(), query.includeOpening) === "true";
    const result = await this.matching.studentMatches(
      req.db!,
      req.identity!.userId,
      page,
      query.cursor,
      includeOpening,
    );
    if (result.next) res.setHeader("X-Next-Cursor", result.next);
    return result.items;
  }

  @RequireRoles("student")
  @Get("openings/:id/match")
  @ApiOkResponse({ schema: schema(studentMatchSchema) })
  student(@Req() req: AuthRequest, @Param("id") id: string) {
    return this.matching.studentMatch(
      req.db!,
      req.identity!.userId,
      parse(uuid, id),
    );
  }

  @RequireRoles("recruiter")
  @Get("recruiter/openings/:id/matches")
  @ApiQuery({ name: "cursor", required: false, type: String })
  @ApiQuery({ name: "limit", required: false, type: Number })
  @ApiOkResponse({ schema: schema(rankingSchema) })
  ranking(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    return this.matching.ranking(
      req.db!,
      req.identity!.userId,
      parse(uuid, id),
      parse(rankQuery, query),
    );
  }
}
