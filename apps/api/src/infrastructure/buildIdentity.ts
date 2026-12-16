import { readFileSync } from 'node:fs'

export function validatedCommit(value: unknown): string | undefined {
  return typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) ? value : undefined
}

export function readBuildCommit(file = new URL('./build-identity.txt', import.meta.url)): string | undefined {
  let content: string
  try { content = readFileSync(file, 'utf8') }
  catch (error) {
    // Source checkout and older packages do not contain a build identity.
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  const commit = validatedCommit(content.trim())
  if (!commit) throw new Error('Invalid packaged API build identity.')
  return commit
}

// Immutable metadata comes from the artifact, not the current deployment environment.
export const BUILD_COMMIT = readBuildCommit()
