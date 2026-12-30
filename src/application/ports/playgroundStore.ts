import type { PlaygroundLevel } from '@/domain/playground/model'

export const PLAYGROUND_NAME_LIMIT = 40

export interface SavedPlayground {
  readonly id: string
  readonly name: string
  readonly level: PlaygroundLevel
  readonly createdAt: number
  readonly draftKey?: string
  readonly generation?: number
}

export interface PlaygroundStore {
  list(): Promise<readonly SavedPlayground[]>
  create(name: string, level: PlaygroundLevel): Promise<SavedPlayground>
  update(previous: SavedPlayground, name: string, level: PlaygroundLevel): Promise<SavedPlayground>
  remove(id: string): Promise<void>
}
