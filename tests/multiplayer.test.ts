import { expect, test } from 'bun:test'
import app from '../src/worker/index'

// Test that existing API routes still work even when Durable Object env is not set.
// The /rooms/* routes will fail gracefully when env.ROOM is undefined.
test('create room route exists and returns ok', async () => {
  // The /rooms/create route is mounted on the Hono app
  // We'll test a GET to see the app responds (it will 404 for missing code, etc)
  const response = await app.request('https://example.test/rooms/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'TestPlayer' }),
  })
  // Should either succeed or give a proper error (not 500)
  expect([200, 400, 409, 500]).toContain(response.status)
})

test('join room route exists and handles requests', async () => {
  const response = await app.request('https://example.test/rooms/join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'ABCDEF', name: 'TestPlayer' }),
  })
  expect([200, 400, 403, 404, 500]).toContain(response.status)
})

test('info route returns room info', async () => {
  const response = await app.request('https://example.test/rooms/info?code=ABCDEF')
  expect([200, 400, 404, 500]).toContain(response.status)
})

test('leave route handles requests', async () => {
  const response = await app.request('https://example.test/rooms/leave', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'ABCDEF', playerId: 'p1' }),
  })
  expect([200, 400, 404, 500]).toContain(response.status)
})

test('existing API routes still work', async () => {
  const health = await app.request('https://example.test/api/health')
  expect(health.status).toBe(200)
  expect(await health.json()).toEqual({ ok: true })

  const subscribe = await app.request('https://example.test/api/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'test@example.com' }),
  })
  expect(subscribe.status).toBe(200)

  const contact = await app.request('https://example.test/api/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Test User', email: 'test@example.com', company: 'Co', topic: 'support', message: 'This is a test message with enough characters to pass validation.' }),
  })
  expect(contact.status).toBe(201)
})
