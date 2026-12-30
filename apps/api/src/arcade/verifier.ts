import type { ArcadeScore } from '../../../../src/domain/playground/arcade.js'
import { runArcadeJob, type ValidatedArcadeLevel } from './arcadeWorker.js'

export async function validateArcadeLevel(level: unknown): Promise<ValidatedArcadeLevel | null> {
  const reply = await runArcadeJob({ kind: 'validate', level })
  return reply.kind === 'validate' ? reply.result : null
}

export async function verifyArcadeProof(level: unknown, proof: unknown): Promise<ArcadeScore | null> {
  const reply = await runArcadeJob({ kind: 'verify', level, proof })
  return reply.kind === 'verify' ? reply.result : null
}
