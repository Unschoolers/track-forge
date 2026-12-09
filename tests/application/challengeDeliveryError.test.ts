import { expect, it, vi } from 'vitest'
import { CloudHttpTransport } from '@/application/progression/cloudHttp'
import { challengeDeliveryMessage, readChallengeRejection } from '@/application/progression/challengeDeliveryError'
import { CHALLENGE_SEND_LIMIT_MESSAGE, CHALLENGE_RECEIVE_LIMIT_MESSAGE } from '@/domain/progression/trackChallenge'

it.each([CHALLENGE_SEND_LIMIT_MESSAGE, CHALLENGE_RECEIVE_LIMIT_MESSAGE])('preserves the exact daily quota rejection: %s', async message => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ error: message }, { status: 429 }))
  const transport = new CloudHttpTransport('https://game.example/api', fetcher)
  const delivery = transport.send('inbox/challenges', { method: 'POST' }, response => response.json(), [], readChallengeRejection)
  await expect(delivery.catch(challengeDeliveryMessage)).resolves.toBe(message)
  expect(fetcher).toHaveBeenCalledOnce()
  expect(transport.diagnostics().recent[0]).toMatchObject({ status: 429, category: 'throttled' })
  expect(JSON.stringify(transport.diagnostics())).not.toContain(message)
})

it('does not display arbitrary server error bodies', async () => {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json({ error: 'private implementation details' }, { status: 429 }))
  const transport = new CloudHttpTransport('https://game.example/api', fetcher)
  await expect(transport.send('inbox/challenges', { method: 'POST' }, response => response.json(), [], readChallengeRejection)
    .catch(challengeDeliveryMessage)).resolves.toBe('Too many requests. Try again later.')
})
