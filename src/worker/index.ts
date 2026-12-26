import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'

import { validateContact, validateEmail } from '../lib/validate'

// --- Cloudflare Durable Objects ---
import { Room } from './room'

// Re-export for wrangler
export { Room }

type Env = {
  ASSETS: Fetcher
  ROOM: DurableObjectNamespace
}

const app = new Hono<{ Bindings: Env }>()

app.use('/api/*', bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.json({ error: 'Request is too large.' }, 413) }))

// Health + newsletter / contact (unchanged)
app.get('/api/health', (c) => c.json({ ok: true }))

app.post('/api/subscribe', async (c) => {
  const body = await c.req.json<{ email?: string }>().catch(() => null)
  if (!body || typeof body !== 'object') return c.json({ error: 'Send a JSON body.' }, 400)
  const error = validateEmail(String(body.email ?? ''))
  if (error) return c.json({ error }, 400)
  return c.json({ ok: true, demo: true })
})

app.post('/api/contact', async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Send a JSON body.' }, 400)
  const input = {
    name: String(body.name ?? ''),
    email: String(body.email ?? ''),
    company: String(body.company ?? ''),
    topic: String(body.topic ?? ''),
    message: String(body.message ?? ''),
  }
  const errors = validateContact(input)
  if (Object.keys(errors).length) return c.json({ error: 'Check the highlighted fields.', errors }, 422)
  const ref = `RV-${Date.now().toString(36).toUpperCase().slice(-6)}`
  return c.json({ ok: true, demo: true, ref }, 201)
})

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404))

// --- Helpers ---
function genCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let out = ''
  for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)]
  return out
}


// --- Multiplayer room routes ---

// Create room
app.post('/rooms/create', async (c) => {
  const body = await c.req.text().catch(() => '')
  let name = 'Player'
  try {
    const parsed = JSON.parse(body)
    if (parsed && typeof parsed.name === 'string') name = parsed.name
  } catch {
    // ignore
  }

  // Generate a unique code
  let code = genCode()
  // try a few times to avoid collision
  for (let i = 0; i < 5; i++) {
    const id = c.env.ROOM.idFromName(code)
    const room = c.env.ROOM.get(id)
    const info = await room.fetch(new Request(`https://example.com/info`))
    if (info.status === 404) break // room doesn't exist yet
    code = genCode()
  }

  const playerId = `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  const id = c.env.ROOM.idFromName(code)
  const room = c.env.ROOM.get(id)
  const createBody = JSON.stringify({ name, playerId })
  const res = await room.fetch(new Request(`https://example.com/create?code=${code}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: createBody,
  }))
  // Add code to response
  const data = (await res.json()) as any
  return c.json({ ...data, code, playerId })
})

// Join room
app.post('/rooms/join', async (c) => {
  const body = await c.req.text().catch(() => '')
  let code = ''
  let name = 'Player'
  let playerId = ''
  try {
    const parsed = JSON.parse(body)
    if (parsed && typeof parsed.code === 'string') code = parsed.code.toUpperCase()
    if (parsed && typeof parsed.name === 'string') name = parsed.name
    if (parsed && typeof parsed.playerId === 'string') playerId = parsed.playerId
  } catch {
    // ignore
  }
  if (!code) return c.json({ error: 'code required' }, 400)
  if (!playerId) playerId = `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`

  const id = c.env.ROOM.idFromName(code)
  const room = c.env.ROOM.get(id)
  const joinBody = JSON.stringify({ name, playerId })
  const res = await room.fetch(new Request(`https://example.com/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: joinBody,
  }))
  const data = (await res.json()) as any
  return c.json({ ...data, code, playerId }, res.status as any)
})

// Info
app.get('/rooms/info', async (c) => {
  const code = (c.req.query('code') ?? '').toUpperCase()
  if (!code) return c.json({ error: 'code required' }, 400)
  const id = c.env.ROOM.idFromName(code)
  const room = c.env.ROOM.get(id)
  const res = await room.fetch(new Request(`https://example.com/info`))
  const data = (await res.json()) as any
  return c.json(data, res.status as any)
})

// Leave
app.post('/rooms/leave', async (c) => {
  const body = await c.req.text().catch(() => '')
  let code = ''
  let playerId = ''
  try {
    const parsed = JSON.parse(body)
    if (parsed && typeof parsed.code === 'string') code = parsed.code.toUpperCase()
    if (parsed && typeof parsed.playerId === 'string') playerId = parsed.playerId
  } catch {
    // ignore
  }
  if (!code || !playerId) return c.json({ error: 'code and playerId required' }, 400)
  const id = c.env.ROOM.idFromName(code)
  const room = c.env.ROOM.get(id)
  const res = await room.fetch(new Request(`https://example.com/leave`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId }),
  }))
  const data = (await res.json()) as any
  return c.json(data, res.status as any)
})

// WebSocket upgrade
app.get('/rooms/ws', async (c) => {
  const code = (c.req.query('code') ?? '').toUpperCase()
  const playerId = c.req.query('playerId') ?? ''
  if (!code || !playerId) return c.json({ error: 'code and playerId required' }, 400)

  const upgrade = c.req.header('Upgrade')
  if (upgrade?.toLowerCase() !== 'websocket') return c.json({ error: 'expected websocket' }, 426)

  const id = c.env.ROOM.idFromName(code)
  const room = c.env.ROOM.get(id)
  // Forward to DO's /ws route
  const forwardedUrl = new URL(`https://example.com/ws?playerId=${encodeURIComponent(playerId)}`)
  const forwardedReq = new Request(forwardedUrl.toString(), {
    method: 'GET',
    headers: c.req.raw.headers,
  })
  return room.fetch(forwardedReq)
})

// Everything else falls through to the static site (SPA mode)
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw))

export default app
