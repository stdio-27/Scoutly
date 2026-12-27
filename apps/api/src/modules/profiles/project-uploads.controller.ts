import {
  BadRequestException,
  Body,
  Controller,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import {
  ApiBody,
  ApiCreatedResponse,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger";
import { z } from "zod";
import { type AuthRequest, RequireRoles } from "../auth/auth-http";
import { maxUploadBytes, mimeTypes } from "./project-storage";
import { ProjectUploadsService } from "./project-uploads.service";
import type { Student } from "./profiles.service";

const imageInput = z.strictObject({
  mimeType: z.enum(mimeTypes),
  byteSize: z.number().int().min(1).max(maxUploadBytes),
});
const ids = z.object({ projectId: z.uuid(), id: z.uuid().optional() });

@ApiTags("Project images")
@RequireRoles("student")
@ApiParam({ name: "projectId", schema: { type: "string", format: "uuid" } })
@Controller("me/projects/:projectId/uploads")
export class ProjectUploadsController {
  constructor(private readonly uploads: ProjectUploadsService) {}

  @Post()
  @ApiCreatedResponse({
    schema: {
      type: "object",
      required: ["id", "url"],
      properties: {
        id: { type: "string", format: "uuid" },
        url: { type: "string", format: "uri" },
      },
    },
  })
  @ApiBody({
    schema: {
      type: "object",
      required: ["mimeType", "byteSize"],
      additionalProperties: false,
      properties: {
        mimeType: { type: "string", enum: [...mimeTypes] },
        byteSize: { type: "integer", minimum: 1, maximum: maxUploadBytes },
      },
    },
  })
  reserve(
    @Req() request: AuthRequest,
    @Param() params: unknown,
    @Body() body: unknown,
  ) {
    const route = ids.safeParse(params);
    const input = imageInput.safeParse(body);
    if (!route.success || !input.success)
      throw new BadRequestException("Invalid project image request");
    return this.uploads.reserve(
      request.db!,
      request.identity as Student,
      route.data.projectId,
      input.data.mimeType,
      input.data.byteSize,
    );
  }

  @Post(":id/complete")
  @ApiParam({ name: "id", schema: { type: "string", format: "uuid" } })
  @ApiCreatedResponse({
    schema: {
      type: "object",
      required: ["url"],
      properties: { url: { type: "string", format: "uri" } },
    },
  })
  complete(@Req() request: AuthRequest, @Param() params: unknown) {
    const route = ids.safeParse(params);
    if (!route.success || !route.data.id)
      throw new BadRequestException("Invalid upload");
    return this.uploads.complete(
      request.db!,
      request.identity as Student,
      route.data.projectId,
      route.data.id,
    );
  }
}
