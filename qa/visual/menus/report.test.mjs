import assert from 'node:assert/strict'
import test from 'node:test'
import { measureMenu } from './metrics.mjs'
import { report, select } from './report.mjs'

test('focused previews retain requested order and reject typos before capturing', () => {
  const names = ['home', 'garage-tune', 'options-profile']
  assert.deepEqual(select(names, 'garage-tune, home,garage-tune'), ['garage-tune', 'home'])
  assert.throws(() => select(names, 'home,unknown'), /unknown/)
  assert.deepEqual(select(names), names)
})

test('the report aligns one row per screen with each device and flags only clipped controls', () => {
  const columns = ['phone', 'desktop'].map(device => ['home', 'shop-effects'].map(name => ({
    name, device, file: `${name}--${device}.jpg`, visible: 3,
    clipped: device === 'phone' && name === 'shop-effects' ? ['buy'] : [],
  })))
  const html = report(columns)
  assert.equal(html.match(/scope="row"/g)?.length, 2)
  assert.match(html, /home--phone.jpg.*home--desktop.jpg.*shop-effects--phone.jpg.*Check 1 clipped.*shop-effects--desktop.jpg/s)
  assert.equal(html.match(/Check 1 clipped/g)?.length, 1)
})

function nestedButton(scrollWidth) {
  const bounds = width => () => ({ left: 0, top: 0, right: width, bottom: 100 })
  const outer = { overflowX: 'hidden', overflowY: 'visible', getBoundingClientRect: bounds(100) }
  const inner = { parentElement: outer, overflowX: 'auto', overflowY: 'visible', scrollWidth, clientWidth: 160,
    scrollLeft: 0, getBoundingClientRect: bounds(160) }
  const button = { dataset: { action: 'select' }, parentElement: inner,
    checkVisibility: () => true, closest: () => null, contains: () => false,
    getBoundingClientRect: () => ({ left: 150, top: 0, width: 30, height: 44 }) }
  return {
    ownerDocument: { defaultView: { getComputedStyle: node => node }, elementFromPoint: () => null },
    querySelectorAll: selector => selector === '*' ? [] : [button],
  }
}

test('scrolling must be able to clear outer fixed bounds to avoid a clipping warning', () => {
  assert.deepEqual(measureMenu(nestedButton(180)).clipped, ['select'])
  assert.deepEqual(measureMenu(nestedButton(240)).clipped, [])
})
