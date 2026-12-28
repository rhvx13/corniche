// Durable Object backing a single multiplayer room.
// Handles room lifecycle (create/join/info/leave) over HTTP and state broadcast over WebSockets.

export const MAX_PLAYERS = 8

export interface PlayerInfo {
  id: string
  name: string
  color?: string
  joinedAt: number
}

export interface PlayerState {
  id: string
  x: number
  z: number
  speed: number
  vx: number
  nitro: number
  boosting: boolean
  color?: string
  phase: 'menu' | 'playing' | 'paused' | 'over'
  distance: number
  score: number
  updatedAt: number
}

interface RoomData {
  code: string
  hostId: string
  players: Record<string, PlayerInfo>
  state: Record<string, PlayerState>
  createdAt: number
}

export class Room {
  private ctx: DurableObjectState
  private data: RoomData | null = null

  constructor(ctx: DurableObjectState, _env: Env) {
    this.ctx = ctx
  }

  private async load(): Promise<RoomData | null> {
    if (this.data) return this.data
    const stored = await this.ctx.storage.get<RoomData>('room')
    this.data = stored ?? null
    return this.data
  }

  private async save() {
    if (this.data) await this.ctx.storage.put('room', this.data)
  }

  private players(): PlayerInfo[] {
    if (!this.data) return []
    return Object.values(this.data.players)
  }

  broadcast(msg: unknown, exceptId?: string) {
    const sockets = this.ctx.getWebSockets()
    const text = JSON.stringify(msg)
    for (const ws of sockets) {
      if (exceptId) {
        const att = ws.deserializeAttachment?.() as { playerId?: string } | null
        if (att?.playerId === exceptId) continue
      }
      try {
        ws.send(text)
      } catch {
        // socket may be closing; ignore
      }
    }
  }

  private socketPlayerId(ws: WebSocket): string | null {
    const att = ws.deserializeAttachment?.() as { playerId?: string } | null
    return att?.playerId ?? null
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const path = url.pathname

    if (path === '/create' && request.method === 'POST') {
      const body = await request.json<{ name?: string; playerId?: string; color?: string }>().catch(() => null)
      if (!body || !body.playerId) return json({ error: 'playerId required' }, 400)
      await this.load()
      if (this.data) return json({ error: 'room already exists' }, 409)
      const code = url.searchParams.get('code') ?? ''
      const playerId = body.playerId
      const name = (body.name ?? 'Player').slice(0, 24)
      const color = body.color
      this.data = {
        code,
        hostId: playerId,
        players: { [playerId]: { id: playerId, name, color, joinedAt: Date.now() } },
        state: {},
        createdAt: Date.now(),
      }
      await this.save()
      return json({ ok: true, code, playerId, hostId: playerId, players: this.players() })
    }

    if (path === '/join' && request.method === 'POST') {
      const body = await request.json<{ name?: string; playerId?: string; color?: string }>().catch(() => null)
      if (!body || !body.playerId) return json({ error: 'playerId required' }, 400)
      await this.load()
      if (!this.data) return json({ error: 'room not found' }, 404)
      if (Object.keys(this.data.players).length >= MAX_PLAYERS && !this.data.players[body.playerId]) {
        return json({ error: 'room full' }, 403)
      }
      const playerId = body.playerId
      const name = (body.name ?? 'Player').slice(0, 24)
      const color = body.color
      if (!this.data.players[playerId]) {
        this.data.players[playerId] = { id: playerId, name, color, joinedAt: Date.now() }
      } else {
        this.data.players[playerId].name = name
        if (color) this.data.players[playerId].color = color
      }
      await this.save()
      this.broadcast({ t: 'join', player: this.data.players[playerId] }, playerId)
      return json({ ok: true, code: this.data.code, playerId, hostId: this.data.hostId, players: this.players() })
    }

    if (path === '/info' && request.method === 'GET') {
      await this.load()
      if (!this.data) return json({ error: 'room not found' }, 404)
      return json({ ok: true, code: this.data.code, hostId: this.data.hostId, players: this.players(), state: this.data.state })
    }

    if (path === '/leave' && request.method === 'POST') {
      const body = await request.json<{ playerId?: string }>().catch(() => null)
      if (!body || !body.playerId) return json({ error: 'playerId required' }, 400)
      await this.load()
      if (!this.data) return json({ error: 'room not found' }, 404)
      const pid = body.playerId
      if (this.data.players[pid]) {
        delete this.data.players[pid]
        delete this.data.state[pid]
        await this.save()
        this.broadcast({ t: 'leave', playerId: pid })
        if (this.data.hostId === pid) {
          const remaining = Object.keys(this.data.players)
          this.data.hostId = remaining[0] ?? ''
          await this.save()
          this.broadcast({ t: 'host', hostId: this.data.hostId })
        }
      }
      return json({ ok: true })
    }

    // WebSocket upgrade (only if request came directly to DO)
    if (path === '/ws') {
      const upgrade = request.headers.get('Upgrade')
      if (upgrade?.toLowerCase() !== 'websocket') return json({ error: 'expected websocket' }, 426)
      const playerId = url.searchParams.get('playerId') ?? ''
      await this.load()
      if (!this.data || !this.data.players[playerId]) {
        return json({ error: 'not a member' }, 403)
      }
      const pair = new WebSocketPair()
      const client = pair[0]
      const server = pair[1]
      this.ctx.acceptWebSocket(server)
      server.serializeAttachment({ playerId })
      server.send(JSON.stringify({ t: 'welcome', playerId, code: this.data.code, hostId: this.data.hostId, players: this.players(), state: this.data.state }))
      this.broadcast({ t: 'join', player: this.data.players[playerId] }, playerId)
      return new Response(null, { status: 101, webSocket: client })
    }

    return json({ error: 'not found' }, 404)
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    await this.load()
    if (!this.data) return
    const playerId = this.socketPlayerId(ws)
    if (!playerId || !this.data.players[playerId]) {
      try { ws.close(4001, 'unknown player') } catch {}
      return
    }
    let msg: any
    try {
      msg = typeof message === 'string' ? JSON.parse(message) : null
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return

    if (msg.t === 'ping') {
      try { ws.send(JSON.stringify({ t: 'pong', ts: msg.ts })) } catch {}
      return
    }

    if (msg.t === 'state') {
      const st: PlayerState = {
        id: playerId,
        x: Number(msg.x) || 0,
        z: Number(msg.z) || 0,
        speed: Number(msg.speed) || 0,
        vx: Number(msg.vx) || 0,
        nitro: Number(msg.nitro) || 0,
        boosting: !!msg.boosting,
        color: msg.color ?? undefined,
        phase: msg.phase === 'playing' || msg.phase === 'paused' || msg.phase === 'over' || msg.phase === 'menu' ? msg.phase : 'playing',
        distance: Number(msg.distance) || 0,
        score: Number(msg.score) || 0,
        updatedAt: Date.now(),
      }
      // State is live-only: broadcasting 20 updates a second per player must
      // not hit Durable Object storage on every message.
      this.data.state[playerId] = st
      this.broadcast({ t: 'state', ...st }, playerId)
      return
    }

    if (msg.t === 'chat') {
      const text = String(msg.text ?? '').slice(0, 200)
      if (text) this.broadcast({ t: 'chat', playerId, name: this.data.players[playerId].name, text, ts: Date.now() })
      return
    }
  }

  async webSocketClose(ws: WebSocket, _code: number, _reason: string, _wasClean: boolean) {
    const playerId = this.socketPlayerId(ws)
    if (playerId) this.broadcast({ t: 'disconnect', playerId })
  }

  async webSocketError(ws: WebSocket, _error: unknown) {
    const playerId = this.socketPlayerId(ws)
    if (playerId) this.broadcast({ t: 'disconnect', playerId })
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

type Env = {
  ASSETS: Fetcher
  ROOM: DurableObjectNamespace
}
