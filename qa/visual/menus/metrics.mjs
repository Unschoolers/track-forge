/** Runs in the preview document. Check whether scrolling can bring each control inside every fixed box. */
export function measureMenu(menu = document.querySelector('#ui-root')?.lastElementChild) {
  if (!menu) throw new Error('No mounted preview')
  const tolerance = 2
  const midpoint = 0.5
  const clipped = new Set()
  let visible = 0
  const label = node => node.dataset.action || node.classList[0] || node.tagName
  const controls = menu.querySelectorAll('button, input, select, summary, [role=button]')
  const view = menu.ownerDocument.defaultView
  const xAxis = ['left', 'right', 'width', 'overflowX', 'scrollLeft', 'scrollWidth', 'clientWidth']
  const yAxis = ['top', 'bottom', 'height', 'overflowY', 'scrollTop', 'scrollHeight', 'clientHeight']
  function clippedOn(node, rect, [near, far, length, property, scroll, content, client]) {
    // Interval of reachable positions of the left/top edge in viewport coordinates.
    let low = rect[near]
    let high = low
    let size = rect[length]
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const style = view.getComputedStyle(parent)
      const overflow = style[property]
      if (overflow === 'visible') continue
      const bounds = parent.getBoundingClientRect()
      const start = bounds[near]
      const end = bounds[far]
      if (/auto|scroll/.test(overflow)) {
        const offset = parent[scroll]
        const extent = parent[content] - parent[client]
        low -= extent - offset
        high += offset
        // A large tile in a short scroller can be inspected in parts.
        size = Math.min(size, end - start)
      }
      low = Math.max(low, start)
      high = Math.min(high, end - size)
      if (low - high > tolerance) return true
    }
    return false
  }
  for (const node of controls) {
    if (!node.checkVisibility() || node.closest('[hidden],[inert]')) continue
    const rect = node.getBoundingClientRect()
    const x = rect.left + rect.width * midpoint
    const y = rect.top + rect.height * midpoint
    if (node.contains(menu.ownerDocument.elementFromPoint(x, y))) visible++
    if (clippedOn(node, rect, xAxis) || clippedOn(node, rect, yAxis)) clipped.add(label(node))
  }
  const scroll = []
  function verticalOverflow(node) {
    if (!node.clientHeight || node.scrollHeight <= node.clientHeight + tolerance) return false
    return /auto|scroll/.test(view.getComputedStyle(node).overflowY)
  }
  for (const node of menu.querySelectorAll('*')) {
    if (verticalOverflow(node)) scroll.push([label(node), node.scrollHeight - node.clientHeight])
  }
  return { visible, clipped: [...clipped], scroll }
}
