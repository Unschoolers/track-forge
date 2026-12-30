import type { AppCommand } from '@/application/appState'

const EDITOR_EXIT_COMMANDS = new Set<AppCommand['type']>([
  'go-home', 'start-race', 'race-current-track', 'race-again', 'select-track', 'select-track-for-edit',
  'select-track-for-race', 'open-track-library', 'create-track', 'edit-arcade-track', 'start-track-draft',
  'import-track', 'open-nearby', 'open-cup',
])

/** Identify commands that would abandon or replace an active editor draft. */
export function requiresEditorExitConfirmation(command: AppCommand): boolean {
  return EDITOR_EXIT_COMMANDS.has(command.type)
}
