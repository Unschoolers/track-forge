import { DEFAULT_WEATHER, isWeatherId, nextWeather, weatherDefinition, type WeatherId } from '@/domain/race/weather'
import { button } from '@/ui/dom'

const SVG = 'http://www.w3.org/2000/svg'

function path(svg: SVGSVGElement, d: string, stroke: string, fill = 'none', width = '1.8'): void {
  const shape = document.createElementNS(SVG, 'path')
  shape.setAttribute('d', d)
  shape.setAttribute('stroke', stroke)
  shape.setAttribute('fill', fill)
  shape.setAttribute('stroke-width', width)
  shape.setAttribute('stroke-linecap', 'round')
  shape.setAttribute('stroke-linejoin', 'round')
  svg.append(shape)
}

export function weatherIcon(weather: WeatherId): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 40 40')
  svg.setAttribute('class', 'weather-toggle-icon')
  svg.setAttribute('aria-hidden', 'true')
  if (weather === 'clear') {
    path(svg, 'M20 4v4 M20 32v4 M4 20h4 M32 20h4 M8.7 8.7l2.8 2.8 M28.5 28.5l2.8 2.8 M8.7 31.3l2.8-2.8 M28.5 11.5l2.8-2.8', '#ffd66a')
    path(svg, 'M20 11a9 9 0 1 1 0 18a9 9 0 1 1 0-18Z', '#ffe6a0', '#edb638')
  } else if (weather === 'snowstorm') {
    path(svg, 'M10 22a7 7 0 0 1-1-14a10 10 0 0 1 19-1a7.5 7.5 0 0 1 1 15Z', '#e3f1ff', '#7892ae')
    path(svg, 'M11 26v10 M6.7 28.5l8.6 5 M6.7 33.5l8.6-5 M28 25v11 M23.3 27.7l9.4 5.5 M23.3 33.2l9.4-5.5', '#d5f1ff')
  } else {
    path(svg, 'M10 25a7 7 0 0 1-1-14a10 10 0 0 1 19-1a7.5 7.5 0 0 1 1 15Z', '#c5dcfa', '#536b90')
    path(svg, 'M12 28l-3 6 M29 28l-3 6 M34 27l-3 6', '#8acbff')
    path(svg, 'M22 20l-7 11h6l-3 7l12-13h-7l3-5Z', '#ffdf83', '#ffc34d', '1')
  }
  return svg
}

export function createWeatherToggle(weather: WeatherId, select: (weather: WeatherId) => void): HTMLButtonElement {
  const toggle = button('', 'weather-toggle', () => {
    const current = toggle.dataset.weather
    select(nextWeather(isWeatherId(current) ? current : DEFAULT_WEATHER))
  }, 'button setup-choice weather-toggle')
  updateWeatherToggle(toggle, weather)
  return toggle
}

export function updateWeatherToggle(toggle: HTMLButtonElement, weather: WeatherId): void {
  if (toggle.dataset.weather === weather) return
  toggle.dataset.weather = weather
  toggle.setAttribute('aria-label', `Weather: ${weatherDefinition(weather).label}. Next: ${weatherDefinition(nextWeather(weather)).label}`)
  toggle.title = weatherDefinition(weather).label
  toggle.setAttribute('aria-pressed', String(weather !== DEFAULT_WEATHER))
  // Keep the mounted LiquidGlass panel and native focus intact.
  toggle.querySelector('.weather-toggle-icon')?.remove()
  toggle.append(weatherIcon(weather))
}
