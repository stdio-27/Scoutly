import { randomUUID } from "node:crypto";
import { Injectable, type NestMiddleware } from "@nestjs/common";
import { currentTelemetry, withRequestId } from "./telemetry";

type Request = { method: string; path: string };
type Response = {
  setHeader(name: string, value: string): void;
  once(event: "finish", callback: () => void): void;
  statusCode: number;
};

@Injectable()
export class HttpTelemetryMiddleware implements NestMiddleware {
  use(request: Request, response: Response, next: () => void) {
    const requestId = randomUUID();
    response.setHeader("X-Request-Id", requestId);
    const start = performance.now();
    response.once("finish", () => {
      currentTelemetry()?.http(
        requestId,
        request.method,
        request.path,
        response.statusCode,
        performance.now() - start,
      );
    });
    withRequestId(requestId, next);
  }
}
