import type { Tone } from '@/domain/dialogue/story'

const features: Record<Tone, string> = {
  optimistic: 'M8 14q2-6 5 0m6 0q2-6 5 0M8 18q8 15 16 0Z',
  angry: 'm6 9 8 4m4 0 8-4M11 14v2m10-2v2M10 23q6-7 12 0',
  pessimistic: 'm7 12 6-3m6 0 6 3M11 14v2m10-2v2M11 23q5-5 10 0',
  sarcastic: 'M7 13h6m5-5 6 1m-3 4v2M10 20q7 4 13-2',
}

/** Original expression glyphs. Color is secondary to the face and accessible name. */
export function dialogueFace(tone: Tone) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 32 32')
  svg.setAttribute('aria-hidden', 'true')
  const head = document.createElementNS(svg.namespaceURI, 'circle')
  head.setAttribute('cx', '16')
  head.setAttribute('cy', '16')
  head.setAttribute('r', '15')
  head.setAttribute('fill', 'currentColor')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', features[tone])
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke', '#101521')
  path.setAttribute('stroke-width', '2.5')
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(head, path)
  return svg
}
