import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Put,
  Req,
} from "@nestjs/common";
import { ApiBody, ApiTags } from "@nestjs/swagger";
import { z } from "zod";
import { type AuthRequest, RequireRoles } from "../auth/auth-http";
import { handle } from "../profiles/profile-input";
import { RecruitersService } from "./recruiters.service";

const submission = z.union([
  z.strictObject({
    name: z.string().trim().min(1).max(120),
    hiringFor: z.string().trim().min(1).max(1000),
    website: z
      .string()
      .trim()
      .max(2048)
      .pipe(z.url({ protocol: /^https?$/ })),
  }),
  z.strictObject({ joinOrganizationId: z.uuid() }),
]);

@ApiTags("Recruiters")
@RequireRoles("recruiter")
@Controller("recruiter")
export class RecruitersController {
  constructor(private readonly recruiters: RecruitersService) {}

  @Get("onboarding")
  onboarding(@Req() request: AuthRequest) {
    return this.recruiters.onboarding(request.db!, request.identity!.userId);
  }

  @Put("onboarding")
  @ApiBody({
    schema: {
      oneOf: [
        {
          type: "object",
          required: ["name", "website", "hiringFor"],
          properties: {
            name: { type: "string" },
            website: { type: "string", format: "uri" },
            hiringFor: { type: "string" },
          },
        },
        {
          type: "object",
          required: ["joinOrganizationId"],
          properties: {
            joinOrganizationId: { type: "string", format: "uuid" },
          },
        },
      ],
    },
  })
  submit(@Req() request: AuthRequest, @Body() body: unknown) {
    const result = submission.safeParse(body);
    if (!result.success)
      throw new BadRequestException(
        "Enter the company name, website and hiring details",
      );
    return this.recruiters.submit(
      request.db!,
      request.identity!.userId,
      result.data,
    );
  }

  @Get("students/:handle")
  student(@Req() request: AuthRequest, @Param("handle") value: string) {
    const result = handle.safeParse(value);
    if (!result.success)
      throw new BadRequestException("Invalid profile handle");
    return this.recruiters.visibleStudent(
      request.db!,
      request.identity!.userId,
      result.data,
    );
  }
}
