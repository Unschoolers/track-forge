import type Phaser from 'phaser'
import type { PartyRound } from '@/application/party/partyRound'
import type { CarId, Vector2 } from '@/domain/model'
import type { ArenaBounds } from '@/domain/party/arena'
import type { RaceState } from '@/domain/race/raceState'
import { vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'
import { LivePaint } from '@/presentation/livePaint'
import type { NearbyEffectPose } from './nearbyTireEffects'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const INK = { seeker: 0x75e2ff, carrier: 0xff492f, edge: 0xffb957, dark: 0x121926, sound: 0xfff0a0 }
const EDGE = { thickness: 6, line: 2, alpha: .92, tint: .24 }
const MARK = { radius: 28, width: 3, alpha: .95, pulse: 7, travel: 55, shadow: 5 }
const HALF = .5
const HEX = 16
const CHANNEL_DIGITS = 2
const CUE_DEPTH = WORLD_RENDER_DEPTH.effect + 1
type Body = Vector2 & { readonly car: CarId; readonly angle: number }
type Sprite = { image: Phaser.GameObjects.Image; texture: Phaser.Textures.CanvasTexture; art: LivePaint; data?: string }
type Graphics = Phaser.GameObjects.Graphics

function boundary(g: Graphics, box: ArenaBounds, solid: boolean) {
  const { left, top, right, bottom } = box
  const width = right - left, height = bottom - top
  if (solid) g.fillStyle(INK.dark, EDGE.tint).fillRect(left, top, width, height)
  g.lineStyle(EDGE.thickness, INK.dark, EDGE.alpha).strokeRect(left, top, width, height)
  g.lineStyle(EDGE.line, INK.edge).strokeRect(left, top, width, height)
}

/** One pixel on deliberate eyedropper input. The HUD material never reads the scene. */
function sample(scene: Phaser.Scene, point: Vector2, picked: (value: string) => void) {
  const canvas = scene.game.canvas
  const rect = canvas.getBoundingClientRect()
  const x = Math.floor((point.x - rect.left) * canvas.width / rect.width)
  const y = Math.floor((point.y - rect.top) * canvas.height / rect.height)
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return
  scene.game.renderer.snapshotPixel(x, y, color => {
    if ('red' in color) picked(`#${[color.red, color.green, color.blue].map(c => c.toString(HEX).padStart(CHANNEL_DIGITS, '0')).join('')}`)
  })
}

export class PartyRenderer {
  private readonly cues: Graphics
  private readonly walls: Graphics
  private readonly bodies = new Map<number, Sprite>()
  private blast = 0

  constructor(private readonly scene: Phaser.Scene, private readonly round: PartyRound) {
    this.walls = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.structureWall)
    boundary(this.walls, round.layout.bounds, false)
    for (const island of round.layout.islands) boundary(this.walls, island, true)
    this.cues = scene.add.graphics().setDepth(CUE_DEPTH)
    round.sample = (x, y, picked) => sample(scene, { x, y }, picked)
  }

  private create(slot: number, car: CarId): Sprite {
    const art = new LivePaint(car)
    const key = `party-body-${slot}`
    const texture = this.scene.textures.addCanvas(key, art.canvas)
    if (!texture) throw new Error('Cannot register Party car')
    const bounds = vehicleBitmapBounds(car)
    const image = this.scene.add.image(0, 0, key).setOrigin(-bounds.x / bounds.width, HALF)
      .setDisplaySize(bounds.width, bounds.height).setDepth(WORLD_RENDER_DEPTH.upperVehicle)
    const item = { image, texture, art }
    this.bodies.set(slot, item)
    return item
  }

  private paint(slot: number, car: Body) {
    const item = this.bodies.get(slot) ?? this.create(slot, car.car)
    const data = this.round.paints.get(slot)
    if (data && data !== item.data) {
      if (item.art.apply(data)) item.texture.refresh()
      item.data = data
    }
    item.image.setPosition(car.x, car.y).setRotation(car.angle).setVisible(true)
  }

  private draw(slot: number, car: Body, elapsed: number) {
    const { state, horns } = this.round
    if (state.mode === 'hide') this.paint(slot, car)
    const pulse = (horns.get(slot) ?? 0) - elapsed
    if (pulse > 0) this.cues.lineStyle(MARK.width, INK.sound, pulse)
      .strokeCircle(car.x, car.y, MARK.radius + MARK.travel * (1 - pulse))
    if (state.seekers.includes(slot) || slot === state.carrier) {
      const radius = MARK.radius + Math.sin(elapsed * MARK.pulse) * EDGE.line
      this.cues.lineStyle(MARK.shadow, INK.dark, MARK.alpha).strokeCircle(car.x, car.y, radius)
      this.cues.lineStyle(MARK.width, slot === state.carrier ? INK.carrier : INK.seeker).strokeCircle(car.x, car.y, radius)
    }
    if (slot === state.blastSlot && state.blast !== this.blast) {
      this.blast = state.blast
      this.detonate({ x: car.x, y: car.y })
    }
  }

  private detonate(position: Vector2) {
    const scene = this.scene
    if (!scene.cameras.main.worldView.contains(position.x, position.y)) return
    void import('./timeBombBlast').then(({ partyBlast }) => {
      if (scene.sys.isActive() && this.round.sample) partyBlast(scene, position)
    }).catch(error => console.error('Could not render Party blast.', error))
  }

  render(race: RaceState, others: readonly NearbyEffectPose[]) {
    this.cues.clear()
    for (const item of this.bodies.values()) item.image.setVisible(false)
    const player = race.vehicles[0]
    if (player && !this.round.spectating) this.draw(this.round.local, player, race.elapsed)
    for (const { pose } of others) {
      if (pose.slot !== undefined) this.draw(pose.slot, pose, race.elapsed)
    }
    return this.round.state.mode === 'hide'
  }

  destroy() {
    delete this.round.sample
    for (const { image, texture } of this.bodies.values()) {
      image.destroy()
      this.scene.textures.remove(texture.key)
    }
    this.bodies.clear()
    this.cues.destroy()
    this.walls.destroy()
  }
}
