import {
  ApiPagination,
  paginated,
  type PageQuery,
  type PageResponse,
} from "../../http-pagination";
import {
  BadRequestException,
  Controller,
  Get,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { ApiOkResponse, ApiQuery, ApiTags } from "@nestjs/swagger";
import { type AuthRequest, RequireRoles } from "../auth/auth-http";
import { parseDiscoveryQuery } from "./discovery-input";
import { DiscoveryService } from "./discovery.service";

const college = {
  type: "object" as const,
  required: ["id", "name"],
  properties: {
    id: { type: "string", format: "uuid" },
    name: { type: "string" },
  },
};
const card = {
  type: "object" as const,
  required: [
    "handle",
    "headline",
    "department",
    "graduationYear",
    "college",
    "skills",
    "projects",
  ],
  properties: {
    handle: { type: "string" },
    headline: { type: "string" },
    department: { type: "string", nullable: true },
    graduationYear: { type: "integer", nullable: true },
    college,
    skills: { type: "array", items: { type: "string" } },
    projects: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "title", "description"],
        properties: {
          id: { type: "string", format: "uuid" },
          title: { type: "string" },
          description: { type: "string" },
        },
      },
    },
  },
};

@ApiTags("Discovery")
@RequireRoles("recruiter")
@Controller("discovery")
export class DiscoveryController {
  constructor(private readonly discovery: DiscoveryService) {}

  @Get("students")
  @ApiQuery({ name: "q", required: false, type: String })
  @ApiQuery({
    name: "skills",
    required: false,
    type: [String],
    description: "Repeat this parameter for each skill.",
  })
  @ApiQuery({ name: "skillMode", required: false, enum: ["all", "any"] })
  @ApiQuery({ name: "graduationYear", required: false, type: Number })
  @ApiQuery({ name: "department", required: false, type: String })
  @ApiQuery({ name: "college", required: false, type: String })
  @ApiQuery({ name: "hasProjects", required: false, type: Boolean })
  @ApiQuery({ name: "cursor", required: false, type: String })
  @ApiQuery({ name: "limit", required: false, type: Number })
  @ApiOkResponse({
    schema: {
      type: "object",
      required: ["items", "nextCursor"],
      properties: {
        items: { type: "array", items: card },
        nextCursor: { type: "string", nullable: true },
      },
    },
  })
  students(
    @Req() request: AuthRequest,
    @Query() params: unknown,
    @Res({ passthrough: true })
    response: { setHeader(name: string, value: string): void },
  ) {
    let input;
    try {
      input = parseDiscoveryQuery(params);
    } catch {
      throw new BadRequestException("Invalid search filters or cursor");
    }
    return this.discovery.search(
      request.db!,
      request.identity!.userId,
      input,
      (seconds) => response.setHeader("Retry-After", String(seconds)),
    );
  }

  @Get("colleges")
  @ApiPagination()
  @ApiOkResponse({ schema: { type: "array", items: college } })
  colleges(
    @Req() request: AuthRequest,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: PageResponse,
  ) {
    return paginated("discovery-colleges", query, res, (page) =>
      this.discovery.options(request.db!, request.identity!.userId, page),
    );
  }
}
