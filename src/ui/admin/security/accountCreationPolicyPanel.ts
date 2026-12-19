import { decodeAccountCreationRules, decodeAccountCreationSettings, MAX_ACCOUNT_CREATION_LIMIT, type AccountCreationRules } from '@/domain/progression/accountCreationRules'
import { button, createUiSurface, element } from '@/ui/dom'
import './accountCreationPolicyPanel.css'

const FIELDS = [
  { key: 'networkPerHour', label: 'Per network · hour' },
  { key: 'installationPerDay', label: 'Per installation · day' },
  { key: 'installationPerMonth', label: 'Per installation · month' },
  { key: 'globalPerHour', label: 'Global · hour' },
] as const

type Rules = AccountCreationRules
type Request = (body?: Record<string, unknown>) => Promise<unknown>
type RuleInputs = ReadonlyMap<keyof Rules, HTMLInputElement>

export class AccountCreationPolicyConflict extends Error {
  constructor() { super('The limits changed on the server. Reload the latest version before saving.') }
}

function createFields(onChange: () => void) {
  const fields = element('div', 'admin-creation-policy-fields')
  const inputs = new Map<keyof Rules, HTMLInputElement>()
  for (const field of FIELDS) {
    const label = element('label', 'admin-creation-policy-field')
    const input = element('input')
    input.type = 'number'
    input.min = '1'
    input.max = String(MAX_ACCOUNT_CREATION_LIMIT)
    input.step = '1'
    input.required = true
    input.addEventListener('input', onChange)
    inputs.set(field.key, input)
    label.append(element('span', '', field.label), input)
    fields.append(label)
  }
  return { fields, inputs }
}

function readDraft(inputs: RuleInputs): Rules {
  return {
    networkPerHour: Number(inputs.get('networkPerHour')?.value),
    installationPerDay: Number(inputs.get('installationPerDay')?.value),
    installationPerMonth: Number(inputs.get('installationPerMonth')?.value),
    globalPerHour: Number(inputs.get('globalPerHour')?.value),
  }
}

function applyRules(inputs: RuleInputs, rules: Rules): void {
  for (const [key, input] of inputs) input.value = String(rules[key])
}

function createPanelContent(onChange: () => void, onSave: () => void, onLoad: () => void) {
  const panel = createUiSurface('section', 'admin-case admin-creation-policy', 'dense')
  panel.setAttribute('aria-label', 'Account creation limits')
  const { fields, inputs } = createFields(onChange)
  const status = element('p', 'admin-muted')
  status.setAttribute('role', 'status')
  const save = button('Save limits', 'admin-creation-policy-save', onSave, 'tf-menu-action tf-menu-action--primary')
  const reload = button('Reload latest limits', 'admin-creation-policy-reload', onLoad, 'tf-menu-action')
  const actions = element('div', 'admin-actions')
  actions.append(save, reload)
  panel.append(element('p', 'admin-kicker', 'SECURITY'), element('h2', '', 'Account creation limits'),
    element('p', 'admin-muted', 'Maximum new accounts in each window. Existing accounts can continue signing in. Installation identifiers can be reset.'),
    fields, actions, status)
  return { panel, inputs, status, save, reload }
}

/** Owner-only policy editor. Server responses remain the authority for the saved baseline. */
export function createAccountCreationPolicyPanel(request: Request, isCurrent: () => boolean): HTMLElement {
  const { panel, inputs, status, save, reload } = createPanelContent(update, () => { void persist() }, () => { void load() })
  let baseline: ReturnType<typeof decodeAccountCreationSettings>
  let busy = false
  let conflict = false

  function update(): void {
    const draft = readDraft(inputs)
    const rules = decodeAccountCreationRules(draft)
    const changed = Boolean(baseline && FIELDS.some(({ key }) => draft[key] !== baseline?.rules[key]))
    save.disabled = busy || conflict || !baseline || !rules || !changed
    reload.disabled = busy
    reload.textContent = changed ? 'Discard edits and reload' : 'Reload latest limits'
    for (const input of inputs.values()) input.disabled = busy || !baseline
    if (!busy && !conflict && baseline) {
      status.textContent = rules ? (changed ? 'Unsaved changes.' : `Saved revision ${baseline.revision}.`) :
        'Enter whole numbers from 1 to 1000. Daily limits must not exceed monthly limits, and network limits must not exceed global limits.'
    }
  }
  function apply(value: unknown): void {
    const settings = decodeAccountCreationSettings(value)
    if (!settings) throw new Error('Invalid account creation limits response.')
    baseline = settings
    conflict = false
    applyRules(inputs, settings.rules)
  }
  async function load(): Promise<void> {
    if (busy || !isCurrent()) return
    busy = true
    status.textContent = 'Loading limits…'
    update()
    try {
      const value = await request()
      if (isCurrent()) apply(value)
    } catch {
      if (isCurrent()) status.textContent = 'Could not load limits. Reload to try again.'
      return
    } finally {
      busy = false
      if (isCurrent()) {
        const message = status.textContent
        update()
        if (message?.startsWith('Could not')) status.textContent = message
      }
    }
  }
  async function persist(): Promise<void> {
    const rules = decodeAccountCreationRules(readDraft(inputs))
    if (save.disabled || !baseline || !rules || !isCurrent()) return
    busy = true
    status.textContent = 'Saving limits…'
    update()
    let failure: string | undefined
    try {
      const value = await request({ expectedRevision: baseline.revision, rules })
      if (isCurrent()) apply(value)
    } catch (error) {
      if (isCurrent()) {
        conflict = error instanceof AccountCreationPolicyConflict
        failure = error instanceof AccountCreationPolicyConflict ? error.message : 'Could not save limits. Your changes are still here.'
      }
    } finally {
      busy = false
      if (isCurrent()) {
        update()
        if (failure) status.textContent = failure
      }
    }
  }
  void load()
  return panel
}
