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
  Param,
  Post,
  Put,
  Req,
  Query,
  Res,
} from "@nestjs/common";
import {
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiParam,
  type ApiResponseSchemaHost,
  ApiTags,
} from "@nestjs/swagger";
import { z } from "zod";
import { type AuthRequest, RequireRoles } from "../auth/auth-http";
import { openingInput, statuses } from "./opening-input";
import { OpeningsService } from "./openings.service";
import { ContactWorkflowService } from "../contacts/contact-workflow.service";
import type { ContactIdentity } from "../contacts/contacts.service";

const shape = openingInput.extend({ id: z.uuid(), status: z.enum(statuses) });
function schema(value: z.ZodType, io: "input" | "output" = "output") {
  return z.toJSONSchema(value, {
    io,
    target: "openapi-3.0",
  }) as ApiResponseSchemaHost["schema"];
}
function parse<T>(validator: z.ZodType<T>, data: unknown) {
  const value = validator.safeParse(data);
  if (!value.success) {
    const issue = value.error.issues[0];
    throw new BadRequestException(
      (issue.path.length ? issue.path.join(".") + " — " : "") + issue.message,
    );
  }
  return value.data;
}
const uuid = z.uuid();

@ApiTags("Openings")
@Controller()
export class OpeningsController {
  constructor(
    private readonly openings: OpeningsService,
    private readonly contactWorkflow: ContactWorkflowService,
  ) {}

  @RequireRoles("student")
  @Get("openings")
  @ApiPagination()
  @ApiOkResponse({ schema: schema(z.array(shape)) })
  studentList(
    @Req() req: AuthRequest,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: PageResponse,
  ) {
    return paginated("student-openings", query, res, (page) =>
      this.openings.list(req.db!, page),
    );
  }

  @RequireRoles("student")
  @Get("openings/:id")
  @ApiOkResponse({ schema: schema(shape) })
  studentDetail(@Req() req: AuthRequest, @Param("id") id: string) {
    return this.openings.get(req.db!, parse(uuid, id));
  }

  @RequireRoles("recruiter")
  @Get("recruiter/openings")
  @ApiPagination()
  @ApiOkResponse({ schema: schema(z.array(shape)) })
  recruiterList(
    @Req() req: AuthRequest,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: PageResponse,
  ) {
    return paginated("recruiter-openings", query, res, (page) =>
      this.openings.list(req.db!, page, req.identity!.userId),
    );
  }

  @RequireRoles("recruiter")
  @Get("recruiter/openings/:id")
  @ApiOkResponse({ schema: schema(shape) })
  recruiterDetail(@Req() req: AuthRequest, @Param("id") id: string) {
    return this.openings.get(req.db!, parse(uuid, id), req.identity!.userId);
  }

  @RequireRoles("recruiter")
  @Post("recruiter/openings")
  @ApiBody({ schema: schema(openingInput, "input") })
  @ApiCreatedResponse({ schema: schema(shape) })
  create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.openings.save(
      req.db!,
      req.identity!.userId,
      parse(openingInput, body),
    );
  }

  @RequireRoles("recruiter")
  @Put("recruiter/openings/:id")
  @ApiBody({ schema: schema(openingInput, "input") })
  @ApiOkResponse({ schema: schema(shape) })
  update(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.openings.save(
      req.db!,
      req.identity!.userId,
      parse(openingInput, body),
      parse(uuid, id),
    );
  }

  @RequireRoles("recruiter")
  @Post("recruiter/openings/:id/:action")
  @HttpCode(200)
  @ApiParam({ name: "action", enum: ["publish", "pause", "close", "fill"] })
  @ApiOkResponse({ schema: schema(shape) })
  transition(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Param("action") action: string,
  ) {
    return this.contactWorkflow.transitionOpening(
      req.db!,
      req.identity as ContactIdentity,
      parse(uuid, id),
      parse(z.enum(["publish", "pause", "close", "fill"]), action),
    );
  }

  @RequireRoles("recruiter")
  @Delete("recruiter/openings/:id")
  @HttpCode(204)
  delete(@Req() req: AuthRequest, @Param("id") id: string) {
    return this.openings.remove(req.db!, req.identity!.userId, parse(uuid, id));
  }
}
