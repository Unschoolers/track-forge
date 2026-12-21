import type { MailtrapClient, SendResponse } from 'mailtrap'
import { describe, expect, it, vi } from 'vitest'
import { EmailDeliveryError, MailtrapEmailSender, readMailtrapEmailConfig } from '../../src/auth/emailSender.js'

const config = { apiToken: 'test-token', fromEmail: 'login@example.com' }
const message = { to: 'player@example.com', subject: 'Sign in', text: 'Code: 123456' }

describe('Mailtrap email delivery', () => {
  it('reads only the configured server settings and rejects missing or malformed values', () => {
    expect(readMailtrapEmailConfig({
      TRACKFORGE_MAILTRAP_API_TOKEN: config.apiToken,
      TRACKFORGE_OTP_FROM_EMAIL: config.fromEmail,
    })).toEqual(config)
    for (const env of [
      {},
      { TRACKFORGE_MAILTRAP_API_TOKEN: 'bad token', TRACKFORGE_OTP_FROM_EMAIL: config.fromEmail },
      { TRACKFORGE_MAILTRAP_API_TOKEN: config.apiToken, TRACKFORGE_OTP_FROM_EMAIL: 'invalid' },
    ]) expect(() => readMailtrapEmailConfig(env)).toThrow(EmailDeliveryError)
    expect(() => new MailtrapEmailSender({ ...config, apiToken: '' })).toThrow(EmailDeliveryError)
  })

  it('sends a transactional plain-text message through the SDK', async () => {
    const send = vi.fn<MailtrapClient['send']>().mockResolvedValueOnce({ success: true, message_ids: ['id'] })
    await new MailtrapEmailSender(config, { send }).send(message)
    expect(send).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith({
      from: { email: config.fromEmail, name: 'Track Forge' },
      to: [{ email: message.to }],
      subject: message.subject,
      text: message.text,
    })
  })

  it('rejects an unsuccessful provider response without exposing its contents', async () => {
    // The SDK declares successful responses only, but the provider may return a failure.
    const failure = { success: false, errors: ['test-token 123456'] } as unknown as SendResponse
    const send = vi.fn<MailtrapClient['send']>().mockResolvedValueOnce(failure)
    await expect(new MailtrapEmailSender(config, { send }).send(message))
      .rejects.toEqual(new EmailDeliveryError())
  })

  it.each([new Error('test-token 123456'), new DOMException('test-token 123456', 'TimeoutError')])(
    'reports provider failures without exposing credentials or codes', async error => {
      const send = vi.fn<MailtrapClient['send']>().mockRejectedValueOnce(error)
      const result = new MailtrapEmailSender(config, { send }).send(message)
      await expect(result).rejects.toEqual(new EmailDeliveryError())
      await expect(result).rejects.not.toHaveProperty('cause')
      expect(send).toHaveBeenCalledTimes(1)
    },
  )
})
