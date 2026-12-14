export interface CupPublicationPolicy {
  readonly github: string
  readonly play: string | null
}

export function decodeCupPublicationPolicy(value: unknown): CupPublicationPolicy | undefined {
  if (!value || typeof value !== 'object' || !('github' in value) || !('play' in value)) return undefined
  const { github, play } = value
  if (typeof github !== 'string' || !/^[1-9]\d{0,9}\.[1-9]\d{0,5}$/.test(github) ||
      (play !== null && (typeof play !== 'string' || !/^[1-9]\d{0,9}$/.test(play) || Number(play) > 2100000000))) return undefined
  return { github, play }
}
