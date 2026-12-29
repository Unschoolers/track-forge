/** Runs in the preview document. Flag clipping by fixed boxes, excluding intentional scroll ranges. */
export function measureMenu() {
  const menu = document.querySelector('#ui-root')?.lastElementChild
  if (!menu) throw new Error('No mounted preview')
  const tolerance = 2
  const midpoint = 0.5
  const clipped = new Set()
  const scroll = []
  let visible = 0
  const label = node => node.dataset.action || node.classList[0] || node.tagName
  const controls = menu.querySelectorAll('button, input, select, summary, [role=button]')
  function clippedOn(node, rect, axis) {
    const horizontal = axis === 'X'
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent)
      const overflow = horizontal ? style.overflowX : style.overflowY
      const extent = horizontal ? parent.scrollWidth - parent.clientWidth : parent.scrollHeight - parent.clientHeight
      if (/auto|scroll/.test(overflow) && extent > 0) return false
      if (!/hidden|clip/.test(overflow)) continue
      const bounds = parent.getBoundingClientRect()
      const start = horizontal ? bounds.left - rect.left : bounds.top - rect.top
      const end = horizontal ? rect.right - bounds.right : rect.bottom - bounds.bottom
      if (Math.max(start, end) > tolerance) return true
    }
    return false
  }
  for (const node of controls) {
    if (!node.checkVisibility() || node.closest('[hidden],[inert]')) continue
    const rect = node.getBoundingClientRect()
    const x = rect.left + rect.width * midpoint
    const y = rect.top + rect.height * midpoint
    if (node.contains(document.elementFromPoint(x, y))) visible++
    if (clippedOn(node, rect, 'X') || clippedOn(node, rect, 'Y')) clipped.add(label(node))
  }
  for (const node of menu.querySelectorAll('*')) {
    if (!node.clientHeight || node.scrollHeight <= node.clientHeight + tolerance) continue
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) scroll.push([label(node), node.scrollHeight - node.clientHeight])
  }
  return { visible, clipped: [...clipped], scroll }
}
