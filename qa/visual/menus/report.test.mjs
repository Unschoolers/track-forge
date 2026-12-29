import assert from 'node:assert/strict'
import test from 'node:test'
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
