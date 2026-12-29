import type { ApiConfig } from '../infrastructure/config.js'
import { products } from './catalog.js'
import { billingMode } from './environment.js'
import { billingRetryKey } from './retrySecrets.js'

export function stripeSettings(config: ApiConfig) {
  const billing = billingMode(config)
  const mode = billing === 'owner-test' ? 'test' : billing
  const { STRIPE_SECRET_KEY: secretKey, STRIPE_WEBHOOK_SECRET: webhookSecret,
    STRIPE_SUCCESS_URL: successUrl, STRIPE_CANCEL_URL: cancelUrl } = process.env
  if (mode && secretKey?.startsWith(`sk_${mode}_`) && webhookSecret && successUrl && cancelUrl)
    return { secretKey, webhookSecret, successUrl, cancelUrl, ...(mode === 'test' ? { testMode: true } : {}) }
}

export function playSettings(config: ApiConfig) {
  const mode = billingMode(config)
  const encryptionKey = billingRetryKey()
  const { GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL: clientEmail, GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY: privateKey } = process.env
  if (!mode || mode === 'owner-test' || !clientEmail || !privateKey || !encryptionKey) return
  return { encryptionKey, play: { clientEmail, privateKey, ...(mode === 'test' ? { testMode: true } : {}) } }
}

export function playNotificationSettings(config: ApiConfig) {
  const settings = playSettings(config)
  const { GOOGLE_PLAY_RTDN_AUDIENCE: audience, GOOGLE_PLAY_RTDN_EMAIL: pushEmail } = process.env
  if (settings && audience && pushEmail) return { ...settings.play, audience, pushEmail }
}

export function billingActive(): boolean {
  return process.env.TRACKFORGE_ENABLED === 'true' && products.length > 0
}
