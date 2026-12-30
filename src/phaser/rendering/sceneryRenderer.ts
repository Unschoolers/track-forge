import { createSceneryShadowEllipse } from './elevatedTrees'
import type { MeadowElevation, ElevationAnchor } from './meadowElevation'
import type Phaser from 'phaser'
import type { SurfaceWeathering } from '@/domain/race/weather'
import type { Vector2 } from '@/domain/model'
import type { SceneryProp, TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { groundViewportBounds, GROUND_TILE_SIZE, type GroundViewport } from '@/presentation/environments/groundTexture'
import { buildSceneryRenderPlan, type SceneryBitmapSprite } from '@/presentation/environments/sceneryPresentation'
import type { SceneryPrimitive } from '@/presentation/environments/types'
import { getSceneryAtlas, sceneryPropSpriteKind, type SceneryBitmapResolver } from '@/presentation/environments/sceneryBitmapArt'
import { registerShadowAtlas } from './sceneryShadowAtlas'
import { sceneryShadowCenter } from '@/presentation/environments/sceneryGroundEffects'
import { registerSceneryFrame } from './sceneryAtlasTexture'
import { isTallProp } from './sceneryHeight'

const SPRITE_DEPTH_OFFSET = .01
const CAST_OPACITY = .38
const CONTACT_OPACITY = .32
const CONTACT_SCALE = 1.07
const resolveAtlas: SceneryBitmapResolver = (kind, night) => getSceneryAtlas(kind, night)?.source

interface SceneryPreview { index: number; position: Vector2; rotation?: number }

function previewProps(props: readonly SceneryProp[], preview: SceneryPreview) {
  const original = props[preview.index]
  if (!original) return { shown: props, appearanceFor: sceneryPropSpriteKind }
  const rotation = preview.rotation === undefined ? {} : { rotation: preview.rotation }
  const moved = { ...original, ...preview.position, ...rotation }
  const shown = props.map((prop, index) => index === preview.index ? moved : prop)
  const appearanceFor = (prop: SceneryProp) => sceneryPropSpriteKind(prop === moved ? original : prop)
  return { shown, appearanceFor }
}

/** Caches an overscanned world-space window until its tile boundary changes. */
export class SceneryRenderer {
  elevation: MeadowElevation | undefined
  private readonly moving: { anchor: ElevationAnchor; target: { x: number; y: number } }[] = []
  private readonly contacts: Phaser.GameObjects.Ellipse[] = []
  private key = ''
  private props: readonly SceneryProp[] | undefined
  private readonly shadows: Phaser.GameObjects.Image[] = []
  private readonly sprites: Phaser.GameObjects.Image[] = []
  private readonly uprightSprites: Phaser.GameObjects.Image[] = []
  private uprightRotation = 0

  constructor(private readonly graphics: Phaser.GameObjects.Graphics, private readonly resolveBitmap: SceneryBitmapResolver = resolveAtlas,
    private readonly foreground?: Phaser.GameObjects.Graphics, private readonly material: SurfaceWeathering = 'none') {}

  render(view: GroundViewport, environmentId: TrackEnvironmentId, props: readonly SceneryProp[], night: boolean, preview?: SceneryPreview): void {
    this.bindWindow(view, environmentId, props, night, preview)
    if (this.moving.length) this.project(view)
  }

  private bindWindow(view: GroundViewport, environmentId: TrackEnvironmentId, props: readonly SceneryProp[], night: boolean, preview?: SceneryPreview): void {
    const bounds = groundViewportBounds(view)
    const left = Math.floor(bounds.left / GROUND_TILE_SIZE) - 1
    const top = Math.floor(bounds.top / GROUND_TILE_SIZE) - 1
    const right = Math.ceil(bounds.right / GROUND_TILE_SIZE) + 1
    const bottom = Math.ceil(bounds.bottom / GROUND_TILE_SIZE) + 1
    const drag = preview ? `${preview.index}:${preview.position.x}:${preview.position.y}:${preview.rotation}` : ''
    const key = `${environmentId}:${night}:${left}:${top}:${right}:${bottom}:${drag}`
    if (this.key === key && this.props === props) {
      this.updateUprightRotation(0 - view.rotation)
      return
    }
    const { shown, appearanceFor } = preview ? previewProps(props, preview) : { shown: props, appearanceFor: sceneryPropSpriteKind }
    const silhouettes = !night && this.resolveBitmap === resolveAtlas
    const plan = buildSceneryRenderPlan(environmentId, shown, night ? 'night' : 'day', { bounds: {
      left: left * GROUND_TILE_SIZE, top: top * GROUND_TILE_SIZE,
      right: right * GROUND_TILE_SIZE, bottom: bottom * GROUND_TILE_SIZE,
    }, appearanceFor, includeContactShadows: !silhouettes, resolveBitmap: this.resolveBitmap, isForeground: this.foreground ? isTallProp : undefined })
    // Invalidate the previous cache as soon as its graphics are about to change.
    this.key = ''
    this.props = undefined
    this.uprightSprites.length = 0
    this.uprightRotation = 0 - view.rotation
    this.drawPrimitives(this.graphics, plan.primitives)
    if (this.foreground) this.drawPrimitives(this.foreground, plan.foregroundPrimitives)
    this.renderShadows(silhouettes ? plan.sprites : [])
    this.renderSprites(plan.sprites, night)
    this.key = key
    this.props = props
  }

  private updateUprightRotation(rotation: number): void {
    if (this.uprightSprites.length === 0 || this.uprightRotation === rotation) return
    for (let index = 0; index < this.uprightSprites.length; index++) this.uprightSprites[index]?.setRotation(rotation)
    this.uprightRotation = rotation
  }

  private orientSprite(sprite: Phaser.GameObjects.Image, prop: SceneryBitmapSprite): void {
    sprite.setFlipX(prop.mirrored).setRotation(prop.upright ? this.uprightRotation : prop.rotation)
    if (prop.upright) this.uprightSprites.push(sprite)
  }

  private renderSprites(sprites: readonly SceneryBitmapSprite[], night: boolean): void {
    for (const [index, prop] of sprites.entries()) this.renderSprite(prop, index, night)
    for (const sprite of this.sprites.splice(sprites.length)) sprite.destroy()
  }

  // Two quads from the same mask replace the ellipse. The contact stays at
  // the base while the cast follows the world sun, even during editor rotation.
  private renderShadows(props: readonly SceneryBitmapSprite[]): void {
    let used = 0
    for (const prop of props) {
      const atlas = getSceneryAtlas(prop.frame, false)
      if (!atlas) throw new Error('Missing scenery shadow source')
      const key = registerShadowAtlas(this.graphics.scene, atlas)
      const center = sceneryShadowCenter(prop)
      this.shadowSprite(used++, key, prop).setPosition(center.x, center.y)
        .setDisplaySize(prop.size, prop.size).setAlpha(CAST_OPACITY)
      const contact = prop.size * CONTACT_SCALE
      this.shadowSprite(used++, key, prop).setPosition(prop.x, prop.y)
        .setDisplaySize(contact, contact).setAlpha(CONTACT_OPACITY)
    }
    for (const shadow of this.shadows.splice(used)) shadow.destroy()
    if (this.elevation) for (const shadow of this.shadows) this.bindImage(shadow)
  }

  private shadowSprite(index: number, key: string, prop: SceneryBitmapSprite): Phaser.GameObjects.Image {
    let sprite = this.shadows[index]
    if (!sprite) {
      sprite = this.graphics.scene.add.image(prop.x, prop.y, key, prop.frame).setDepth(this.graphics.depth)
      this.shadows.push(sprite)
    }
    sprite.setTexture(key, prop.frame)
    this.orientSprite(sprite, prop)
    return sprite
  }

  private spriteFrame(prop: SceneryBitmapSprite, night: boolean) {
    const scene = this.graphics.scene
    const native = this.resolveBitmap === resolveAtlas ? registerSceneryFrame(scene, prop.frame, night, this.material) : undefined
    const texture = native?.key ?? `trackforge-scenery-${prop.frame}-${night ? 'night' : 'day'}`
    if (!native && !scene.textures.exists(texture)) {
      const created = 'naturalWidth' in prop.image
        ? scene.textures.addImage(texture, prop.image)
        : scene.textures.addCanvas(texture, prop.image)
      if (!created) throw new Error(`Could not register scenery artwork for ${prop.kind}`)
    }
    return { texture, frame: native?.frame }
  }

  private renderSprite(prop: SceneryBitmapSprite, index: number, night: boolean): void {
    const scene = this.graphics.scene
    const { texture, frame } = this.spriteFrame(prop, night)
    const depth = (this.foreground && isTallProp(prop.kind) ? this.foreground.depth : this.graphics.depth) + SPRITE_DEPTH_OFFSET
    let sprite = this.sprites[index]
    if (!sprite) {
      sprite = scene.add.image(prop.x, prop.y, texture, frame).setDepth(depth)
      this.sprites.push(sprite)
    } else if (sprite.depth !== depth) {
      sprite.setDepth(depth)
    }
    if (frame) sprite.setTexture(texture, frame)
    else sprite.setTexture(texture)
    sprite.setPosition(prop.x, prop.y).setDisplaySize(prop.size, prop.size)
    this.orientSprite(sprite, prop)
    if (this.elevation) this.bindImage(sprite)
  }

  private clearBindings(): void {
    this.moving.length = 0
    for (const contact of this.contacts) contact.destroy()
    this.contacts.length = 0
  }

  private stationary(graphics: Phaser.GameObjects.Graphics, primitives: readonly SceneryPrimitive[]) {
    if (graphics !== this.graphics || !this.elevation) return primitives
    this.clearBindings()
    return primitives.filter(item => !this.bindContact(item))
  }

  private bindContact(item: SceneryPrimitive): boolean {
    if (item.kind !== 'ellipse') return false
    const anchor = this.elevation?.anchor(item.x, item.y)
    if (!anchor?.raised) return false
    const target = createSceneryShadowEllipse(this.graphics, { ...item, alpha: item.alpha ?? 1 })
    target.setRotation(item.rotation ?? 0)
    this.contacts.push(target)
    this.moving.push({ target, anchor })
    return true
  }

  private bindImage(target: Phaser.GameObjects.Image): void {
    const anchor = this.elevation?.anchor(target.x, target.y)
    if (anchor?.raised) this.moving.push({ target, anchor })
  }

  private project(view: GroundViewport): void {
    for (const { target, anchor } of this.moving) {
      anchor.project(view.centerX, view.centerY)
      target.x = anchor.x
      target.y = anchor.y
    }
  }

  private drawPrimitives(graphics: Phaser.GameObjects.Graphics, primitives: readonly SceneryPrimitive[]): void {
    graphics.clear()
    for (const primitive of this.stationary(graphics, primitives)) {
      graphics.fillStyle(primitive.color, primitive.alpha ?? 1)
      if (primitive.kind === 'ellipse') {
        if (primitive.rotation) {
          graphics.save()
          graphics.translateCanvas(primitive.x, primitive.y)
          graphics.rotateCanvas(primitive.rotation)
          graphics.fillEllipse(0, 0, primitive.radiusX * 2, primitive.radiusY * 2)
          graphics.restore()
        } else {
          graphics.fillEllipse(primitive.x, primitive.y, primitive.radiusX * 2, primitive.radiusY * 2)
        }
      } else {
        const first = primitive.points[0]
        if (!first) continue
        graphics.beginPath()
        graphics.moveTo(first.x, first.y)
        for (const point of primitive.points.slice(1)) graphics.lineTo(point.x, point.y)
        graphics.closePath()
        graphics.fillPath()
      }
    }
  }

  destroy(): void {
    this.clearBindings()
    this.elevation = undefined
    for (const shadow of this.shadows.splice(0)) shadow.destroy()
    for (const sprite of this.sprites.splice(0)) sprite.destroy()
    this.uprightSprites.length = 0
    this.key = ''
    this.props = undefined
  }
}
