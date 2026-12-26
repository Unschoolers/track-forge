import { button, createUiSurface, element } from '@/ui/dom'
import './studioEditorControls.css'

type Controls = { prefix?: 'studio' | 'racer'; status: HTMLElement; onSave(): void; onPublish(): void; onDelete(): void }
export function createStudioEditorControls(options: Controls) {
  const prefix = options.prefix ?? 'studio'
  const root = element('div', 'studio-editor-actions')
  const row = element('div', 'studio-editor-action-row')
  const save = button('Save draft', `${prefix}-save`, options.onSave, 'tf-menu-action tf-menu-action--primary')
  const publish = button('Publish', `${prefix}-publish`, options.onPublish, 'tf-menu-action')
  const deleteDraft = button('Delete draft', `${prefix}-delete`, options.onDelete, 'tf-menu-action button-danger')
  row.append(save, publish, deleteDraft); root.append(options.status, row)
  return { root, save, publish, deleteDraft }
}

export function createStudioPublishConfirmation(options: { prefix?: 'studio' | 'racer' | 'layered-rig'; onConfirm(): void; onCancel?(): void }) {
  const prefix = options.prefix ?? 'studio'
  const root = createUiSurface('section', 'studio-confirm', 'dense'); root.hidden = true
  const description = element('p')
  const confirm = button('Confirm publication', `${prefix}-confirm-publish`, options.onConfirm, 'tf-menu-action tf-menu-action--primary')
  const hide = () => { root.hidden = true }
  const cancel = button('Cancel', `${prefix}-cancel-publish`, () => { hide(); options.onCancel?.() }, 'tf-menu-action')
  root.append(description, confirm, cancel)
  return { root, confirm, hide, show: (label: string, detail: string) => { description.textContent = `Publish ${label}? ${detail}`; root.hidden = false } }
}

