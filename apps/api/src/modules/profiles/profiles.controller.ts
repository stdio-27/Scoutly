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
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import {
  ApiBody,
  ApiOkResponse,
  ApiParam,
  ApiQuery,
  ApiTags,
  type ApiResponseSchemaHost,
} from "@nestjs/swagger";
import { z } from "zod";
import { DatabaseService } from "../../database/database.service";
import { type AuthRequest, Public, RequireRoles } from "../auth/auth-http";
import { handle, profileInput, projectInput } from "./profile-input";
import { ProfilesService, type Student } from "./profiles.service";

const profileResponse = profileInput.extend({
  handle: z.string(),
  completeness: z.number(),
});
const projectResponse = projectInput.extend({
  id: z.uuid(),
  images: z.array(z.string()),
  source: z.enum(["manual", "github"]),
  suggestedSkills: z.array(z.string()),
});
const publicResponse = profileInput.omit({ visibility: true }).extend({
  projects: z.array(
    projectResponse.omit({ status: true, source: true, suggestedSkills: true }),
  ),
});

function schema(value: z.ZodType) {
  return z.toJSONSchema(value, {
    io: "input",
    target: "openapi-3.0",
    unrepresentable: "any",
  }) as ApiResponseSchemaHost["schema"];
}

function parse<T>(validator: z.ZodType<T>, value: unknown) {
  const parsed = validator.safeParse(value);
  if (!parsed.success)
    throw new BadRequestException("Check the supplied fields and try again");
  return parsed.data;
}

function student(request: AuthRequest): Student {
  return request.identity as Student;
}

@ApiTags("Profiles and projects")
@Controller()
export class ProfilesController {
  constructor(
    private readonly profiles: ProfilesService,
    private readonly database: DatabaseService,
  ) {}

  @RequireRoles("student")
  @Get("me/profile")
  @ApiOkResponse({ schema: schema(profileResponse) })
  profile(@Req() request: AuthRequest) {
    return this.profiles.getProfile(request.db!, student(request));
  }

  @RequireRoles("student")
  @Put("me/profile")
  @ApiBody({ schema: schema(profileInput) })
  @ApiOkResponse({ schema: schema(profileResponse) })
  saveProfile(@Req() request: AuthRequest, @Body() input: unknown) {
    return this.profiles.saveProfile(
      request.db!,
      student(request),
      parse(profileInput, input),
    );
  }

  @RequireRoles("student")
  @Get("me/projects")
  @ApiPagination()
  @ApiOkResponse({ schema: schema(z.array(projectResponse)) })
  projects(
    @Req() request: AuthRequest,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: PageResponse,
  ) {
    return paginated("student-projects", query, res, (page) =>
      this.profiles.listProjects(request.db!, student(request), page),
    );
  }

  @RequireRoles("student")
  @Get("me/projects/:id")
  @ApiOkResponse({ schema: schema(projectResponse) })
  project(@Req() request: AuthRequest, @Param("id") id: string) {
    return this.profiles.getProject(
      request.db!,
      student(request),
      parse(z.uuid(), id),
    );
  }

  @RequireRoles("student")
  @Post("me/projects")
  @HttpCode(200)
  @ApiBody({ schema: schema(projectInput) })
  @ApiOkResponse({ schema: schema(projectResponse) })
  createProject(@Req() request: AuthRequest, @Body() input: unknown) {
    return this.profiles.saveProject(
      request.db!,
      student(request),
      parse(projectInput, input),
    );
  }

  @RequireRoles("student")
  @Put("me/projects/:id")
  @ApiBody({ schema: schema(projectInput) })
  @ApiOkResponse({ schema: schema(projectResponse) })
  updateProject(
    @Req() request: AuthRequest,
    @Param("id") id: string,
    @Body() input: unknown,
  ) {
    return this.profiles.saveProject(
      request.db!,
      student(request),
      parse(projectInput, input),
      parse(z.uuid(), id),
    );
  }

  @RequireRoles("student")
  @Delete("me/projects/:id")
  @HttpCode(204)
  deleteProject(@Req() request: AuthRequest, @Param("id") id: string) {
    return this.profiles.deleteProject(
      request.db!,
      student(request),
      parse(z.uuid(), id),
    );
  }

  @Get("skills")
  @ApiQuery({ name: "q", required: false })
  @ApiOkResponse({
    schema: schema(z.array(z.object({ name: z.string(), slug: z.string() }))),
  })
  skills(@Req() request: AuthRequest, @Query("q") query?: string) {
    const value = parse(z.string().trim().max(40).default(""), query);
    return value ? this.profiles.findSkills(request.db!, value) : [];
  }

  @Public()
  @Get("profiles/:handle")
  @ApiParam({ name: "handle" })
  @ApiOkResponse({ schema: schema(publicResponse) })
  publicProfile(@Param("handle") value: string) {
    const parsed = handle.safeParse(value);
    if (!parsed.success) throw new NotFoundException("Profile not found");
    return this.database.withRequestTransaction(null, (tx) =>
      this.profiles.publicProfile(tx, parsed.data),
    );
  }
}
