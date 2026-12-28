// Multiplayer client: room create/join/leave, WebSocket connection, state sync.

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

export interface RoomSnapshot {
  code: string
  hostId: string
  players: PlayerInfo[]
  state: Record<string, PlayerState>
}

const STORAGE_KEY = 'corniche-multi-v1'

export interface StoredSession {
  code: string
  playerId: string
  name: string
}

export function loadSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const p = JSON.parse(raw)
    if (p && typeof p.code === 'string' && typeof p.playerId === 'string') return p
  } catch {
    // ignore
  }
  return null
}

export function saveSession(s: StoredSession) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
  } catch {
    // ignore
  }
}

export function clearSession() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}

export type MultiEvent =
  | { t: 'welcome'; playerId: string; code: string; hostId: string; players: PlayerInfo[]; state: Record<string, PlayerState> }
  | { t: 'join'; player: PlayerInfo }
  | { t: 'leave'; playerId: string }
  | { t: 'host'; hostId: string }
  | { t: 'state'; id: string; x: number; z: number; speed: number; vx: number; nitro: number; boosting: boolean; phase: PlayerState['phase']; distance: number; score: number; updatedAt: number }
  | { t: 'disconnect'; playerId: string }
  | { t: 'chat'; playerId: string; name: string; text: string; ts: number }
  | { t: 'pong'; ts: number }

export class MultiplayerClient {
  code = ''
  playerId = ''
  name = ''
  hostId = ''
  players: PlayerInfo[] = []
  state: Record<string, PlayerState> = {}
  connected = false
  ws: WebSocket | null = null
  onEvent: (e: MultiEvent) => void = () => {}
  onClose: () => void = () => {}
  // Reconnection support.
  private reconnectAttempts = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private shouldReconnect = true
  private autoReconnect = true

  async createRoom(name: string, color?: string): Promise<{ code: string; playerId: string }> {
    const res = await fetch('/rooms/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, color }),
    })
    const data = (await res.json()) as any
    if (!res.ok) throw new Error(data?.error ?? 'create failed')
    this.code = data.code
    this.playerId = data.playerId
    this.name = name
    this.hostId = data.hostId
    this.players = data.players ?? []
    saveSession({ code: this.code, playerId: this.playerId, name })
    return { code: this.code, playerId: this.playerId }
  }

  async joinRoom(code: string, name: string, playerId?: string, color?: string): Promise<{ code: string; playerId: string }> {
    const res = await fetch('/rooms/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, name, playerId, color }),
    })
    const data = (await res.json()) as any
    if (!res.ok) throw new Error(data?.error ?? 'join failed')
    this.code = data.code
    this.playerId = data.playerId
    this.name = name
    this.hostId = data.hostId
    this.players = data.players ?? []
    saveSession({ code: this.code, playerId: this.playerId, name })
    return { code: this.code, playerId: this.playerId }
  }

  async leaveRoom() {
    if (!this.code || !this.playerId) return
    try {
      await fetch('/rooms/leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: this.code, playerId: this.playerId }),
      })
    } catch {
      // ignore
    }
    this.closeSocket()
    clearSession()
  }

  connect() {
    if (!this.code || !this.playerId) return
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const url = `${proto}//${location.host}/rooms/ws?code=${encodeURIComponent(this.code)}&playerId=${encodeURIComponent(this.playerId)}`
    const ws = new WebSocket(url)
    this.ws = ws
    ws.onopen = () => {
      this.connected = true
      this.reconnectAttempts = 0
    }
    ws.onmessage = (ev) => {
      let msg: any
      try {
        msg = JSON.parse(ev.data)
      } catch {
        return
      }
      if (msg.t === 'welcome') {
        this.hostId = msg.hostId
        this.players = msg.players ?? []
        this.state = msg.state ?? {}
        this.onEvent(msg as MultiEvent)
      } else if (msg.t === 'join') {
        if (!this.players.find((p) => p.id === msg.player.id)) this.players.push(msg.player)
        this.onEvent(msg as MultiEvent)
      } else if (msg.t === 'leave') {
        this.players = this.players.filter((p) => p.id !== msg.playerId)
        delete this.state[msg.playerId]
        this.onEvent(msg as MultiEvent)
      } else if (msg.t === 'host') {
        this.hostId = msg.hostId
        this.onEvent(msg as MultiEvent)
      } else if (msg.t === 'state') {
        const st: PlayerState = {
          id: msg.id,
          x: msg.x,
          z: msg.z,
          speed: msg.speed,
          vx: msg.vx,
          nitro: msg.nitro,
          boosting: msg.boosting,
          phase: msg.phase,
          distance: msg.distance,
          score: msg.score,
          updatedAt: msg.updatedAt,
        }
        this.state[st.id] = st
        this.onEvent(msg as MultiEvent)
      } else if (msg.t === 'disconnect') {
        this.onEvent(msg as MultiEvent)
      } else if (msg.t === 'chat') {
        this.onEvent(msg as MultiEvent)
      } else if (msg.t === 'pong') {
        this.onEvent(msg as MultiEvent)
      }
    }
    ws.onclose = () => {
      this.connected = false
      this.ws = null
      this.onClose()
      // Attempt reconnection with exponential backoff.
      if (this.shouldReconnect && this.autoReconnect) {
        this.scheduleReconnect()
      }
    }
    ws.onerror = () => {
      this.connected = false
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return
    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 16000)
    this.reconnectAttempts++
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.reconnect()
    }, delay)
  }

  private reconnect() {
    if (this.connected) return
    try {
      this.connect()
    } catch {
      this.scheduleReconnect()
    }
  }

  stopReconnect() {
    this.shouldReconnect = false
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  closeSocket() {
    // A closed socket must not schedule a reconnect after leaving a room.
    this.autoReconnect = false
    this.stopReconnect()
    try {
      this.ws?.close()
    } catch {
      // ignore
    }
    this.ws = null
    this.connected = false
  }

  sendState(state: Partial<PlayerState>) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
    this.ws.send(JSON.stringify({ t: 'state', ...state }))
  }

  sendPing() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
    this.ws.send(JSON.stringify({ t: 'ping', ts: Date.now() }))
  }
}
