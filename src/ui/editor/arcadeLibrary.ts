import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { PlaygroundStore, SavedPlayground } from '@/application/ports/playgroundStore'
import type { PublishedArcadeDraft } from '@/application/playground/arcadeClient'
import { asTrackId, type Track } from '@/domain/model'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { button, createUiSurface, element } from '@/ui/dom'
import { createTrackSummary } from '@/ui/components/trackSummary'
import { GAMES } from '@/ui/playground/catalog'
import type { UiControllerPort } from '@/ui/uiHostPorts'
import { editorIconButton } from './editorIcons'

interface Entry { readonly saved: SavedPlayground; readonly published: boolean }
export interface ArcadeLibrary {
  load(): Promise<readonly SavedPlayground[]>
  published(): Promise<readonly PublishedArcadeDraft[]>
  open(saved: SavedPlayground): void
  remove(id: string): Promise<void>
}

export function editorLibrary(controller: UiControllerPort, cloud?: CloudProgressPort): ArcadeLibrary {
  const storage = async (): Promise<PlaygroundStore> => new (await import('@/infrastructure/storage/indexedDbPlaygroundStore')).IndexedDbPlaygroundStore()
  return {
    load: async () => (await storage()).list(),
    published: async () => {
      const api = await cloud?.arcade?.()
      if (!api) throw new Error('Arcade Studio unavailable.')
      return api.publishedDrafts()
    },
    open: saved => controller.dispatch({ type: 'edit-arcade-track', saved }),
    remove: async id => (await storage()).remove(id),
  }
}

/** Project local courses into the editor list only. Keep ordinary IDs, favorites and ghost lookups separate. */
export class ArcadeRows {
  private readonly entries = new Map<Track, Entry>()
  private problem = ''

  constructor(private readonly library: ArcadeLibrary) {}

  async fill(refresh: () => void) {
    try {
      const saved = await this.library.load()
      const markers = saved.some(item => item.draftKey) ? await this.published() : []
      const latest = new Map(markers.map(item => [item.draftKey, item.generation]))
      for (const item of saved) {
        const track = { ...item.level.track, id: asTrackId(`arcade-local-${item.id}`), name: item.name,
          origin: 'local' as const, updatedAt: Math.max(item.createdAt, item.level.track.updatedAt) }
        const generation = item.draftKey && latest.get(item.draftKey)
        this.entries.set(track, { saved: item, published: Boolean(generation && item.generation && generation >= item.generation) })
      }
    } catch (error) {
      console.warn('Arcade drafts unavailable.', error)
      this.problem = 'Could not open local Arcade tracks.'
    }
    refresh()
  }

  private async published() {
    try { return await this.library.published() }
    catch (error) {
      console.warn('Could not check Arcade publications.', error)
      this.problem = 'Studio unavailable. Showing all local drafts.'
      return []
    }
  }

  tracks(regular: readonly Track[], published: boolean): readonly Track[] {
    const tracks = published ? [] : [...regular]
    for (const [track, item] of this.entries) if (item.published === published) tracks.push(track)
    return tracks
  }

  showProblem(list: HTMLElement) {
    if (this.problem) list.prepend(element('p', 'empty-state', this.problem))
  }

  card(track: Track, geometry: TrackGeometryService, refresh: () => void) {
    const entry = this.entries.get(track)
    if (!entry) return
    const { saved, published } = entry
    const card = createUiSurface('article', 'track-card edit arcade-track')
    const select = button('', `edit-arcade-${saved.id}`, () => this.library.open(saved), 'track-card-select')
    const game = GAMES[saved.level.rules.kind].name
    const info = createTrackSummary({ path: geometry.get(track).path, firstPoint: track.points[0],
      title: saved.name, author: game, environmentId: normalizeTrackEnvironmentId(track.environmentId) })
    select.setAttribute('aria-label', `Edit ${saved.name} · ${game}`)
    if (published) info.copy.append(element('span', 'track-card-medal', 'Published'))
    select.append(info.preview, info.copy)
    const remove = editorIconButton('clear', `remove-arcade-${saved.id}`, 'Remove from this device', () => {
      const cancel = button('Cancel', 'keep-arcade', () => card.replaceChildren(select, remove))
      const confirm = button('Remove', 'confirm-arcade', () => { void removeCopy() })
      const removeCopy = async () => {
        confirm.disabled = true
        try {
          await this.library.remove(saved.id)
          this.entries.delete(track)
          refresh()
        } catch (error) {
          console.warn('Could not remove local Arcade track.', error)
          confirm.textContent = 'Retry'
          confirm.disabled = false
        }
      }
      card.replaceChildren(element('span', '', `Remove “${saved.name}” from this device? This leaves any Studio copy intact.`), cancel, confirm)
    }, 'icon-button')
    card.append(select, remove)
    return card
  }
}
