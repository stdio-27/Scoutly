import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import { createTransport } from "nodemailer";
import { loadConfig } from "../../config";

export abstract class MailService {
  abstract sendAdministrativeEmail(
    email: string,
    subject: string,
    text: string,
    signIn: string,
    auditId: string,
  ): Promise<void>;
  abstract sendSignInCode(email: string, code: string): Promise<void>;
}

@Injectable()
export class SmtpMailService extends MailService implements OnModuleDestroy {
  private readonly config = loadConfig();
  private readonly transport = createTransport({
    host: this.config.SMTP_HOST,
    port: this.config.SMTP_PORT,
    secure: this.config.SMTP_TLS,
    ...(this.config.SMTP_USER && this.config.SMTP_PASSWORD
      ? {
          auth: {
            user: this.config.SMTP_USER,
            pass: this.config.SMTP_PASSWORD,
          },
        }
      : {}),
    connectionTimeout: 3000,
    greetingTimeout: 3000,
    socketTimeout: 5000,
  });

  async sendSignInCode(email: string, code: string) {
    await this.transport.sendMail({
      from: this.config.MAIL_FROM,
      to: email,
      subject: "Your Scoutly sign-in code",
      text:
        "Your Scoutly sign-in code is " + code + ". It expires in 10 minutes.",
    });
  }

  async sendAdministrativeEmail(
    email: string,
    subject: string,
    text: string,
    signIn: string,
    auditId: string,
  ) {
    await this.transport.sendMail({
      from: this.config.MAIL_FROM,
      to: email,
      subject,
      text: text + "\n\n" + signIn,
      messageId: "<" + auditId + "@scoutly.invalid>",
    });
  }

  onModuleDestroy() {
    this.transport.close();
  }
}
