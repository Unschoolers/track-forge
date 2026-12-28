import { DEFAULT_TEXTURE_BRUSH, ERASE_TEXTURE, GRASS_MATERIALS, TEXTURE_SIZES, type TextureBrush } from '@/domain/track/texturePaint'
import { DEFAULT_ZONE_BRUSH, type ZoneBrush } from '@/domain/editor/zoneBrush'
import { MAX_ZONE_DENSITY, MAX_ZONE_SEED, MIN_ZONE_DENSITY, ZONE_KINDS } from '@/domain/track/sceneryZones'
import { textureSwatch } from '@/presentation/environments/texturePaint'
import { zoneThumbnail } from '@/presentation/environments/zoneStamps'
import type { RoadDecoration, RoadDecorationBrush } from '@/domain/track/roadDecoration'
import {
  type AppSnapshot,
  type EditorSceneryChoice,
  normalizeEditorSceneryChoice,
} from '@/application/appState'
import {
  TERRAIN_LIMITS,
  type TerrainBrushRadius,
} from '@/domain/config'
import type { RoadStructure } from '@/domain/model'
import type { TerrainBrushMode } from '@/domain/editor/terrainBrush'
import {
  EDITOR_SURFACES,
  type EditorSurface,
} from '@/domain/editor/editorGeometry'
import { SCENERY_KINDS_BY_ENVIRONMENT } from '@/domain/track/trackEnvironment'
import { getTrackEnvironment } from '@/presentation/environments'
import type { SceneryVariant } from '@/domain/track/sceneryTransform'
import { sceneryThumbnail } from '@/presentation/environments/sceneryBitmapArt'
import { sceneryVariants } from './sceneryVariants'
import { editorIcon, editorIconButton } from './editorIcons'
import { button, element } from '@/ui/dom'

interface SegmentedButtonChoice<Value extends string | number> {
  readonly value: Value
  readonly label: string
  readonly action: string
  readonly pressed: boolean
  readonly artwork?: HTMLElement | SVGSVGElement
  readonly ariaLabel?: string
  readonly title?: string
  readonly data?: Readonly<Record<string, string | number>>
  readonly select: () => void
}

/**
 * Builds the shared accessible segmented-button pattern used by all editor
 * material, structure, terrain, and brush-size controls.
 */
export function createSegmentedButtons<Value extends string | number>(
  label: string,
  choices: readonly SegmentedButtonChoice<Value>[],
): HTMLElement {
  const group = element('div', 'editor-segmented-buttons')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', label)

  for (const choice of choices) {
    const control = button(
      choice.label,
      choice.action,
      choice.select,
      `editor-segmented-button${choice.pressed ? ' active' : ''}`,
    )
    if (choice.artwork) control.prepend(choice.artwork)
    control.setAttribute('aria-pressed', String(choice.pressed))
    if (choice.ariaLabel) control.setAttribute('aria-label', choice.ariaLabel)
    if (choice.title) control.title = choice.title
    for (const [name, value] of Object.entries(choice.data ?? {})) {
      control.dataset[name] = String(value)
    }
    group.append(control)
  }

  return group
}

export function createEditorContextDock(
  state: Pick<AppSnapshot, 'editorUi' | 'editor'>,
  actions: {
    readonly surface: (surface: EditorSurface) => void
    readonly splitAction?: (action: 'cancel' | 'remove') => void
    readonly texture: (brush: TextureBrush) => void
    readonly zone: (brush: ZoneBrush) => void
    readonly decoration: (decoration: RoadDecorationBrush) => void
    readonly structure: (structure: RoadStructure) => void
    readonly terrainMode: (mode: TerrainBrushMode) => void
    readonly terrainRadius: (radius: TerrainBrushRadius) => void
    readonly scenery: (choice: EditorSceneryChoice, variant?: SceneryVariant) => void
  },
): HTMLElement {
  const dock = element('footer', 'editor-context-dock')
  dock.dataset.editorContextDock = ''
  dock.dataset.layout = state.editorUi.tool === 'terrain' ? 'two-row' : 'one-row'

  if (state.editorUi.tool === 'texture') {
    dock.dataset.layout = 'two-row'
    appendTextureControls(dock, state.editorUi.textureBrush, actions.texture)
    return dock
  }

  if (state.editorUi.tool === 'zone') {
    dock.dataset.layout = 'two-row'
    appendZoneControls(dock, state.editorUi.zoneBrush, actions.zone)
    return dock
  }

  if (state.editorUi.tool === 'split') {
    dock.append(splitControls(state.editorUi, actions.splitAction))
    return dock
  }

  if (state.editorUi.tool === 'decorate') {
    appendDecorationControls(dock, state.editorUi.decoration ?? 'crosswalk', actions.decoration)
    return dock
  }

  if (state.editorUi.tool === 'checkpoint') {
    dock.append(createContextRow(element('span', 'label', 'Auto: 1 checkpoint per 10 road points on new tracks. Tap to add/remove; drag a marker to move.')))
    return dock
  }

  if (state.editorUi.tool === 'tree') {
    appendSceneryChoices(dock, state, actions)
    return dock
  }

  if (state.editorUi.tool === 'structure') {
    dock.append(
      createContextRow(
        createSegmentedButtons('Road structure', [
          structureChoice('surface', state.editorUi.structure, actions.structure),
          structureChoice('overpass', state.editorUi.structure, actions.structure),
          structureChoice('jump', state.editorUi.structure, actions.structure),
        ]),
      ),
    )
    return dock
  }

  if (state.editorUi.tool === 'terrain') {
    appendTerrainControls(dock, state, actions)
    return dock
  }

  dock.append(
    createContextRow(
      createSegmentedButtons(
        'Road surface',
        EDITOR_SURFACES.map((surface) => surfaceChoice(surface, state.editorUi.surface, actions.surface)),
      ),
    ),
  )
  return dock
}

const decorationGroups: readonly {
  label: string
  choices: readonly [RoadDecoration, ...RoadDecoration[]]
}[] = [
  { label: 'Lines', choices: ['crosswalk', 'arrows', 'highway', 'chevrons'] },
  { label: 'Edges', choices: ['cones', 'cones-left', 'cones-right', 'curbs'] },
  { label: 'City', choices: ['bus-stop', 'parking', 'patches', 'intersection'] },
]

const decorationLabels: Record<RoadDecoration, string> = {
  crosswalk: 'Crosswalk', arrows: 'Arrows', highway: 'Highway', chevrons: 'Chevrons',
  cones: 'Cones · both', 'cones-left': 'Cones · left', 'cones-right': 'Cones · right', curbs: 'Curbs',
  'bus-stop': 'Bus stop', parking: 'Parking', patches: 'Patches', intersection: 'Signals',
}

function appendDecorationControls(
  dock: HTMLElement, selected: RoadDecorationBrush, select: (choice: RoadDecorationBrush) => void,
): void {
  const active = selected === 'erase' ? undefined : decorationGroups.find(group => group.choices.includes(selected))
  const groups = decorationGroups.map(group => ({
    value: group.label, label: group.label, action: `decorations-${group.label.toLowerCase()}`,
    pressed: group === active, select: () => select(group.choices[0]),
  }))
  groups.push({ value: 'erase', label: 'Erase', action: 'decoration-erase', pressed: selected === 'erase', select: () => select('erase') })
  dock.dataset.layout = 'two-row'
  dock.append(createContextRow(createSegmentedButtons('Decoration category', groups)))
  if (!active) {
    dock.append(createContextRow(element('span', 'label', 'Drag to remove road decorations only.')))
    return
  }
  const controls = createSegmentedButtons('Road decorations', active.choices.map(value => ({
    value, label: decorationLabels[value], action: `decoration-${value}`,
    pressed: value === selected, data: { decoration: value }, select: () => select(value),
  })))
  controls.classList.add('editor-decoration-choices')
  dock.append(createContextRow(controls))
}

function createContextRow(content: HTMLElement): HTMLElement {
  const row = element('div', 'editor-context-row')
  row.append(content)
  return row
}

// Short labels keep every family visible on a phone. Assistive labels
// retain the full names from the environment catalog.
const shortLabels: Partial<Record<EditorSceneryChoice, string>> = {
  'grass-wildflowers': 'Flowers', 'grass-boulder': 'Rock', 'grass-log': 'Log',
  'city-trash-bin': 'Bin', 'city-building': 'Tower',
  'desert-rock-cluster': 'Rocks', 'desert-rock-spire': 'Spire',
  'kids-blocks': 'Blocks', 'kids-teddy': 'Bear', 'kids-book': 'Book',
  'kids-dinosaur': 'Dino', 'kids-top': 'Top',
}

function sceneryChoice(
  value: Exclude<EditorSceneryChoice, 'erase-scenery'>,
  label: string,
  selected: EditorSceneryChoice,
  select: (choice: EditorSceneryChoice) => void,
): SegmentedButtonChoice<EditorSceneryChoice> {
  const artwork = element('span', 'editor-brush-art')
  artwork.setAttribute('aria-hidden', 'true')
  Object.assign(artwork.style, sceneryThumbnail(value))
  return {
    artwork, value, label: shortLabels[value] ?? label, action: `scenery-${value}`,
    pressed: selected === value, ariaLabel: label, data: { sceneryKind: value },
    select: () => select(value),
  }
}

function surfaceChoice(
  surface: EditorSurface,
  selected: EditorSurface,
  select: (surface: EditorSurface) => void,
): SegmentedButtonChoice<EditorSurface> {
  return {
    value: surface,
    label: surface.toUpperCase(),
    action: `surface-${surface}`,
    pressed: selected === surface,
    data: { surface },
    select: () => select(surface),
  }
}

function structureChoice(
  structure: RoadStructure,
  selected: RoadStructure,
  select: (structure: RoadStructure) => void,
): SegmentedButtonChoice<RoadStructure> {
  return {
    value: structure,
    label: structure.toUpperCase(),
    action: `structure-${structure}`,
    pressed: selected === structure,
    data: { structureBrush: structure },
    select: () => select(structure),
  }
}

function terrainBrushChoice(
  verb: 'level-1' | 'level-2' | 'water' | 'ground',
  label: string,
  pressed: boolean,
  select: (mode: TerrainBrushMode) => void,
): SegmentedButtonChoice<typeof verb> {
  return {
    value: verb,
    label,
    action: `terrain-brush-${verb}`,
    pressed,
    ariaLabel: verb === 'level-1'
      ? 'Paint terrain at absolute level 1'
      : verb === 'level-2'
        ? 'Paint terrain at absolute level 2'
        : verb === 'ground'
          ? 'Paint ground at level 0'
          : 'Paint water at level 0',
    data: { terrainBrush: verb },
    select: () => select(verb),
  }
}

function terrainRadiusChoice(
  radius: TerrainBrushRadius,
  selected: TerrainBrushRadius,
  select: (radius: TerrainBrushRadius) => void,
): SegmentedButtonChoice<TerrainBrushRadius> {
  return {
    value: radius,
    label: `${radius} WU`,
    action: `terrain-radius-${radius}`,
    pressed: selected === radius,
    ariaLabel: `${radius} world-unit brush radius`,
    data: { terrainRadius: radius },
    select: () => select(radius),
  }
}

function appendTerrainControls(
  dock: HTMLElement,
  state: Pick<AppSnapshot, 'editorUi' | 'editor'>,
  actions: Parameters<typeof createEditorContextDock>[1],
): void {
  dock.append(
    createContextRow(
      createSegmentedButtons('Terrain brush', [
        terrainBrushChoice(
          'level-1',
          'LEVEL 1',
          state.editorUi.terrainBrush.mode === 'level-1' || state.editorUi.terrainBrush.mode === 'raise',
          actions.terrainMode,
        ),
        terrainBrushChoice(
          'level-2',
          'LEVEL 2',
          state.editorUi.terrainBrush.mode === 'level-2',
          actions.terrainMode,
        ),
        terrainBrushChoice(
          'water',
          state.editor.environmentId === 'kids-room' ? 'JUICE' : 'WATER',
          state.editorUi.terrainBrush.mode === 'water',
          actions.terrainMode,
        ),
        terrainBrushChoice(
          'ground',
          'GROUND',
          state.editorUi.terrainBrush.mode === 'ground' || state.editorUi.terrainBrush.mode === 'lower',
          actions.terrainMode,
        ),
      ]),
    ),
    createContextRow(
      createSegmentedButtons(
        'Brush radius',
        TERRAIN_LIMITS.brushRadii.map((radius) =>
          terrainRadiusChoice(
            radius,
            state.editorUi.terrainBrush.radius,
            actions.terrainRadius,
          ),
        ),
      ),
    ),
  )
}

function splitControls(editorUi: AppSnapshot['editorUi'], actionHandler: Parameters<typeof createEditorContextDock>[1]['splitAction']) {
  const status = editorUi.splitStatus
  const hint = status?.hint || 'Draw from the road and snap back farther along.'
  const row = createContextRow(element('span', 'label', hint))
  row.classList.add('editor-split-row')
  row.setAttribute('aria-live', 'polite')
  if (status?.draft || status?.selected) {
    const action = status.selected ? 'remove' : 'cancel'
    row.append(button(status.selected ? 'Remove split' : 'Cancel', `split-${action}`,
      () => actionHandler?.(action), 'editor-segmented-button'))
  }
  return row
}

function appendSceneryChoices(dock: HTMLElement, state: Pick<AppSnapshot, 'editorUi' | 'editor'>,
  actions: Parameters<typeof createEditorContextDock>[1]) {
  const environmentId = state.editor.environmentId
  const environment = getTrackEnvironment(environmentId)
  const kinds = SCENERY_KINDS_BY_ENVIRONMENT[environmentId]
  const selected = normalizeEditorSceneryChoice(state.editorUi.sceneryChoice, environmentId)
  const choices = [
    ...(environmentId === 'kids-room' ? [] : [sceneryChoice('tree', 'Tree', selected, actions.scenery)]),
    ...kinds.flatMap((kind) => {
      const prop = environment.scenery[kind]
      return prop ? [sceneryChoice(kind, prop.label, selected, actions.scenery)] : []
    }),
  ]
  const group = createSegmentedButtons('Scenery', choices)
  group.classList.add('editor-scenery-choices')
  if (environmentId === 'kids-room') group.classList.add('editor-scenery-choices-kids-room')
  dock.dataset.layout = 'two-row'
  dock.classList.add('scenery-brush')
  const row = element('div', 'scenery-brush-options')
  const erase = editorIconButton('erase', 'erase-scenery', 'Erase scenery',
    () => actions.scenery('erase-scenery'), 'icon-button')
  erase.dataset.sceneryKind = 'erase-scenery'
  erase.setAttribute('aria-pressed', String(selected === 'erase-scenery'))
  const options = selected === 'erase-scenery'
    ? element('span', 'label', 'Tap scenery to remove it.')
    : sceneryVariants({ kind: selected, selected: state.editorUi.sceneryVariant, choose: variant => actions.scenery(selected, variant) })
  row.append(options, erase)
  dock.append(createContextRow(group), row)
}

function appendTextureControls(
  dock: HTMLElement, brush: TextureBrush = DEFAULT_TEXTURE_BRUSH, select: (brush: TextureBrush) => void,
) {
  dock.classList.add('texture-brush')
  const tools = [...GRASS_MATERIALS, { id: ERASE_TEXTURE, label: 'Erase' } as const]
  const choices = tools.map(({ id, label }) => ({
    value: id, label, artwork: id === ERASE_TEXTURE ? editorIcon('erase') : textureSwatch(id),
    action: `texture-material-${id}`, pressed: brush.material === id,
    select: () => select({ ...brush, material: id }),
  }))
  const materials = createSegmentedButtons('Ground texture', choices)
  materials.classList.add('texture-materials')
  const sizes = createSegmentedButtons('Brush size', TEXTURE_SIZES.map(({ radius, label }) => ({
    value: radius, label, action: `texture-radius-${radius}`,
    pressed: brush.radius === radius, select: () => select({ ...brush, radius }),
  })))
  const controls = createContextRow(sizes)
  controls.classList.add('texture-controls')
  const percent = 100
  const label = element('label', 'texture-opacity')
  const input = element('input')
  input.type = 'range'
  input.min = '10'
  input.max = '100'
  input.step = '5'
  input.value = String(Math.round(brush.opacity * percent))
  input.dataset.action = 'texture-opacity'
  input.setAttribute('aria-label', 'Brush opacity')
  const value = element('span', '', `${input.value}%`)
  input.addEventListener('input', () => { value.textContent = `${input.value}%` })
  input.addEventListener('change', () => select({ ...brush, opacity: input.valueAsNumber / percent }))
  label.append('Opacity', value, input)
  controls.append(label)
  dock.append(createContextRow(materials), controls)
}

const ZONE_LABELS: Record<ZoneBrush['kind'], { short: string; full: string }> = {
  forest: { short: 'Forest', full: 'Forest' },
  'dark-forest': { short: 'Dark', full: 'Dark Forest' },
  rocky: { short: 'Rocks', full: 'Rocky Wilderness' },
  wetlands: { short: 'Marsh', full: 'Wetlands' },
  spectators: { short: 'Fans', full: 'Spectators' },
  erase: { short: 'Erase', full: 'Erase zones' },
}

const ZONE_SIZES = [
  { radius: 48, label: 'S', name: 'Small' },
  { radius: DEFAULT_ZONE_BRUSH.radius, label: 'M', name: 'Medium' },
  { radius: 176, label: 'L', name: 'Large' },
  { radius: 256, label: 'XL', name: 'Extra large' },
]

function zoneKindChoices(brush: ZoneBrush, select: (brush: ZoneBrush) => void): HTMLElement {
  const kinds: readonly ZoneBrush['kind'][] = [...ZONE_KINDS, 'erase']
  const choices = createSegmentedButtons('Scenery zone', kinds.map(kind => {
    const { short, full } = ZONE_LABELS[kind]
    const artwork = kind === 'erase' ? editorIcon('erase') : zoneThumbnail(kind)
    artwork.setAttribute('aria-hidden', 'true')
    return {
      value: kind, label: short, ariaLabel: full, title: full, artwork,
      action: `zone-kind-${kind}`, pressed: brush.kind === kind,
      select: () => select({ ...brush, kind }),
    }
  }))
  choices.classList.add('zone-kinds')
  return choices
}

function zoneDensityControl(brush: ZoneBrush, select: (brush: ZoneBrush) => void): HTMLElement {
  const label = element('label', 'texture-opacity zone-density')
  const input = element('input')
  input.type = 'range'
  input.min = String(MIN_ZONE_DENSITY)
  input.max = String(MAX_ZONE_DENSITY)
  input.value = String(brush.density)
  input.dataset.action = 'zone-density'
  input.setAttribute('aria-label', 'Zone density')
  input.setAttribute('aria-valuetext', `${input.value}%`)
  input.disabled = brush.kind === 'erase'
  const name = element('span', 'zone-density-name', 'Density')
  const value = element('span', 'zone-density-value', `${input.value}%`)
  input.addEventListener('input', () => {
    value.textContent = `${input.value}%`
    input.setAttribute('aria-valuetext', value.textContent)
  })
  input.addEventListener('change', () => select({ ...brush, density: input.valueAsNumber }))
  label.append(name, value, input)
  return label
}

function appendZoneControls(
  dock: HTMLElement, brush: ZoneBrush = DEFAULT_ZONE_BRUSH, select: (brush: ZoneBrush) => void,
): void {
  dock.classList.add('zone-brush')
  const sizes = createSegmentedButtons('Zone brush size', ZONE_SIZES.map(({ radius, label, name }) => ({
    value: radius, label, ariaLabel: `${name} zone brush`, title: name, action: `zone-radius-${radius}`,
    pressed: brush.radius === radius, select: () => select({ ...brush, radius }),
  })))
  const shuffle = editorIconButton('shuffle', 'zone-shuffle', 'Shuffle zone seed', () => {
    const offset = 1 + Math.floor(Math.random() * MAX_ZONE_SEED)
    select({ ...brush, seed: (brush.seed + offset) % (MAX_ZONE_SEED + 1) })
  }, 'icon-button zone-shuffle')
  shuffle.disabled = brush.kind === 'erase'
  const controls = createContextRow(sizes)
  controls.classList.add('zone-controls')
  controls.append(zoneDensityControl(brush, select), shuffle)
  dock.append(createContextRow(zoneKindChoices(brush, select)), controls)
}
