import { decodeRankedReceipt, decodeRankedSession, encodeRankedProof, rankedRequest, type RankedRaceRequest, type RankedRaceTicket, type RankedRaceReceipt } from './rankedRaceTransport'
import type { ReplayControl } from '@/domain/race/replayContract'
import type { CloudAccountAccess } from './cloudAccountAccess'

/** Ranked and owned-ghost proofs share the same account-scoped ticket lifecycle. */
export class CloudRankedClient {
  constructor(private readonly access: CloudAccountAccess) {}

  issueRankedRace(input: RankedRaceRequest, signal?: AbortSignal): Promise<RankedRaceTicket> {
    return this.issueProofSession(input, false, signal)
  }

  issueOwnedGhostRace(input: RankedRaceRequest, signal?: AbortSignal): Promise<RankedRaceTicket> {
    return this.issueProofSession(input, true, signal)
  }

  private async issueProofSession(input: RankedRaceRequest, owned: boolean, signal?: AbortSignal): Promise<RankedRaceTicket> {
    const request = rankedRequest(input)
    const accountEpoch = this.access.epoch()
    const path = owned ? 'ghost-verification/sessions' : 'ranked/sessions'
    return this.access.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request) }, async (response, owner) => ({
      session: decodeRankedSession(await response.json(), request), owner, accountEpoch,
      ...(owned ? { scope: 'owned' as const } : {}),
    }), signal)
  }

  submitRankedRace(ticket: RankedRaceTicket, controls: readonly ReplayControl[], signal?: AbortSignal): Promise<RankedRaceReceipt> {
    return this.submitProofSession(ticket, controls, false, signal)
  }

  submitOwnedGhostRace(ticket: RankedRaceTicket, controls: readonly ReplayControl[], signal?: AbortSignal): Promise<RankedRaceReceipt> {
    return this.submitProofSession(ticket, controls, true, signal)
  }

  private async submitProofSession(ticket: RankedRaceTicket, controls: readonly ReplayControl[], owned: boolean, signal?: AbortSignal): Promise<RankedRaceReceipt> {
    if ((ticket.scope === 'owned') !== owned) throw new Error('Race proof scope changed.')
    if (ticket.owner !== this.access.owner() || ticket.accountEpoch !== this.access.epoch()) throw new Error('Account changed.')
    signal?.throwIfAborted()
    const raw = encodeRankedProof(ticket.session, controls)
    const path = owned ? 'ghost-verification/sessions/' : 'ranked/sessions/'
    return this.access.request(`${path + ticket.session.sessionId}/proof`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw },
      async response => decodeRankedReceipt(await response.json()), signal)
  }
}
