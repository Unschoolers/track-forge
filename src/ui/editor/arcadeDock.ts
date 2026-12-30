import type { AppSnapshot, ArcadeTool } from '@/application/appState'
import { courseSections, playgroundGates } from '@/application/playground/sections'
import { editObject, objects } from '@/domain/editor/arcadeObjectives'
import type { EditorCommand } from '@/domain/editor/editorState'
import { PLAYGROUND_SECONDS, type PlaygroundRules, type TimeBombRules } from '@/domain/playground/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { createSectorNavigation } from '@/ui/components/sectorMap'
import { button, element } from '@/ui/dom'
import { secondsControl } from '@/ui/playground/controls'
import { sizeControl } from './editorSelectionPanels'
import { editorIconButton } from './editorIcons'

interface Actions {
  readonly arcadeTool?: (selection?: ArcadeTool) => void
  readonly edit: (command: EditorCommand) => void
}

function clockRow(value: number, label: string, update: (seconds: number) => void) {
  const clock = secondsControl(update)
  clock.set(label, value)
  return clock.row
}

function timing(dock: HTMLElement, state: AppSnapshot, geometry: TrackGeometry, rules: TimeBombRules, actions: Actions) {
  const { sections } = courseSections(state.editor, geometry)
  const index = Math.min(state.editorUi.arcadeTool?.index ?? 0, sections.length - 1)
  const selected = sections[index]
  if (!selected || !sections[1]) return
  const grants = sections.slice(1).map((_, i) => rules.gateSeconds?.[i] ?? rules.bonus)
  const navigation = createSectorNavigation(delta => actions.arcadeTool?.({ mode: 'times', index: (index + sections.length + delta) % sections.length }))
  navigation.setSection(selected, sections.length)
  const row = element('div', 'editor-sector-row')
  row.append(navigation.controls, button('Checkpoints', 'edit-checkpoints', () => actions.arcadeTool?.(), 'editor-segmented-button'))
  const duration = grants[index - 1] ?? rules.seconds
  const clock = clockRow(duration, index ? 'Add time' : 'Fuse', value => {
    if (index) grants[index - 1] = value
    actions.edit({ type: 'set-objectives', rules: { ...rules, seconds: index ? rules.seconds : value, gateSeconds: grants } })
  })
  const total = grants.reduce((sum, time) => sum + time, rules.seconds)
  clock.append(element('span', 'arcade-total', `${total}s total`))
  dock.append(row, clock)
}

function objectControls(rules: PlaygroundRules, index: number, actions: Actions) {
  const selected = objects(rules)[index]
  if (!selected) return clockRow(rules.seconds ?? PLAYGROUND_SECONDS, 'Time limit', seconds => {
    actions.edit({ type: 'set-objectives', rules: { ...rules, seconds } })
  })
  const row = element('div', 'editor-object-size')
  const size = sizeControl(selected.scale ?? 1, scale => {
    actions.edit({ type: 'set-objectives', rules: editObject(rules, index, { ...selected, scale }) })
  }, rules.kind === 'coin-rush' ? 'Coin size' : 'Target size')
  const clear = () => actions.arcadeTool?.({ mode: 'objects', index: -1 })
  const remove = editorIconButton('clear', 'remove-object', 'Remove object', () => {
    actions.edit({ type: 'set-objectives', rules: editObject(rules, index) })
    clear()
  })
  row.append(size, remove, button('Done', 'object-done', clear, 'editor-segmented-button'))
  return row
}

function toolLink(dock: HTMLElement, label: string, action: () => void) {
  const link = button(label, 'editor-objective', action, 'editor-segmented-button')
  const controls = dock.querySelector('.scenery-brush-options')
  if (controls) {
    controls.classList.add('with-objective')
    controls.prepend(link)
  } else {
    dock.replaceChildren(element('span', 'label', 'Tap road to add or remove'), link)
    dock.classList.add('editor-checkpoints')
  }
  return dock
}

export function arcadeDock(dock: HTMLElement, state: AppSnapshot, geometry: TrackGeometry, actions: Actions) {
  const { tool, arcadeTool } = state.editorUi
  const rules = state.editor.objectives
  if (!rules || !actions.arcadeTool) return dock
  const mode = rules.kind === 'time-bomb' ? 'times' : 'objects'
  if (tool !== (mode === 'times' ? 'checkpoint' : 'tree')) return dock
  const label = objectLabel(rules)
  if (mode === 'times' && !playgroundGates(state.editor, geometry).length) {
    dock.replaceChildren(element('span', 'label', 'Tap the road to add a checkpoint'))
    return dock
  }
  if (!arcadeTool) {
    return toolLink(dock, label, () => actions.arcadeTool?.({ mode, index: mode === 'times' ? 0 : -1 }))
  }
  const panel = element('footer', 'editor-context-dock arcade-dock')
  panel.dataset.editorContextDock = ''
  panel.dataset.layout = 'two-row'
  if (rules.kind === 'time-bomb') {
    timing(panel, state, geometry, rules, actions)
    return panel.childElementCount ? panel : dock
  }
  const row = element('div', 'editor-object-row')
  const title = rules.kind === 'coin-rush' ? `Coins · ${rules.coins.length}` : 'Target'
  row.append(element('strong', '', title), element('span', 'label', 'Tap to place · Drag to move'),
    button('Scenery', 'edit-scenery', () => actions.arcadeTool?.(), 'editor-segmented-button'))
  panel.append(row, objectControls(rules, arcadeTool.index, actions))
  return panel
}

export function objectLabel(rules: PlaygroundRules) {
  if (rules.kind === 'time-bomb') return 'Times'
  return rules.kind === 'coin-rush' ? 'Coins' : 'Target'
}
