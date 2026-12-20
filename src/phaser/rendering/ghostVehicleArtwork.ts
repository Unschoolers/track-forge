/** Builds a single unlit ghost texture once per race, retaining the source silhouette. */
export function createGhostVehicleArtwork(image: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not create ghost vehicle canvas')
  const edge = Math.max(2, Math.round(canvas.width / 76))
  for (const [x, y] of [[-edge, 0], [edge, 0], [0, -edge], [0, edge], [-edge, -edge], [-edge, edge], [edge, -edge], [edge, edge]] as const) {
    context.drawImage(image, x, y)
  }
  context.globalCompositeOperation = 'source-in'
  context.fillStyle = 'rgba(112, 112, 112, 0.9)'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.globalCompositeOperation = 'destination-out'
  context.drawImage(image, 0, 0)

  const interior = document.createElement('canvas')
  interior.width = canvas.width
  interior.height = canvas.height
  const fill = interior.getContext('2d')
  if (!fill) throw new Error('Could not create ghost vehicle interior canvas')
  fill.drawImage(image, 0, 0)
  fill.globalCompositeOperation = 'source-in'
  fill.fillStyle = 'rgba(190, 190, 190, 0.42)'
  fill.fillRect(0, 0, interior.width, interior.height)
  context.globalCompositeOperation = 'source-over'
  context.drawImage(interior, 0, 0)
  return canvas
}
