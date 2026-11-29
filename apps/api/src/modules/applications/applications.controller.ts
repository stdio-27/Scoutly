import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import {
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  type ApiResponseSchemaHost,
  ApiTags,
} from "@nestjs/swagger";
import { z } from "zod";
import { type AuthRequest, RequireRoles } from "../auth/auth-http";
import {
  applicationOptions,
  actionResult,
  recruiterApplications,
  reviewInput,
  studentApplication,
  submitInput,
} from "./application-contract";
import { ApplicationsService } from "./applications.service";
import { ContactWorkflowService } from "../contacts/contact-workflow.service";
import type { ContactIdentity } from "../contacts/contacts.service";

function schema(value: z.ZodType, io: "input" | "output" = "output") {
  return z.toJSONSchema(value, {
    io,
    target: "openapi-3.0",
  }) as ApiResponseSchemaHost["schema"];
}
function parse<T>(validator: z.ZodType<T>, value: unknown) {
  const result = validator.safeParse(value);
  if (!result.success)
    throw new BadRequestException(result.error.issues[0].message);
  return result.data;
}
const uuid = z.uuid();

@ApiTags("Applications")
@Controller()
export class ApplicationsController {
  constructor(
    private readonly applications: ApplicationsService,
    private readonly contactWorkflow: ContactWorkflowService,
  ) {}

  @RequireRoles("student")
  @Get("openings/:id/application-options")
  @ApiOkResponse({ schema: schema(applicationOptions) })
  options(@Req() req: AuthRequest, @Param("id") id: string) {
    return this.applications.options(
      req.db!,
      req.identity!.userId,
      parse(uuid, id),
    );
  }

  @RequireRoles("student")
  @Post("openings/:id/applications")
  @ApiBody({ schema: schema(submitInput, "input") })
  @ApiCreatedResponse({ schema: schema(actionResult) })
  submit(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.contactWorkflow.submit(
      req.db!,
      req.identity as ContactIdentity,
      parse(uuid, id),
      parse(submitInput, body),
    );
  }

  @RequireRoles("student")
  @Get("me/applications")
  @ApiOkResponse({ schema: schema(z.array(studentApplication)) })
  mine(@Req() req: AuthRequest) {
    return this.contactWorkflow.mine(req.db!);
  }

  @RequireRoles("student")
  @Post("me/applications/:id/withdraw")
  @HttpCode(200)
  @ApiOkResponse({ schema: schema(actionResult) })
  withdraw(@Req() req: AuthRequest, @Param("id") id: string) {
    return this.contactWorkflow.withdraw(
      req.db!,
      req.identity as ContactIdentity,
      parse(uuid, id),
    );
  }

  @RequireRoles("recruiter")
  @Get("recruiter/openings/:id/applications")
  @ApiOkResponse({ schema: schema(recruiterApplications) })
  recruiterList(@Req() req: AuthRequest, @Param("id") id: string) {
    return this.applications.recruiterList(
      req.db!,
      req.identity!.userId,
      parse(uuid, id),
    );
  }

  @RequireRoles("recruiter")
  @Post("recruiter/openings/:id/applications/:applicationId/review")
  @HttpCode(200)
  @ApiBody({ schema: schema(reviewInput, "input") })
  @ApiOkResponse({ schema: schema(actionResult) })
  review(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Param("applicationId") applicationId: string,
    @Body() body: unknown,
  ) {
    return this.contactWorkflow.review(
      req.db!,
      req.identity as ContactIdentity,
      parse(uuid, id),
      parse(uuid, applicationId),
      parse(reviewInput, body),
    );
  }
}
