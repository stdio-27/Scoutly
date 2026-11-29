import { Module } from "@nestjs/common";
import { ContactEventBus } from "./contact-events";

@Module({ providers: [ContactEventBus], exports: [ContactEventBus] })
export class EventsModule {}
