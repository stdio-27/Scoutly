import { Public } from "./modules/auth/auth-http";
import { Controller, Get } from "@nestjs/common";
import { ApiOkResponse, ApiProperty } from "@nestjs/swagger";

class HealthResponse {
  @ApiProperty({ enum: ["ok"] })
  readonly status = "ok";
}

@Public()
@Controller("health")
export class HealthController {
  @Get()
  @ApiOkResponse({ type: HealthResponse })
  health(): HealthResponse {
    return new HealthResponse();
  }
}
