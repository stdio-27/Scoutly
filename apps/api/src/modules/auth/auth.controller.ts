import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  Patch,
  Post,
  Put,
  Req,
  Res,
  UnauthorizedException,
} from "@nestjs/common";
import { ApiBody, ApiOkResponse, ApiProperty, ApiTags } from "@nestjs/swagger";
import { z, type ZodType } from "zod";
import { loadConfig } from "../../config";
import {
  policyConsentInput,
  requestOtpInput,
  verifyOtpInput,
} from "./auth-input";
import {
  type AuthRequest,
  AllowPendingPolicies,
  cookieOptions,
  getClientIp,
  Public,
  readCookie,
  refreshCookie,
  accessCookie,
  RequireRoles,
} from "./auth-http";
import { AuthService } from "./auth.service";

class RequestOtpBody {
  @ApiProperty({ format: "email" }) email!: string;
  @ApiProperty({ enum: ["login", "student", "recruiter"] }) intent!: string;
  @ApiProperty({
    enum: [true],
    required: false,
    description: "Required for student and recruiter sign-up.",
  })
  ageConfirmed?: true;
}

class PolicyVersionsBody {
  @ApiProperty() terms!: string;
  @ApiProperty() privacy!: string;
}

class PublicPolicyBody extends PolicyVersionsBody {
  @ApiProperty({ format: "email" }) grievanceEmail!: string;
}

class VerifyOtpBody {
  @ApiProperty({ enum: [true] }) acceptPolicies!: true;
  @ApiProperty({ format: "email" }) email!: string;
  @ApiProperty({ pattern: "^\\d{6}$" }) code!: string;
  @ApiProperty({ type: () => PolicyVersionsBody, required: false })
  policyVersions?: PolicyVersionsBody;
}

class PolicyStatusBody {
  @ApiProperty({ type: PolicyVersionsBody }) versions!: PolicyVersionsBody;
  @ApiProperty() required!: boolean;
}

class AcceptPoliciesBody {
  @ApiProperty({ enum: [true] }) acceptPolicies!: true;
  @ApiProperty({ type: PolicyVersionsBody })
  policyVersions!: PolicyVersionsBody;
}

class VerifyDataRightsBody {
  @ApiProperty({ format: "email" }) email!: string;
  @ApiProperty({ pattern: "^\\d{6}$" }) code!: string;
}

class DepartmentBody {
  @ApiProperty({ minLength: 1, maxLength: 100 }) department!: string;
}

class SessionDetails {
  @ApiProperty({
    enum: ["student", "recruiter", "college_admin", "platform_admin"],
  })
  role!: string;
  @ApiProperty() collegeEmailVerified!: boolean;
  @ApiProperty({ type: String, nullable: true }) department!: string | null;
  @ApiProperty({ type: String, nullable: true }) departmentSuggestion!:
    string | null;
}

interface CookieResponse {
  cookie(
    name: string,
    value: string,
    options: typeof cookieOptions & { maxAge: number },
  ): void;
  clearCookie(name: string, options: typeof cookieOptions): void;
}

function validate<T>(schema: ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new BadRequestException("Invalid request data");
  return parsed.data;
}

function setSession(
  response: CookieResponse,
  tokens: {
    accessToken: string;
    accessTtl: number;
    refreshToken: string;
    refreshTtl: number;
  },
) {
  response.cookie(accessCookie, tokens.accessToken, {
    ...cookieOptions,
    maxAge: tokens.accessTtl * 1000,
  });
  response.cookie(refreshCookie, tokens.refreshToken, {
    ...cookieOptions,
    maxAge: tokens.refreshTtl * 1000,
  });
}

@ApiTags("Authentication")
@Controller("auth")
export class AuthController {
  private readonly config = loadConfig();
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post("request")
  @HttpCode(202)
  @ApiBody({ type: RequestOtpBody })
  async request(@Body() body: unknown, @Req() request: AuthRequest) {
    const input = validate(requestOtpInput, body);
    await this.auth.request(
      input.email,
      getClientIp(request, this.config.AUTH_PROXY_SECRET),
      input.intent,
      input.intent !== "login" && input.ageConfirmed,
    );
  }

  @Public()
  @Post("verify")
  @HttpCode(204)
  @ApiBody({ type: VerifyOtpBody })
  async verify(
    @Body() body: unknown,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    const input = validate(verifyOtpInput, body);
    setSession(
      response,
      await this.auth.verify(input.email, input.code, input.policyVersions),
    );
  }

  @Public()
  @Post("verify-for-data-rights")
  @HttpCode(204)
  @ApiBody({ type: VerifyDataRightsBody })
  async verifyForDataRights(
    @Body() body: unknown,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    const input = validate(
      verifyOtpInput.pick({ email: true, code: true }),
      body,
    );
    setSession(
      response,
      await this.auth.verifyForDataRights(input.email, input.code),
    );
  }

  @Public()
  @Post("refresh")
  @HttpCode(204)
  async refresh(
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    const result = await this.auth.refresh(
      readCookie(request, refreshCookie) ?? "",
    );
    if (result.status === "grace")
      throw new ConflictException("Session refresh in progress");
    if (result.status === "invalid") throw new UnauthorizedException();
    setSession(response, result.tokens);
  }

  @Public()
  @Post("logout")
  @HttpCode(204)
  async logout(
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    await this.auth.logout(readCookie(request, refreshCookie));
    response.clearCookie(accessCookie, cookieOptions);
    response.clearCookie(refreshCookie, cookieOptions);
  }

  @Public()
  @Get("policies")
  @Header("Cache-Control", "no-store")
  @ApiOkResponse({ type: PublicPolicyBody })
  policies() {
    return {
      ...this.auth.policyVersions(),
      grievanceEmail: this.config.PRIVACY_GRIEVANCE_EMAIL,
    };
  }

  @AllowPendingPolicies()
  @Get("consent")
  @Header("Cache-Control", "no-store")
  @ApiOkResponse({ type: PolicyStatusBody })
  consent(@Req() request: AuthRequest) {
    return this.auth.policyStatus(request.db!, request.identity!);
  }

  @AllowPendingPolicies()
  @Put("consent")
  @HttpCode(204)
  @ApiBody({ type: AcceptPoliciesBody })
  async acceptPolicies(@Req() request: AuthRequest, @Body() body: unknown) {
    const input = validate(policyConsentInput, body);
    await this.auth.acceptPolicies(
      request.db!,
      request.identity!,
      input.policyVersions,
    );
  }

  @AllowPendingPolicies()
  @Get("me")
  @ApiOkResponse({ type: SessionDetails })
  me(@Req() request: AuthRequest) {
    return this.auth.sessionDetails(request.db!, request.identity!);
  }

  @RequireRoles("student")
  @Patch("department")
  @HttpCode(204)
  @ApiBody({ type: DepartmentBody })
  async department(@Req() request: AuthRequest, @Body() body: unknown) {
    const input = validate(
      z.object({ department: z.string().trim().min(1).max(100) }),
      body,
    );
    await this.auth.confirmDepartment(
      request.db!,
      request.identity!,
      input.department,
    );
  }
}
