import { vi } from 'vitest'
import { createEditorState, reduceEditor, type EditorCommand, type EditorState } from '@/domain/editor/editorState'
import { EditorInputController, type EditorInputDependencies } from '@/phaser/input/editorInput'

type DefaultedInputOptions = Pick<EditorInputDependencies, 'camera' | 'surface' | 'editor' | 'dispatch'>
type InputOptions = Omit<EditorInputDependencies, keyof DefaultedInputOptions> & Partial<DefaultedInputOptions>

export function createEditorInput(options: InputOptions) {
  return new EditorInputController({
    camera: { x: 0, y: 0, zoom: 1 },
    surface: () => 'street',
    editor: () => createEditorState(),
    dispatch: vi.fn(),
    ...options,
  })
}

export type EditorInputFixtureOptions = Omit<InputOptions, 'editor' | 'dispatch'> & {
  readonly initial?: EditorState
}

export function createEditorInputFixture({ initial = createEditorState(), ...options }: EditorInputFixtureOptions) {
  const draft = { editor: initial }
  const dispatch = vi.fn((command: EditorCommand) => {
    draft.editor = reduceEditor(draft.editor, command)
  })
  const input = createEditorInput({ ...options, editor: () => draft.editor, dispatch })
  return Object.assign(draft, { input, dispatch })
}
