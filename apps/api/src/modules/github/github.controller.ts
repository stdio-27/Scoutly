import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import {
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from "@nestjs/swagger";
import { z } from "zod";
import { type AuthRequest, RequireRoles } from "../auth/auth-http";
import type { Student } from "../profiles/profiles.service";
import { GitHubImportService } from "./github-import.service";

function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new BadRequestException("Invalid GitHub import request");
  return result.data;
}
const student = (request: AuthRequest) => request.identity as Student;

@ApiTags("GitHub import")
@RequireRoles("student")
@Controller("me/github")
export class GitHubController {
  constructor(private readonly imports: GitHubImportService) {}

  @Get()
  @ApiOkResponse({
    schema: {
      type: "object",
      required: ["login"],
      properties: { login: { type: "string", nullable: true } },
    },
  })
  status(@Req() request: AuthRequest) {
    return this.imports.status(request.db!, student(request));
  }

  @Post("connect")
  @ApiCreatedResponse({
    schema: {
      type: "object",
      required: ["url"],
      properties: { url: { type: "string", format: "uri" } },
    },
  })
  connect(@Req() request: AuthRequest) {
    return this.imports.connect(student(request));
  }

  @Post("callback")
  @ApiCreatedResponse({
    schema: {
      type: "object",
      required: ["login"],
      properties: { login: { type: "string" } },
    },
  })
  @ApiBody({
    schema: {
      type: "object",
      required: ["code", "state"],
      properties: { code: { type: "string" }, state: { type: "string" } },
    },
  })
  callback(@Req() request: AuthRequest, @Body() body: unknown) {
    const { code, state } = parse(
      z.strictObject({
        code: z.string().min(1).max(256),
        state: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      }),
      body,
    );
    return this.imports.callback(request.db!, student(request), code, state);
  }

  @Post("imports")
  @ApiCreatedResponse({
    schema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string" } },
    },
  })
  @ApiBody({
    schema: {
      type: "object",
      required: ["selected", "includeDefault"],
      properties: {
        selected: { type: "array", items: { type: "string" } },
        includeDefault: { type: "boolean" },
      },
    },
  })
  enqueue(@Req() request: AuthRequest, @Body() body: unknown) {
    const { selected, includeDefault } = parse(
      z.strictObject({
        selected: z.array(z.string().regex(/^\d{1,16}$/)).max(100),
        includeDefault: z.boolean(),
      }),
      body,
    );
    if (!selected.length && !includeDefault)
      throw new BadRequestException("Select a repository to import");
    return this.imports.enqueue(
      request.db!,
      student(request),
      selected,
      includeDefault,
    );
  }

  @Get("imports/:id")
  @ApiOkResponse({
    schema: {
      type: "object",
      required: ["state", "imported", "skipped"],
      properties: {
        state: { type: "string" },
        imported: { type: "integer" },
        skipped: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "name", "fork", "archived"],
            properties: {
              id: { type: "string" },
              name: { type: "string" },
              fork: { type: "boolean" },
              archived: { type: "boolean" },
            },
          },
        },
      },
    },
  })
  job(@Req() request: AuthRequest, @Param("id") id: string) {
    return this.imports.jobStatus(
      student(request),
      parse(z.string().regex(/^\d{1,20}$/), id),
    );
  }

  @Delete()
  @ApiBody({
    schema: {
      type: "object",
      required: ["deleteDrafts"],
      properties: { deleteDrafts: { type: "boolean" } },
    },
  })
  disconnect(@Req() request: AuthRequest, @Body() body: unknown) {
    const { deleteDrafts } = parse(
      z.strictObject({ deleteDrafts: z.boolean() }),
      body,
    );
    return this.imports.disconnect(request.db!, student(request), deleteDrafts);
  }
}
