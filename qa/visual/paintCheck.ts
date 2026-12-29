import { isMagentaPaint } from '@/presentation/paintKey'

export interface KeyPaint {
  readonly mode: 'magenta'
  readonly finishCount: number
  readonly name: (variant: number, finish: number) => string
  readonly apply: (pixels: Uint8ClampedArray, variant: number, finish: number) => void
}

export type PaintPolicy = { readonly mode: 'fixed' } | KeyPaint
const RGBA = 4
const BLUE = 2
const ALPHA = 3
const OPAQUE = 255
// Fractions of visible alpha, never of a cell's transparent padding.
const MIN_PAINT = .02
const MIN_OVERLAP = .75
// Fixed art may contain purple flowers, colored shadows or WebP noise. A
// strong visible marker is an error, never a reason to recolor that asset.
const RESERVED_STRENGTH = 112

function keyed(data: Uint8ClampedArray, i: number): boolean {
  return isMagentaPaint(data[i] ?? 0, data[i + 1] ?? 0, data[i + BLUE] ?? 0)
}

function checkFixedPixels(data: Uint8ClampedArray): string[] {
  let visible = false
  for (let i = 0; i < data.length; i += RGBA) {
    const alpha = data[i + ALPHA] ?? 0
    if (!alpha) continue
    visible = true
    const strength = Math.min(data[i] ?? 0, data[i + BLUE] ?? 0) - (data[i + 1] ?? 0)
    if (strength * alpha >= RESERVED_STRENGTH * OPAQUE && keyed(data, i)) {
      return [`reserved magenta in fixed artwork at pixel ${i / RGBA}`]
    }
  }
  return visible ? [] : ['empty artwork']
}

export function checkFixedCell(source: Uint8ClampedArray, baked: Uint8ClampedArray) {
  const issues = checkFixedPixels(source).map(issue => `source: ${issue}`)
  if (source !== baked) {
    for (const issue of checkFixedPixels(baked)) issues.push(`bake: ${issue}`)
  }
  return issues
}

function inspectMasks(source: Uint8ClampedArray, baked: Uint8ClampedArray) {
  let visible = 0, original = 0, lit = 0, common = 0, changedAlpha = 0
  const mask = new Uint8ClampedArray(baked.length)
  for (let i = 0; i < source.length; i += RGBA) {
    const alpha = source[i + ALPHA] ?? 0
    if (alpha !== baked[i + ALPHA]) changedAlpha++
    if (!alpha) continue
    visible += alpha
    const before = keyed(source, i)
    if (before) original += alpha
    if (!keyed(baked, i)) continue
    lit += alpha
    if (before) common += alpha
    mask[i] = mask[i + 1] = mask[i + BLUE] = OPAQUE
    mask[i + ALPHA] = alpha
  }
  const coverage = original / Math.max(1, visible)
  const bakedCoverage = lit / Math.max(1, visible)
  const overlap = common / Math.max(1, original + lit - common)
  const issues: string[] = []
  if (changedAlpha) issues.push(`bake changed ${changedAlpha} alpha values`)
  if (coverage < MIN_PAINT) issues.push('source paint mask missing or too small')
  if (bakedCoverage < MIN_PAINT) issues.push('baked paint mask missing or too small')
  if (overlap < MIN_OVERLAP) issues.push('source and baked masks misaligned')
  return { mask, coverage, bakedCoverage, overlap, issues }
}

function sameColor(input: Uint8ClampedArray, output: Uint8ClampedArray, i: number) {
  return input[i] === output[i] && input[i + 1] === output[i + 1] && input[i + BLUE] === output[i + BLUE]
}

function checkFinish(input: Uint8ClampedArray, output: Uint8ClampedArray, mask: Uint8ClampedArray) {
  for (let i = 0; i < output.length; i += RGBA) {
    const pixel = i / RGBA
    if (input[i + ALPHA] !== output[i + ALPHA]) return `alpha changed at pixel ${pixel}`
    if (!mask[i + ALPHA]) {
      if (!sameColor(input, output, i)) return `fixed detail changed at pixel ${pixel}`
      continue
    }
    if (keyed(output, i)) return `unresolved magenta at pixel ${pixel}`
    const floor = input[i + 1] ?? 0
    const minimum = Math.min(output[i] ?? 0, output[i + 1] ?? 0, output[i + BLUE] ?? 0)
    if (minimum < floor) return `lost base shading at pixel ${pixel}`
  }
  return undefined
}

// Two swatches at the same position, with equal pigment and different ambient
// light. A flat replacement can pass the mask and alpha tests but fails here.
const SHADE_STEP = 32
const PIGMENT = 96
function preservesShading(policy: KeyPaint, variant: number, finish: number) {
  const shadow = new Uint8ClampedArray([PIGMENT, 0, PIGMENT, OPAQUE])
  const light = new Uint8ClampedArray([PIGMENT + SHADE_STEP, SHADE_STEP, PIGMENT + SHADE_STEP, OPAQUE])
  policy.apply(shadow, variant, finish)
  policy.apply(light, variant, finish)
  return shadow.slice(0, ALPHA).every((value, i) => Math.abs((light[i] ?? 0) - value - SHADE_STEP) <= 1)
}

interface Finish { readonly name: string; readonly pixels: Uint8ClampedArray }

function compareFinish(finishes: readonly Finish[], current: Finish) {
  for (const previous of finishes) {
    const samePixels = previous.pixels.every((value, index) => value === current.pixels[index])
    if (samePixels !== (previous.name === current.name)) return `palette disagrees with ${previous.name}`
  }
  return undefined
}

export function checkPaintCell(source: Uint8ClampedArray, baked: Uint8ClampedArray, policy: PaintPolicy, variant: number) {
  if (source.length !== baked.length || source.length % RGBA) throw new Error('Mismatched RGBA paint cell')
  const finishes: Finish[] = []
  if (policy.mode === 'fixed') {
    const issues = checkFixedCell(source, baked)
    return { coverage: 0, bakedCoverage: 0, overlap: 0, mask: new Uint8ClampedArray(source.length), issues, finishes }
  }
  const result = inspectMasks(source, baked)
  if (!Number.isInteger(policy.finishCount) || policy.finishCount < 1) throw new Error('Invalid finish count')
  for (let finish = 0; finish < policy.finishCount; finish++) {
    const name = policy.name(variant, finish)
    const pixels = baked.slice()
    policy.apply(pixels, variant, finish)
    const issue = checkFinish(baked, pixels, result.mask) ?? compareFinish(finishes, { name, pixels })
    if (issue) result.issues.push(`finish ${finish} (${name}): ${issue}`)
    if (!preservesShading(policy, variant, finish)) result.issues.push(`finish ${finish} (${name}): lost shading contrast`)
    finishes.push({ name, pixels })
  }
  return { ...result, finishes }
}
