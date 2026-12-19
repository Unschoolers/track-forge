import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { SavedChallengeReplyStore } from '@/application/progression/savedChallengeReplies'
import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { button, createUiSurface, element } from '@/ui/dom'
import { createGhostReplyControls } from './ghostChallengeReply'
import { pendingReplyDrafts, savedReplyAction, savedReplyDrafts } from './savedChallengeReplyActions'

/** Saved results are independent of inbox pagination and remain visible after restart. */
interface SavedReplyInboxOptions {
  body: HTMLElement
  store: SavedChallengeReplyStore
  owner: string
  cloud: CloudProgressPort
  current(): boolean
  equipped(): readonly RaceReaction[]
}

export function showSavedChallengeReplies(options: SavedReplyInboxOptions): void {
  const { body, store, owner, cloud, current, equipped } = options
  const section = createUiSurface('section', 'inbox-row', 'dense')
  section.hidden = true
  body.prepend(section)
  async function refresh(): Promise<void> {
    try {
      let readFailed = false
      let drafts = pendingReplyDrafts(owner)
      try { drafts = await savedReplyDrafts(store, owner) } catch (error) {
        console.error('Could not read saved challenge replies', error)
        if (!drafts.length) throw error
        readFailed = true
      }
      if (!current()) return
      section.replaceChildren()
      section.hidden = drafts.length === 0
      if (!drafts.length) return
      section.append(element('h3', 'inbox-title', 'Saved winning ghosts'))
      if (readFailed) section.append(element('p', 'modal-subtitle', 'Some saved ghosts could not be loaded.'))
      for (const draft of drafts) {
        const action = savedReplyAction(draft, cloud, current, equipped)
        const controls = createGhostReplyControls(action, () => { void refresh() })
        const discard = button('Discard saved ghost', 'discard-saved-ghost', () => {
          if (!current() || action.status === 'sending' || !window.confirm('Discard this saved winning ghost?')) return
          discard.disabled = true
          void draft.discard().then(() => refresh()).catch(error => {
            console.error('Could not discard saved winning ghost', error)
            controls.status.textContent = 'Could not discard the saved ghost. Retry.'
            discard.disabled = false
          })
        })
        section.append(controls.reactions, controls.status, controls.save, controls.rules, controls.send, discard)
      }
    } catch (error) {
      if (!current()) return
      console.error('Could not read saved challenge replies', error)
      section.hidden = false
      section.replaceChildren(element('p', 'modal-subtitle', 'Could not load saved winning ghosts.'),
        button('Retry', 'retry-saved-ghosts', () => { void refresh() }))
    }
  }
  void refresh()
}
