import { vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'

export function cloudIdentity() {
  return {
    requestCredential: vi.fn(async () => 'google-id-token'),
    clearCredentialState: vi.fn(async () => undefined),
  }
}

export function emptyCloudAccount(userId = '1001'): Response {
  return new Response(JSON.stringify({ userId, progress: null }), { status: 200 })
}

export async function connectCloudProgress(respond: typeof fetch = async () => emptyCloudAccount()) {
  const transport = vi.fn<typeof fetch>(respond)
  const client = new CloudProgressClient('https://game.example/api', cloudIdentity(), transport)
  await client.signIn()
  return { client, transport }
}
