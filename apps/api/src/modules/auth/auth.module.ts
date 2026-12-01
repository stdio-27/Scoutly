import { Module } from "@nestjs/common";
import { APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { DatabaseModule } from "../../database/database.module";
import { ProfilesModule } from "../profiles/profiles.module";
import { AuthController } from "./auth.controller";
import { AuthGuard, TenancyInterceptor } from "./auth-http";
import { AuthStore } from "./auth-store";
import { RouteLimits } from "../../security/route-limits";
import { AuthService } from "./auth.service";
import { MailService, SmtpMailService } from "./mail.service";

@Module({
  imports: [DatabaseModule, ProfilesModule],
  controllers: [AuthController],
  exports: [AuthService, MailService],
  providers: [
    AuthService,
    AuthStore,
    RouteLimits,
    { provide: MailService, useClass: SmtpMailService },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: TenancyInterceptor },
  ],
})
export class AuthModule {}
