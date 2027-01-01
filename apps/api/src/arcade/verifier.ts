import { runArcadeJob, type ValidatedArcadeLevel, type VerifiedArcadeRun } from './arcadeWorker.js'

export async function validateArcadeLevel(level: unknown): Promise<ValidatedArcadeLevel | null> {
  const reply = await runArcadeJob({ kind: 'validate', level })
  return reply.kind === 'validate' ? reply.result : null
}

export async function verifyArcadeProof(level: unknown, proof: unknown): Promise<VerifiedArcadeRun | null> {
  const reply = await runArcadeJob({ kind: 'verify', level, proof })
  return reply.kind === 'verify' ? reply.result : null
}
