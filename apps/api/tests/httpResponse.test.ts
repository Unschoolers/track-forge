import { HttpResponse } from '@azure/functions'
import { expect, it } from 'vitest'
import { response } from '../src/http/http.js'
import { HTTP_STATUS } from '../src/http/httpStatus.js'

it('serializes a missing Cup certification as JSON null through the real Azure HTTP response', async () => {
  const result = new HttpResponse(response(HTTP_STATUS.ok, null))
  expect(result.status).toBe(HTTP_STATUS.ok)
  expect(result.headers.get('content-type')).toBe('application/json; charset=utf-8')
  expect(await result.text()).toBe('null')
})

it('preserves ordinary JSON and intentionally empty preflight responses', async () => {
  const result = new HttpResponse(response(HTTP_STATUS.ok, { items: [] }))
  expect(await result.json()).toEqual({ items: [] })
  const preflight = new HttpResponse(response(HTTP_STATUS.noContent, undefined, 'https://example.com'))
  expect(preflight.status).toBe(HTTP_STATUS.noContent)
  expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('https://example.com')
  expect(await preflight.text()).toBe('')
})
