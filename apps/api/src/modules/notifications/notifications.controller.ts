import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
} from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { notificationReason } from "../../events/contact-events";
import { httpSchema, parseHttp } from "../../http-schema";
import { type AuthRequest, RequireRoles } from "../auth/auth-http";
import { NotificationsService } from "./notifications.service";

const preferences = z.strictObject({ emailEnabled: z.boolean() });
const inbox = z.object({
  unread: z.number().int(),
  items: z.array(
    z.object({
      id: z.uuid(),
      subjectId: z.uuid(),
      reason: notificationReason,
      createdAt: z.iso.datetime(),
      readAt: z.iso.datetime().nullable(),
      message: z.string(),
      href: z.string(),
    }),
  ),
});

@ApiTags("Notifications")
@RequireRoles("student", "recruiter")
@Controller("me/notifications")
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOkResponse({ schema: httpSchema(inbox) })
  list(@Req() req: AuthRequest) {
    return this.notifications.inbox(req.db!);
  }

  @Get("preferences")
  @ApiOkResponse({ schema: httpSchema(preferences) })
  preferences(@Req() req: AuthRequest) {
    return this.notifications.preferences(req.db!, req.identity!);
  }

  @Put("preferences")
  @ApiBody({ schema: httpSchema(preferences, "input") })
  @ApiOkResponse({ schema: httpSchema(preferences) })
  setPreferences(@Req() req: AuthRequest, @Body() input: unknown) {
    return this.notifications.setPreferences(
      req.db!,
      req.identity!,
      parseHttp(preferences, input).emailEnabled,
    );
  }

  @Post(":id/read")
  @HttpCode(204)
  markRead(@Req() req: AuthRequest, @Param("id") id: string) {
    return this.notifications.markRead(req.db!, parseHttp(z.uuid(), id));
  }
}
