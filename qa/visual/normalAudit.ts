import { decode, surface, thumbnail } from './artPixels'
import { checkNormalCell } from './normalCheck'
import { lightNormal } from './normalLight'
import { normalPath, type PaintAsset } from './paintCatalog'

interface Layout { width: number; height: number; columns: number; count: number }

function previewLighting(diffuse: CanvasRenderingContext2D, map: CanvasRenderingContext2D) {
  const { width, height } = map.canvas
  const color = diffuse.getImageData(0, 0, width, height).data
  const normal = map.getImageData(0, 0, width, height).data
  const render = (direction: 'northwest' | 'southeast') => {
    diffuse.putImageData(new ImageData(lightNormal(color, normal, direction), width, height), 0, 0)
    return thumbnail(diffuse.canvas)
  }
  return {
    source: thumbnail(diffuse.canvas), normal: thumbnail(map.canvas),
    northwest: render('northwest'), southeast: render('southeast'),
  }
}

function validateLayout(path: string, source: HTMLImageElement, map: HTMLImageElement, scale: number, layout: Layout) {
  if (source.width * scale !== map.width || source.height * scale !== map.height ||
      !Number.isInteger(layout.width * scale) || !Number.isInteger(layout.height * scale)) {
    throw new Error(`Normal map layout mismatch: ${path}`)
  }
}

export async function auditNormals(asset: PaintAsset, source: HTMLImageElement, layout: Layout, preview: boolean) {
  const { normal } = asset
  if (normal.kind === 'none') return { ...normal, cells: [], issues: [] }
  const path = normalPath(asset.path)
  const image = await decode(`/src/assets/normal-maps/environments/${path}`)
  validateLayout(path, source, image, normal.scale, layout)
  if (normal.cells && normal.cells.length !== layout.count) throw new Error(`Wrong normal policy count: ${path}`)
  const map = surface(image.width, image.height)
  map.drawImage(image, 0, 0)
  const diffuse = surface(image.width, image.height)
  diffuse.imageSmoothingQuality = 'high'
  const width = layout.width * normal.scale, height = layout.height * normal.scale
  const cells = []
  const issues: string[] = []
  for (let i = 0; i < layout.count; i++) {
    const column = i % layout.columns, row = Math.floor(i / layout.columns)
    const x = column * width, y = row * height
    diffuse.drawImage(source, column * layout.width, row * layout.height, layout.width, layout.height, x, y, width, height)
    const kind = normal.cells?.[i] ?? normal.kind
    const result = checkNormalCell(diffuse.getImageData(x, y, width, height).data, map.getImageData(x, y, width, height).data, width, kind)
    cells.push({ index: i, kind, ...result })
    for (const issue of result.issues) issues.push(`${path} #${i}: ${issue}`)
  }
  const artwork = preview ? previewLighting(diffuse, map) : undefined
  diffuse.canvas.width = map.canvas.width = 0
  return { kind: normal.kind, path, width: image.width, height: image.height, cells, issues, artwork }
}
