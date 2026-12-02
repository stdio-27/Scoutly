import {
  ApiPagination,
  paginated,
  type PageQuery,
  type PageResponse,
} from "../../http-pagination";
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  Query,
  Res,
} from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { httpSchema, parseHttp } from "../../http-schema";
import { type AuthRequest, RequireRoles } from "../auth/auth-http";
import {
  activity,
  contactConsent,
  contactDecision,
  preferenceInput,
  preferenceView,
  recruiterOutreach,
  requestView,
  revealedContact,
  savedStudent,
  studentOutreach,
} from "./contact-contract";
import { ContactWorkflowService } from "./contact-workflow.service";
import { ContactsService, type ContactIdentity } from "./contacts.service";

const uuid = z.uuid();
const handle = recruiterOutreach.shape.handle;
const identity = (req: AuthRequest) => req.identity as ContactIdentity;

@ApiTags("Contacts")
@RequireRoles("student", "recruiter")
@Controller("me/contacts")
export class ContactsController {
  constructor(
    private readonly contacts: ContactsService,
    private readonly workflow: ContactWorkflowService,
  ) {}

  @Get()
  @ApiPagination()
  @ApiOkResponse({ schema: httpSchema(z.array(requestView)) })
  list(
    @Req() req: AuthRequest,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: PageResponse,
  ) {
    return paginated("contacts", query, res, (page) =>
      this.contacts.list(req.db!, identity(req).role, page),
    );
  }

  @Get("preferences")
  @Header("Cache-Control", "no-store")
  @ApiOkResponse({ schema: httpSchema(preferenceView) })
  preferences(@Req() req: AuthRequest) {
    return this.contacts.preferences(req.db!, identity(req));
  }

  @Put("preferences")
  @Header("Cache-Control", "no-store")
  @ApiBody({ schema: httpSchema(preferenceInput, "input") })
  @ApiOkResponse({ schema: httpSchema(preferenceView) })
  setPreferences(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.contacts.setPreferences(
      req.db!,
      identity(req),
      parseHttp(preferenceInput, body),
    );
  }

  @RequireRoles("student")
  @Get("activity")
  @ApiPagination()
  @ApiOkResponse({ schema: httpSchema(z.array(activity)) })
  activity(
    @Req() req: AuthRequest,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: PageResponse,
  ) {
    return paginated("contact-activity", query, res, (page) =>
      this.contacts.activity(req.db!, page),
    );
  }

  @RequireRoles("student")
  @Post("student-outreach")
  @HttpCode(200)
  @ApiBody({ schema: httpSchema(studentOutreach, "input") })
  @ApiOkResponse({ schema: httpSchema(requestView) })
  studentOutreach(@Req() req: AuthRequest, @Body() body: unknown) {
    const input = parseHttp(studentOutreach, body);
    return this.workflow.studentOutreach(
      req.db!,
      identity(req),
      input.openingId,
      input.message,
    );
  }

  @RequireRoles("recruiter")
  @Post("recruiter-outreach")
  @HttpCode(200)
  @ApiBody({ schema: httpSchema(recruiterOutreach, "input") })
  @ApiOkResponse({ schema: httpSchema(requestView) })
  async recruiterOutreach(@Req() req: AuthRequest, @Body() body: unknown) {
    const input = parseHttp(recruiterOutreach, body);
    const row = await this.contacts.recruiterOutreach(
      req.db!,
      identity(req).userId,
      input.handle,
      input.message,
    );
    return this.contacts.view(row, "recruiter");
  }

  @Post(":id/decision")
  @HttpCode(200)
  @ApiBody({ schema: httpSchema(contactDecision, "input") })
  @ApiOkResponse({ schema: httpSchema(requestView) })
  decide(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.workflow.decide(
      req.db!,
      identity(req),
      parseHttp(uuid, id),
      parseHttp(contactDecision, body),
    );
  }

  @Put(":id/consent")
  @ApiBody({ schema: httpSchema(contactConsent, "input") })
  @ApiOkResponse({ schema: httpSchema(requestView) })
  consent(
    @Req() req: AuthRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.workflow.consent(
      req.db!,
      identity(req),
      parseHttp(uuid, id),
      parseHttp(contactConsent, body).consent,
    );
  }

  @Post(":id/reveal")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOkResponse({
    schema: httpSchema(revealedContact),
    headers: {
      "Cache-Control": { schema: { type: "string", example: "no-store" } },
    },
  })
  reveal(@Req() req: AuthRequest, @Param("id") id: string) {
    return this.contacts.reveal(req.db!, parseHttp(uuid, id), identity(req));
  }

  @RequireRoles("recruiter")
  @Get("saved-students")
  @ApiPagination()
  @ApiOkResponse({ schema: httpSchema(z.array(savedStudent)) })
  saved(
    @Req() req: AuthRequest,
    @Query() query: PageQuery,
    @Res({ passthrough: true }) res: PageResponse,
  ) {
    return paginated("saved-students", query, res, (page) =>
      this.contacts.savedStudents(req.db!, identity(req).userId, page),
    );
  }

  @RequireRoles("recruiter")
  @Put("saved-students/:handle")
  @ApiOkResponse({ schema: httpSchema(savedStudent) })
  save(@Req() req: AuthRequest, @Param("handle") value: string) {
    return this.contacts.saveStudent(
      req.db!,
      identity(req).userId,
      parseHttp(handle, value),
    );
  }

  @RequireRoles("recruiter")
  @Delete("saved-students/:handle")
  @HttpCode(204)
  remove(@Req() req: AuthRequest, @Param("handle") value: string) {
    return this.contacts.removeStudent(
      req.db!,
      identity(req).userId,
      parseHttp(handle, value),
    );
  }
}
