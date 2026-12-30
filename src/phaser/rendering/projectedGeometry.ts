interface Point { readonly x: number; readonly y: number }
interface Frame { readonly u: number; readonly v: number; readonly w: number; readonly h: number }
interface Face { readonly left: Point; readonly right: Point; readonly start: number }

const STRIDE = 4
const FIRST = 0
const SECOND = 1
const THIRD = 2
const FOURTH = 3

/** Shared mutable buffers and projection primitives for small local meshes. */
export abstract class ProjectedGeometry {
  readonly vertices: number[] = []
  readonly indices: number[] = []
  private readonly faces: Face[] = []
  private used = 0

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
    const indices = this.indices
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
    this.faces.push({ left, right, start })
  }

  protected sides(dx: number, dy: number): void {
    for (const { left, right, start } of this.faces) {
      if ((right.x - left.x) * dy <= (right.y - left.y) * dx) continue
      this.point(start, FIRST, left.x + dx, left.y + dy)
      this.point(start, THIRD, right.x + dx, right.y + dy)
      this.show(start)
    }
  }

  protected begin(): void {
    this.used = 0
  }

  protected finish(): void {
    this.indices.length = this.used
  }
}
