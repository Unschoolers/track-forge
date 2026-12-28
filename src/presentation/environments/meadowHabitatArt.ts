import { TAU } from '@/domain/config'
import type { Vector2 } from '@/domain/geometry/vector2'
import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { createGroundTileRandom } from './groundTexture'
import type { HabitatFeature } from './meadowHabitat'
import { type ArtEllipse, fillArtEllipse, flatArtColor, reliefFill, softArtShadow, zoneMaterialColor } from './zoneArtMaterials'

const HALF = .5
type Ink = string | CanvasGradient
type Point = Readonly<Vector2>
type Random = () => number
type Painter = (ctx: CanvasRenderingContext2D, variant: number, night: boolean) => void

function trace(ctx: CanvasRenderingContext2D, [start, ...rest]: readonly Point[]): void {
  if (!start) return
  ctx.beginPath()
  ctx.moveTo(start.x, start.y)
  for (const point of rest) ctx.lineTo(point.x, point.y)
}

function polygon(ctx: CanvasRenderingContext2D, points: readonly Point[], ink: Ink): void {
  trace(ctx, points)
  ctx.closePath()
  ctx.fillStyle = ink
  ctx.fill()
}

function line(ctx: CanvasRenderingContext2D, points: readonly Point[], ink: Ink, width: number): void {
  trace(ctx, points)
  ctx.strokeStyle = ink
  ctx.lineWidth = width
  ctx.stroke()
}

function leafShade(albedo: string, slope: Vector2, night: boolean): string {
  return `rgb(${zoneMaterialColor({ albedo, finish: 'leaf' }, slope, night).join(' ')})`
}

const PINE_WHORLS = [
  { x: 0, y: 1, radius: 46, spread: .40, branches: 11, wood: '#172f21', leaf: '#24442d', needle: '#63854d' },
  { x: -2, y: -4, radius: 36, spread: .39, branches: 9, wood: '#183526', leaf: '#2b5336', needle: '#75955a' },
  { x: -5, y: -9, radius: 25, spread: .34, branches: 6, wood: '#1c3c2c', leaf: '#385e3d', needle: '#749858' },
  { x: -6, y: -13, radius: 14, spread: .36, branches: 5, wood: '#284a34', leaf: '#456f43', needle: '#91aa68' },
] as const
type Whorl = (typeof PINE_WHORLS)[number]

const NEEDLES = {
  twigs: 14, twigStep: .057, twigDrift: .022, short: .09, long: .33, tip: 1.14, opacity: .56, width: .62,
  branchVein: .79,
  outline: [
    { x: -.07, y: 0 }, { x: .18, y: -.64 }, { x: .31, y: -.72 }, { x: .37, y: -1 },
    { x: .49, y: -.72 }, { x: .55, y: -.82 }, { x: .65, y: -.55 }, { x: .73, y: -.65 },
    { x: .83, y: -.35 }, { x: 1, y: 0 }, { x: .87, y: .21 }, { x: .79, y: .46 },
    { x: .74, y: .34 }, { x: .61, y: .76 }, { x: .51, y: .69 }, { x: .41, y: .92 },
    { x: .34, y: .76 }, { x: .18, y: .66 },
  ],
}
const PINE = {
  salt: 0xf147, drift: .36, reach: .7, sweep: .27, shadow: { x: 19, y: 15, rx: 48, ry: 46 }, shadowOpacity: .58,
}

function pineTwigs(ctx: CanvasRenderingContext2D, length: number, width: number, random: Random): void {
  ctx.beginPath()
  for (let twig = 1; twig <= NEEDLES.twigs; twig++) {
    const progress = twig * NEEDLES.twigStep + random() * NEEDLES.twigDrift
    const x = progress * length
    const spread = Math.sin(progress * Math.PI) * width
    const lean = spread * (NEEDLES.short + random() * NEEDLES.long)
    ctx.moveTo(x - lean, 0)
    ctx.lineTo(x, spread * NEEDLES.tip)
    ctx.moveTo(x - lean, 0)
    ctx.lineTo(x + lean, -spread * NEEDLES.tip)
  }
  ctx.stroke()
}

function pineBranch(ctx: CanvasRenderingContext2D, whorl: Whorl, angle: number, random: Random, night: boolean): void {
  const reach = whorl.radius * (PINE.reach + random() * PINE.drift)
  const width = reach * whorl.spread
  const slope = { x: -Math.cos(angle), y: -Math.sin(angle) }
  const light = leafShade(whorl.needle, slope, night)
  ctx.save()
  ctx.rotate(angle)
  const ink = ctx.createLinearGradient(0, -width, 0, width)
  ink.addColorStop(0, leafShade(whorl.leaf, WORLD_LIGHTING.sunShadowDirection, night))
  ink.addColorStop(HALF, leafShade(whorl.leaf, slope, night))
  ink.addColorStop(1, flatArtColor(whorl.wood, night))
  polygon(ctx, NEEDLES.outline.map(({ x, y }) => ({ x: x * reach, y: y * width })), ink)
  ctx.globalAlpha *= NEEDLES.opacity
  line(ctx, [{ x: 0, y: 0 }, { x: reach * NEEDLES.branchVein, y: 0 }], light, NEEDLES.width)
  pineTwigs(ctx, reach, width, random)
  ctx.restore()
}

function drawPine(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const random = createGroundTileRandom(variant, PINE.salt)
  softArtShadow(ctx, PINE.shadow, night, PINE.shadowOpacity)
  for (const whorl of PINE_WHORLS) {
    const start = random() * TAU
    ctx.save()
    ctx.translate(whorl.x, whorl.y)
    for (let branch = 0; branch < whorl.branches; branch++) {
      const angle = start + branch * TAU / whorl.branches + random() * PINE.sweep
      pineBranch(ctx, whorl, angle, random, night)
    }
    ctx.restore()
  }
}

const BIRCH = {
  salt: 0x7019, drift: 13, crownDepth: .67, foliageClusters: 19, highlightCount: 145,
  size: .73, variation: .56, sparse: .22, warm: .55, fleckShade: '#233c21', shadeLimit: .35,
  clumpSize: 2.5, clumpSpread: 5.3, foliageInset: .81, leafMin: .58, leafSize: 2.3, leafOpacity: .9,
  trunk: { x: 5, y: 20 }, elbow: { x: .36, y: .44, rise: 5 },
  branchWidth: 2.7, barkWidth: 4.1, twigWidth: .78, twigX: .18, twigY: .9,
  twigs: [{ x: -7, y: 10 }, { x: 3, y: 5 }, { x: 8, y: 10 }],
  shadow: { x: 21, y: 19, rx: 43, ry: 36 }, shadowOpacity: .43,
  branchColor: '#deceb0', barkColor: '#494940',
  crowns: [
    { x: -24, y: 7, rx: 18, ry: 15, leaf: '#586f35', highlight: '#a2b35d' },
    { x: 19, y: 15, rx: 21, ry: 18, leaf: '#4f692f', highlight: '#94ae58' },
    { x: 26, y: -10, rx: 16, ry: 14, leaf: '#647e38', highlight: '#a8be70' },
    { x: -24, y: -17, rx: 18, ry: 19, leaf: '#5c7936', highlight: '#b0c473' },
    { x: 1, y: -28, rx: 18, ry: 18, leaf: '#738d45', highlight: '#b8ca7e' },
    { x: -3, y: -4, rx: 18, ry: 12, leaf: '#648047', highlight: '#a8c471' },
  ],
}
interface Crown extends ArtEllipse {
  readonly leaf: string
  readonly highlight: string
}

function birchBark(ctx: CanvasRenderingContext2D, crown: Crown, night: boolean): void {
  const elbow = { x: crown.x * BIRCH.elbow.x, y: crown.y * BIRCH.elbow.y + BIRCH.elbow.rise }
  const bark = flatArtColor(BIRCH.barkColor, night)
  line(ctx, [BIRCH.trunk, elbow, crown], bark, BIRCH.barkWidth)
  line(ctx, [BIRCH.trunk, elbow, crown], flatArtColor(BIRCH.branchColor, night), BIRCH.branchWidth)
  for (const { x, y } of BIRCH.twigs) {
    line(ctx, [
      { x: elbow.x - HALF, y: elbow.y + y },
      { x: elbow.x + x * BIRCH.twigX, y: elbow.y + y - BIRCH.twigY },
    ], bark, BIRCH.twigWidth)
  }
}

function leafClumps(ctx: CanvasRenderingContext2D, crown: Crown, random: Random, night: boolean): void {
  const { x, y, rx, ry, leaf } = crown
  const body = reliefFill(ctx, crown, { albedo: leaf, finish: 'leaf' }, night, BIRCH.crownDepth)
  ctx.fillStyle = body
  ctx.beginPath()
  for (let clump = 0; clump < BIRCH.foliageClusters; clump++) {
    const angle = clump * TAU / BIRCH.foliageClusters
    const radius = BIRCH.clumpSize + random() * BIRCH.clumpSpread
    const px = x + Math.cos(angle) * rx * BIRCH.foliageInset
    const py = y + Math.sin(angle) * ry * BIRCH.foliageInset
    ctx.moveTo(px + radius, py)
    ctx.ellipse(px, py, radius, radius * BIRCH.crownDepth, 0, 0, TAU)
  }
  ctx.fill()
  fillArtEllipse(ctx, { x, y, rx: rx * BIRCH.foliageInset, ry: ry * BIRCH.foliageInset }, body)
}

function paintLeafFlecks(ctx: CanvasRenderingContext2D, crown: Crown, random: Random, night: boolean): void {
  const highlight = flatArtColor(crown.highlight, night)
  const leafColor = flatArtColor(crown.leaf, night)
  const shade = flatArtColor(BIRCH.fleckShade, night)
  ctx.globalAlpha *= BIRCH.leafOpacity
  for (let leaf = 0; leaf < BIRCH.highlightCount; leaf++) {
    const angle = random() * TAU
    const reach = Math.sqrt(random())
    const x = crown.x + Math.cos(angle) * reach * crown.rx
    const y = crown.y + Math.sin(angle) * reach * crown.ry
    const width = BIRCH.leafMin + random() * BIRCH.leafSize
    const bright = x + y < crown.x + crown.y
    const light = random() < (bright ? BIRCH.warm : BIRCH.shadeLimit)
    const paint = light ? highlight : (random() < HALF ? shade : leafColor)
    polygon(ctx, [
      { x, y: y - width * HALF }, { x: x + width, y },
      { x: x + width * HALF, y: y + width }, { x: x - width * HALF, y: y + HALF },
    ], paint)
  }
  ctx.globalAlpha /= BIRCH.leafOpacity
}

function drawBirch(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const random = createGroundTileRandom(variant, BIRCH.salt)
  const crowns = BIRCH.crowns.filter(crown => crown.x < 0 || random() > BIRCH.sparse).map(crown => ({
    ...crown,
    rx: crown.rx * (BIRCH.size + random() * BIRCH.variation),
    ry: crown.ry * (BIRCH.size + random() * BIRCH.variation),
    x: crown.x + (random() - HALF) * BIRCH.drift,
    y: crown.y + (random() - HALF) * BIRCH.drift,
  }))
  softArtShadow(ctx, BIRCH.shadow, night, BIRCH.shadowOpacity)
  for (const crown of crowns) birchBark(ctx, crown, night)
  for (const crown of crowns) {
    leafClumps(ctx, crown, random, night)
    paintLeafFlecks(ctx, crown, random, night)
  }
}

const LEDGE_PALETTE = {
  top: '#827c6c', face: '#584f44', shade: '#382f27', highlight: '#a9a18c',
  scree: ['#827965', '#aa9b7d', '#665c4c'], moss: ['#627142', '#738348', '#95a35e'],
}
const LEDGE_TEXTURE = {
  shadow: { x: 8, y: 8, rx: 55, ry: 43 }, bevel: { x: 0, y: 0, rx: 50, ry: 36 },
  screeOpacity: .53, plateShadeWidth: 2.6, plateHighlightOffset: 1.4, plateHighlightWidth: 1.1,
  facetOpacity: .57, facetDepth: .28, crackInset: .9, crackRise: .7, crackHighlightWidth: .86, crackShadeWidth: .85,
  grainOpacity: .48, grainSlope: .4, mossLean: .28, scatterLift: 4,
  salt: 0xd07e, screeCount: 37, variation: .09, fragmentWidth: 2.5,
  grainCount: 580, grainLength: 4.5, grainWidth: 1.6, mossCount: 34, mossSpread: 8, mossSize: 2.8,
}
const OUTCROP_SHAPES = {
  base: [
    { x: -50, y: 6 }, { x: -38, y: -18 }, { x: -14, y: -27 }, { x: 4, y: -24 },
    { x: 23, y: -34 }, { x: 42, y: -28 }, { x: 50, y: -7 }, { x: 44, y: 11 },
    { x: 24, y: 23 }, { x: 8, y: 24 }, { x: -13, y: 36 }, { x: -36, y: 27 },
  ],
  top: [
    { x: -48, y: 3 }, { x: -36, y: -18 }, { x: -14, y: -26 }, { x: 4, y: -23 },
    { x: 24, y: -33 }, { x: 41, y: -27 }, { x: 49, y: -8 }, { x: 35, y: 0 },
    { x: 19, y: 4 }, { x: 6, y: 12 }, { x: -13, y: 11 }, { x: -29, y: 20 }, { x: -39, y: 16 },
  ],
  plates: [
    [{ x: -47, y: 6 }, { x: -30, y: 22 }, { x: -13, y: 13 }, { x: 5, y: 13 },
      { x: 19, y: 6 }, { x: 36, y: 2 }, { x: 46, y: -3 }],
    [{ x: -48, y: 10 }, { x: -33, y: 25 }, { x: -15, y: 20 }, { x: 5, y: 18 },
      { x: 13, y: 13 }, { x: 36, y: 10 }, { x: 45, y: 3 }],
    [{ x: -41, y: 18 }, { x: -33, y: 26 }, { x: -14, y: 27 }, { x: 8, y: 20 },
      { x: 24, y: 18 }, { x: 41, y: 11 }],
  ],
  cracks: [
    [{ x: -36, y: -18 }, { x: -27, y: -10 }, { x: -31, y: -5 }, { x: -18, y: -3 },
      { x: -13, y: 11 }, { x: -15, y: 20 }, { x: -13, y: 35 }],
    [{ x: -7, y: -25 }, { x: -12, y: -13 }, { x: -6, y: -2 }, { x: 1, y: 0 },
      { x: 6, y: 11 }, { x: 5, y: 18 }, { x: 8, y: 24 }],
    [{ x: 30, y: -30 }, { x: 23, y: -19 }, { x: 29, y: -15 }, { x: 22, y: -7 },
      { x: 19, y: 5 }, { x: 24, y: 18 }, { x: 24, y: 23 }],
    [{ x: -29, y: -6 }, { x: -19, y: -13 }, { x: -10, y: -13 }],
    [{ x: 29, y: -15 }, { x: 37, y: -13 }, { x: 44, y: -17 }],
  ],
  facets: [
    { tone: '#a7a08a', points: [
      { x: -46, y: 2 }, { x: -36, y: -17 }, { x: -27, y: -10 }, { x: -30, y: -5 },
      { x: -18, y: -2 }, { x: -29, y: 18 }, { x: -37, y: 15 },
    ] },
    { tone: '#857e6e', points: [
      { x: -8, y: -25 }, { x: -12, y: -13 }, { x: -6, y: -2 }, { x: 2, y: 0 },
      { x: 6, y: 11 }, { x: -13, y: 10 }, { x: -18, y: -2 },
    ] },
    { tone: '#b1a68e', points: [
      { x: 4, y: -23 }, { x: 22, y: -32 }, { x: 30, y: -29 }, { x: 22, y: -19 },
      { x: 28, y: -15 }, { x: 22, y: -7 }, { x: 2, y: 0 }, { x: -5, y: -3 }, { x: -10, y: -14 },
    ] },
    { tone: '#796e5e', points: [
      { x: 30, y: -28 }, { x: 40, y: -27 }, { x: 49, y: -8 }, { x: 36, y: 0 },
      { x: 19, y: 4 }, { x: 23, y: -7 }, { x: 29, y: -15 }, { x: 24, y: -19 },
    ] },
  ],
  seams: [
    { x: -30, y: -14 }, { x: -17, y: -18 }, { x: 1, y: -19 }, { x: 17, y: -24 },
    { x: -33, y: 13 }, { x: 34, y: -7 },
  ],
}
const STRATA = [
  { wave: .14, phase: 0, rise: 4, depth: .71, shear: -.12, seam: 1 },
  { wave: .09, phase: 1, rise: 7, depth: .93, shear: .16, seam: 2 },
  { wave: .11, phase: 3, rise: 6, depth: .61, shear: .08, seam: 3 },
  { wave: .17, phase: 5, rise: 3, depth: .82, shear: -.18, seam: 0 },
] as const

/** Keep the fissures and moss attached to the same folded strata as the silhouette. */
function ledgeProfile(variant: number) {
  const { wave, phase, rise, depth, shear, seam } = STRATA[variant] ?? STRATA[0]
  const fold = ({ x, y }: Point): Point => ({
    x: x + shear * y,
    y: y * depth + Math.sin(x * wave + phase) * rise,
  })
  return {
    base: OUTCROP_SHAPES.base.map(fold), top: OUTCROP_SHAPES.top.map(fold),
    plates: OUTCROP_SHAPES.plates.map(plate => plate.map(fold)),
    facets: OUTCROP_SHAPES.facets.map(facet => ({ tone: facet.tone, points: facet.points.map(fold) })),
    cracks: OUTCROP_SHAPES.cracks.filter((_, index) => index !== seam).map(crack => crack.map(fold)),
    seams: OUTCROP_SHAPES.seams.map(fold),
  }
}
type Profile = ReturnType<typeof ledgeProfile>

function ledgeScree(ctx: CanvasRenderingContext2D, random: Random, night: boolean): void {
  const tones = LEDGE_PALETTE.scree.map(color => flatArtColor(color, night))
  const { shadow, scatterLift, fragmentWidth } = LEDGE_TEXTURE
  softArtShadow(ctx, shadow, night, LEDGE_TEXTURE.screeOpacity)
  for (let i = 0; i < LEDGE_TEXTURE.screeCount; i++) {
    const angle = random() * TAU
    const falloff = HALF + random() * HALF
    const x = Math.cos(angle) * shadow.rx * falloff
    const y = Math.sin(angle) * shadow.ry * falloff + scatterLift
    const r = HALF + random() * fragmentWidth * falloff
    polygon(ctx, [
      { x: x - r, y }, { x: x - r * HALF, y: y - r }, { x: x + r * HALF, y: y - r * HALF },
      { x: x + r, y }, { x: x + r * HALF, y: y + r * HALF },
    ], tones[i % tones.length] ?? LEDGE_PALETTE.face)
  }
}

function ledgeSurfaces(ctx: CanvasRenderingContext2D, night: boolean, profile: Profile): void {
  const { bevel, plateShadeWidth, plateHighlightOffset, plateHighlightWidth, facetOpacity, facetDepth,
    crackInset, crackRise, crackHighlightWidth, crackShadeWidth } = LEDGE_TEXTURE
  const shade = flatArtColor(LEDGE_PALETTE.shade, night)
  const highlight = flatArtColor(LEDGE_PALETTE.highlight, night)
  polygon(ctx, profile.base, reliefFill(ctx, bevel, { albedo: LEDGE_PALETTE.face, finish: 'stone' }, night))
  for (const points of profile.plates) {
    line(ctx, points, shade, plateShadeWidth)
    line(ctx, points.map(({ x, y }) => ({ x, y: y - plateHighlightOffset })), highlight, plateHighlightWidth)
  }
  polygon(ctx, profile.top, reliefFill(ctx, bevel, { albedo: LEDGE_PALETTE.top, finish: 'stone' }, night))
  ctx.globalAlpha *= facetOpacity
  for (const { tone, points } of profile.facets) {
    polygon(ctx, points, reliefFill(ctx, bevel, { albedo: tone, finish: 'stone' }, night, facetDepth))
  }
  ctx.globalAlpha /= facetOpacity
  for (const crack of profile.cracks) {
    line(ctx, crack.map(({ x, y }) => ({ x: x - crackInset, y: y + crackRise })), highlight, crackHighlightWidth)
    line(ctx, crack, shade, crackShadeWidth)
  }
}

function paintLedgeMoss(ctx: CanvasRenderingContext2D, { x, y }: Point, moss: readonly string[], random: Random): void {
  const { mossCount, mossSpread, mossLean, mossSize } = LEDGE_TEXTURE
  for (let i = 0; i < mossCount; i++) {
    const dx = (random() - HALF) * mossSpread / HALF
    const dy = (random() - HALF) * mossSpread - dx * mossLean
    const radius = (HALF + random()) * mossSize
    fillArtEllipse(ctx, { x: x + dx, y: y + dy, rx: radius, ry: radius * HALF }, moss[i % moss.length] ?? LEDGE_PALETTE.top)
  }
}

function ledgeWeathering(ctx: CanvasRenderingContext2D, random: Random, night: boolean, profile: Profile): void {
  const tones = [flatArtColor(LEDGE_PALETTE.highlight, night), flatArtColor(LEDGE_PALETTE.shade, night)]
  const moss = LEDGE_PALETTE.moss.map(color => flatArtColor(color, night))
  const { shadow, grainOpacity, grainCount, grainLength, grainSlope, grainWidth } = LEDGE_TEXTURE
  ctx.save()
  trace(ctx, profile.base)
  ctx.clip()
  ctx.globalAlpha *= grainOpacity
  for (let i = 0; i < grainCount; i++) {
    const x = (random() - HALF) * shadow.rx / HALF
    const y = (random() - HALF) * shadow.ry / HALF
    const width = random() * grainLength
    line(ctx, [{ x, y }, { x: x + width, y: y - width * grainSlope }], tones[i % tones.length] ?? LEDGE_PALETTE.highlight, random() * grainWidth)
  }
  ctx.globalAlpha /= grainOpacity
  for (const seam of profile.seams) paintLedgeMoss(ctx, seam, moss, random)
  ctx.restore()
}

function drawOutcrop(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const random = createGroundTileRandom(variant, LEDGE_TEXTURE.salt)
  ctx.scale(1 - random() * LEDGE_TEXTURE.variation, 1 - random() * LEDGE_TEXTURE.variation)
  const profile = ledgeProfile(variant)
  ledgeScree(ctx, random, night)
  ledgeSurfaces(ctx, night, profile)
  ledgeWeathering(ctx, random, night, profile)
}

const HABITAT_ART: Readonly<Record<HabitatFeature, Painter>> = { pine: drawPine, birch: drawBirch, outcrop: drawOutcrop }

/** Bake a miniature with the same world-directed relief as the rest of the scenery atlas. */
export function drawHabitat(ctx: CanvasRenderingContext2D, feature: HabitatFeature, variant: number, night: boolean): void {
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  HABITAT_ART[feature](ctx, variant, night)
  ctx.restore()
}
