import { decodeSeasonDefinition, winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { studioRecovery } from '../studioRecovery'
import { withWindows, type SeasonLibrary } from './library'

function recoverableDraft(value: unknown, library: SeasonLibrary): SeasonDefinition | undefined {
  const draft = decodeSeasonDefinition(value)
  if (!draft || !library.loaded || library.busy || draft.id === winterSeason.id) return
  const base = library.records.find(record => record.definition.id === draft.id)
  if (base ? base.state !== 'draft' || base.definition.revision !== draft.revision : draft.revision !== 0) return
  const windows = library.windows.filter(window => draft.weeks.includes(window.week))
  const current = withWindows(draft, windows)
  if (windows.length !== draft.weeks.length || current.startsAt !== draft.startsAt || current.endsAt !== draft.endsAt) return
  return draft
}

export function seasonDraftRecovery(library: SeasonLibrary, changed: () => void) {
  const local = studioRecovery('season')
  let opened = false
  function offer() {
    if (opened || !library.loaded) return
    opened = true
    local.offer(value => {
      const draft = recoverableDraft(value, library)
      if (!draft) return false
      library.update(draft)
      changed()
      return true
    })
  }
  function save() {
    const draft = decodeSeasonDefinition(library.current.definition)
    if (library.dirty && library.current.state === 'draft' && draft) local.save(draft)
  }
  return { notice: local.notice, offer, save, clear: local.clear }
}
