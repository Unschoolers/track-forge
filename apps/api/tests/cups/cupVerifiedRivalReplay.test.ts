import { beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { readVerifiedLeaderGhost } from '../../src/cups/cupVerifiedLeaderGhost.js'
import { verifiedCupScoreAddress } from '../../src/cups/cupVerifiedScoreRetirement.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { creatorSafetyKey } from '../../src/moderation/publicContentSafety.js'
import { digest } from '../../src/tracks/trackBackup.js'

const stores = vi.hoisted(() => ({
  readScore: vi.fn(),
  readProof: vi.fn(),
  readGhost: vi.fn(),
  friend: vi.fn(),
  blocked: vi.fn(),
  suspendedAmong: vi.fn(),
}))

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({ readCurrentPartitionItem: stores.readScore }))
vi.mock('../../src/cups/cupProofAdmissionStore.js', () => ({ readCupProofAdmission: stores.readProof }))
vi.mock('../../src/cups/cupVerifiedRoundStore.js', () => ({ readVerifiedCupRoundGhost: stores.readGhost }))
vi.mock('../../src/social/friendService.js', () => ({ availableFriendByRelationship: stores.friend }))
vi.mock('../../src/moderation/publicContentSafety.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/moderation/publicContentSafety.js')>(),
  cosmosPublicContentSafety: () => ({ blocked: stores.blocked, suspendedAmong: stores.suspendedAmong }),
}))

const config = {} as ApiConfig
const viewer = '222'
const peer = '111'
const week = 20808
const trackId = 'rival-course'
const revision = digest('Cup revision')
const configuration = {
  schemaVersion: 1 as const,
  source: 'published' as const,
  snapshot: { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING, trackIds: [trackId] },
  revision,
}
const request = {
  viewer,
  configuration,
  roundIndex: 0,
  rival: { mode: 'friend', relationship: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307' } as const,
}
const jobId = digest('proof job')
const attemptId = 'friend-attempt'
const receipt = {
  timeMicros: 1_100_000,
  proofHash: digest('proof'),
  ghostId: digest('replay'),
  ghostDigest: digest('replay contents'),
  verificationMs: 1,
}
const score = {
  ...verifiedCupScoreAddress(peer, week),
  _etag: 'first',
  kind: 'casual-cup-best',
  userId: peer,
  name: 'Racer',
  creatorKey: creatorSafetyKey(peer),
  attemptId,
  revision,
  projectionId: digest('published finish'),
  car: configuration.snapshot.car,
  points: 10,
  timeMs: 1100,
  rounds: [{ jobId, receipt }],
}
const proof = {
  week,
  verification: { kind: 'verified', receipt },
  resolution: { kind: 'projected' },
  session: {
    trackId: digest(JSON.stringify(['weekly-cup-course', trackId])),
    setup: { cup: { attemptId, revision, roundIndex: 0 } },
  },
}
const frames = 'stored replay contents'

beforeEach(() => {
  vi.resetAllMocks()
  stores.readScore.mockResolvedValue({ resource: score })
  stores.readProof.mockResolvedValue(proof)
  stores.readGhost.mockResolvedValue(frames)
  stores.friend.mockResolvedValue(peer)
  stores.blocked.mockResolvedValue([])
  stores.suspendedAmong.mockResolvedValue(new Set())
})

it('checks the published round receipt before fetching the ghost', async () => {
  stores.readProof.mockResolvedValue({
    ...proof,
    verification: { kind: 'verified', receipt: { ...receipt, ghostId: digest('another replay') } },
  })
  await expect(readVerifiedLeaderGhost(config, request)).rejects.toThrow('no longer matches its published receipt')
  expect(stores.readGhost).not.toHaveBeenCalled()
})

it('withholds frames when the selected score is replaced during the ghost read', async () => {
  stores.readGhost.mockImplementation(async () => {
    stores.readScore.mockResolvedValue({ resource: { ...score, _etag: 'replaced', projectionId: digest('new finish') } })
    return frames
  })
  await expect(readVerifiedLeaderGhost(config, { ...request, expectedProjectionId: score.projectionId })).resolves.toBeNull()
  expect(stores.readGhost).toHaveBeenCalledOnce()
})

it('withholds frames when the rival becomes suspended during the ghost read', async () => {
  stores.readGhost.mockImplementation(async () => {
    stores.suspendedAmong.mockResolvedValue(new Set([score.creatorKey]))
    return frames
  })
  await expect(readVerifiedLeaderGhost(config, request)).resolves.toBeNull()
  expect(stores.suspendedAmong).toHaveBeenLastCalledWith([score.creatorKey])
  expect(stores.readGhost).toHaveBeenCalledOnce()
})

it('rechecks the accepted relationship after reading the selected ghost', async () => {
  stores.friend.mockResolvedValueOnce(peer).mockResolvedValueOnce(undefined)
  await expect(readVerifiedLeaderGhost(config, request)).resolves.toBeNull()
  expect(stores.friend).toHaveBeenCalledTimes(2)
  expect(stores.readGhost).toHaveBeenCalledOnce()
})
