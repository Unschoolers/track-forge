import type { WorldBounds } from '@/presentation/environments/groundTexture'

interface Point { readonly x: number; readonly y: number }
interface Frame { readonly u: number; readonly v: number; readonly w: number; readonly h: number }
interface Face {
  readonly x: number
  readonly y: number
  readonly endX: number
  readonly endY: number
  readonly width: number
  readonly height: number
  readonly start: number
}

const STRIDE = 4
const PAIR = 8
const FIRST = 0
const SECOND = 1
const THIRD = 2
const FOURTH = 3

/** Shared mutable buffers and projection primitives for small local meshes. */
export abstract class ProjectedGeometry {
  abstract readonly x: number
  abstract readonly y: number
  abstract readonly scale: number
  readonly vertices: number[] = []
  readonly indices: number[] = []
  private readonly faces: Face[] = []
  private used = 0

  abstract footprint(): WorldBounds
  abstract project(cameraX: number, cameraY: number, time: number): void

  /** Override for geometry tied to another live display object. */
  get reusable(): boolean { return true }

  protected quad({ u, v, w, h }: Frame): number {
    const start = this.vertices.length
    // Canvas frames start at the top. Mesh2D reads native bottom-up UVs.
    const top = 1 - v, bottom = top - h
    this.vertices.push(0, 0, u, top, 0, 0, u, bottom, 0, 0, u + w, top, 0, 0, u + w, bottom)
    return start
  }

  protected point(first: number, vertex: number, x: number, y: number): void {
    const slot = first + vertex * STRIDE
    this.vertices[slot] = x
    this.vertices[slot + 1] = y
  }

  protected show(first: number): void {
    const a = first / STRIDE, b = a + SECOND, c = a + THIRD, d = a + FOURTH
    // Refill the live prefix. Resetting the array length to zero discards
    // the backing store on V8, even when the next frame has identical faces.
    const indices = this.indices
    if (indices[this.used] === a) {
      this.used += PAIR
      return
    }
    indices[this.used++] = a
    indices[this.used++] = b
    indices[this.used++] = c
    indices[this.used++] = FIRST
    indices[this.used++] = b
    indices[this.used++] = c
    indices[this.used++] = d
    indices[this.used++] = FIRST
  }

  protected panel(start: number, x: number, y: number, half: number, height = half): void {
    this.point(start, FIRST, x - half, y - height)
    this.point(start, SECOND, x - half, y + height)
    this.point(start, THIRD, x + half, y - height)
    this.point(start, FOURTH, x + half, y + height)
    this.show(start)
  }

  protected rotatedPanel(start: number, x: number, y: number, a: number, b: number): void {
    this.point(start, FIRST, x - a + b, y - a - b)
    this.point(start, SECOND, x - a - b, y + a - b)
    this.point(start, THIRD, x + a + b, y - a + b)
    this.point(start, FOURTH, x + a - b, y + a + b)
    this.show(start)
  }

  protected addFace(left: Point, right: Point, frame: Frame): void {
    const start = this.quad(frame)
    this.point(start, SECOND, left.x, left.y)
    this.point(start, FOURTH, right.x, right.y)
    this.faces.push({
      x: left.x, y: left.y, endX: right.x, endY: right.y,
      width: right.x - left.x, height: right.y - left.y, start,
    })
  }

  protected sides(dx: number, dy: number): void {
    for (const face of this.faces) {
      // The clockwise edges facing away are hidden by the roof.
      if (face.width * dy <= face.height * dx) continue
      this.point(face.start, FIRST, face.x + dx, face.y + dy)
      this.point(face.start, THIRD, face.endX + dx, face.endY + dy)
      this.show(face.start)
    }
  }

  protected begin(): void {
    this.used = 0
  }

  protected finish(): void {
    if (this.used !== this.indices.length) this.indices.length = this.used
  }
}
