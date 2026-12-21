import { GAME_NAME } from '../../../../src/domain/gameBrand.js'
import { MailtrapClient } from 'mailtrap'

export interface EmailMessage {
  readonly to: string
  readonly subject: string
  readonly text: string
}

/** Resolves when the delivery provider accepts the message. Rejects on failure. */
export interface EmailSender {
  send(message: EmailMessage): Promise<void>
}

export interface MailtrapEmailConfig {
  readonly apiToken: string
  readonly fromEmail: string
}

/** Deliberately excludes provider responses, credentials and message contents. */
export class EmailDeliveryError extends Error {
  constructor() {
    super('Email delivery unavailable.')
    this.name = 'EmailDeliveryError'
  }
}

function validConfig(config: MailtrapEmailConfig): boolean {
  return Boolean(config.apiToken && !/\s/.test(config.apiToken) &&
    config.fromEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.fromEmail))
}

export function readMailtrapEmailConfig(env: NodeJS.ProcessEnv = process.env): MailtrapEmailConfig {
  const config = {
    apiToken: env.TRACKFORGE_MAILTRAP_API_TOKEN ?? '',
    fromEmail: env.TRACKFORGE_OTP_FROM_EMAIL ?? '',
  }
  if (!validConfig(config)) throw new EmailDeliveryError()
  return config
}

export class MailtrapEmailSender implements EmailSender {
  private readonly client: Pick<MailtrapClient, 'send'>

  constructor(private readonly config: MailtrapEmailConfig, client?: Pick<MailtrapClient, 'send'>) {
    if (!validConfig(config)) throw new EmailDeliveryError()
    this.client = client ?? new MailtrapClient({ token: config.apiToken })
  }

  async send(message: EmailMessage): Promise<void> {
    try {
      const response = await this.client.send({
        from: { email: this.config.fromEmail, name: GAME_NAME },
        to: [{ email: message.to }],
        subject: message.subject,
        text: message.text,
      })
      if (response.success !== true) throw new EmailDeliveryError()
    } catch {
      throw new EmailDeliveryError()
    }
  }
}
