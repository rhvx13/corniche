import { useCallback, useEffect, useRef, useState } from 'react'

import { GameEngine } from './game/engine'
import { MultiplayerClient } from './multiplayer/client'
import {
  EMPTY_STATS,
  type Best,
  type Control,
  type GameEvent,
  type Phase,
  type ResultView,
  type RunResult,
  type Stats,
} from './game/types'
import { Hud } from './ui/Hud'
import { MenuScreen } from './ui/MenuScreen'
import { ErrorScreen, Loader, PauseScreen, ResultScreen } from './ui/Overlays'
import { TouchControls } from './ui/TouchControls'

const BEST_KEY = 'corniche-best-v1'
const MUTE_KEY = 'corniche-muted-v1'

function loadBest(): Best {
  try {
    const raw = JSON.parse(localStorage.getItem(BEST_KEY) ?? 'null') as Partial<Best> | null
    if (raw && typeof raw.score === 'number' && typeof raw.distance === 'number') {
      return { score: Math.max(0, Math.floor(raw.score)), distance: Math.max(0, Math.floor(raw.distance)) }
    }
  } catch {
    // Storage can be blocked; the game still works without saved scores.
  }
  return { score: 0, distance: 0 }
}

function loadMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}

const KEY_MAP: Record<string, Control> = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowDown: 'brake',
  KeyS: 'brake',
  ShiftLeft: 'boost',
  ShiftRight: 'boost',
}

const ALL_CONTROLS: Control[] = ['left', 'right', 'brake', 'boost']

export function App() {
  const mountRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<GameEngine | null>(null)
  const timersRef = useRef<Set<number>>(new Set())

  const [phase, setPhase] = useState<Phase>('menu')
  const phaseRef = useRef<Phase>('menu')

  // Multiplayer state
  const [multiMode, setMultiMode] = useState(false)
  const [multiScreen, setMultiScreen] = useState<'menu' | 'create' | 'join' | 'lobby'>('menu')
  const [multiCode, setMultiCode] = useState('')
  const [multiJoinCode, setMultiJoinCode] = useState('')
  const [multiName, setMultiName] = useState('Player')
  const [multiError, setMultiError] = useState<string | null>(null)
  const [multiLoading, setMultiLoading] = useState(false)
  const [multiPlayers, setMultiPlayers] = useState<Array<{ id: string; name: string; joinedAt: number }>>([])
  const [multiHostId, setMultiHostId] = useState('')
  const multiClientRef = useRef<MultiplayerClient | null>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [stats, setStats] = useState<Stats>(EMPTY_STATS)
  const [events, setEvents] = useState<GameEvent[]>([])
  const [result, setResult] = useState<ResultView | null>(null)
  const [best, setBest] = useState<Best>(() => loadBest())
  const bestRef = useRef<Best>(best)
  const [muted, setMuted] = useState<boolean>(() => loadMuted())
  const mutedRef = useRef(muted)

  const goPhase = useCallback((next: Phase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const clearEvents = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id))
    timersRef.current.clear()
    setEvents([])
  }, [])

  const pushEvent = useCallback((event: GameEvent) => {
    setEvents((prev) => [...prev.slice(-2), event])
    const id = window.setTimeout(() => {
      timersRef.current.delete(id)
      setEvents((prev) => prev.filter((x) => x.id !== event.id))
    }, 1400)
    timersRef.current.add(id)
  }, [])

  const handleEnd = useCallback((raw: RunResult) => {
    const prev = bestRef.current
    const next: Best = {
      score: Math.max(prev.score, raw.score),
      distance: Math.max(prev.distance, raw.distance),
    }
    bestRef.current = next
    setBest(next)
    try {
      localStorage.setItem(BEST_KEY, JSON.stringify(next))
    } catch {
      // ignore storage failures
    }
    setResult({ ...raw, isRecord: raw.score > prev.score, bestScore: next.score })
    clearEvents()
    goPhase('over')
  }, [clearEvents, goPhase])

  // Latest callbacks for the engine, which is created only once.
  const callbacksRef = useRef({
    onStats: (s: Stats) => setStats(s),
    onEvent: (e: GameEvent) => pushEvent(e),
    onEnd: (r: RunResult) => handleEnd(r),
    onReady: () => setReady(true),
    onError: (m: string) => setError(m),
  })
  callbacksRef.current = {
    onStats: (s) => setStats(s),
    onEvent: (e) => pushEvent(e),
    onEnd: (r) => handleEnd(r),
    onReady: () => setReady(true),
    onError: (m) => setError(m),
  }

  useEffect(() => {
    const mount = mountRef.current
    if (!mount) return
    setReady(false)
    let engine: GameEngine | null = null
    try {
      engine = new GameEngine(mount, {
        onStats: (s) => callbacksRef.current.onStats(s),
        onEvent: (e) => callbacksRef.current.onEvent(e),
        onEnd: (r) => callbacksRef.current.onEnd(r),
        onReady: () => callbacksRef.current.onReady(),
        onError: (m) => callbacksRef.current.onError(m),
      })
      engineRef.current = engine
      engine.setMuted(mutedRef.current)
    } catch (err) {
      console.error(err)
      setError('المتصفح ما قدرش يشغّل الرسم ثلاثي الأبعاد. جرّب Chrome ولا Firefox حديث، وتأكد من تفعيل WebGL.')
    }
    return () => {
      engineRef.current = null
      engine?.destroy()
    }
  }, [])

  useEffect(() => () => {
    timersRef.current.forEach((id) => window.clearTimeout(id))
    timersRef.current.clear()
  }, [])

  useEffect(() => {
    mutedRef.current = muted
    engineRef.current?.setMuted(muted)
    try {
      localStorage.setItem(MUTE_KEY, muted ? '1' : '0')
    } catch {
      // ignore
    }
  }, [muted])

  const beginRun = useCallback(() => {
    clearEvents()
    setResult(null)
    goPhase('playing')
    engineRef.current?.startRun()
  }, [clearEvents, goPhase])

  const goMenu = useCallback(() => {
    clearEvents()
    setResult(null)
    goPhase('menu')
    engineRef.current?.enterMenu()
  }, [clearEvents, goPhase])

  const pauseGame = useCallback(() => {
    if (phaseRef.current !== 'playing') return
    goPhase('paused')
    engineRef.current?.setPaused(true)
  }, [goPhase])

  const resumeGame = useCallback(() => {
    if (phaseRef.current !== 'paused') return
    engineRef.current?.setPaused(false)
    goPhase('playing')
  }, [goPhase])

  const setControl = useCallback((control: Control, pressed: boolean) => {
    engineRef.current?.setControl(control, pressed)
  }, [])

  const toggleMute = useCallback(() => {
    setMuted((m) => !m)
  }, [])

  // Multiplayer handlers
  const startMultiplayer = useCallback(() => {
    setMultiMode(true)
    setMultiScreen('menu')
    setMultiError(null)
  }, [])

  const cancelMultiplayer = useCallback(() => {
    setMultiMode(false)
    setMultiScreen('menu')
    setMultiError(null)
    multiClientRef.current?.closeSocket()
    multiClientRef.current = null
  }, [])

  const createRoom = useCallback(async () => {
    setMultiLoading(true)
    setMultiError(null)
    try {
      const client = new MultiplayerClient()
      const { code } = await client.createRoom(multiName, '#ff7326')
      multiClientRef.current = client
      setMultiCode(code)
      setMultiPlayers(client.players)
      setMultiHostId(client.hostId)
      setMultiScreen('lobby')
      // connect websocket
      client.onEvent = (e) => {
        if (e.t === 'join') {
          setMultiPlayers((prev) => prev.find((p) => p.id === e.player.id) ? prev : [...prev, e.player])
        } else if (e.t === 'leave') {
          setMultiPlayers((prev) => prev.filter((p) => p.id !== e.playerId))
        } else if (e.t === 'host') {
          setMultiHostId(e.hostId)
        } else if (e.t === 'state') {
          // update remote players in engine
          const others = client.players.filter((p) => p.id !== client.playerId)
          engineRef.current?.setRemotePlayers(
            others.map((p) => {
              const st = client.state[p.id]
              return {
                id: p.id,
                name: p.name,
                color: p.color ?? st?.color,
                x: st?.x ?? 0,
                z: st?.z ?? 0,
                vx: st?.vx ?? 0,
                nitro: st?.nitro ?? 40,
                boosting: st?.boosting ?? false,
                boostAmount: 0,
              }
            }),
          )
        }
      }
      client.connect()
    } catch (err) {
      setMultiError(err instanceof Error ? err.message : 'Failed to create room')
    } finally {
      setMultiLoading(false)
    }
  }, [multiName])

  const joinRoom = useCallback(async () => {
    setMultiLoading(true)
    setMultiError(null)
    try {
      const client = new MultiplayerClient()
      const { code } = await client.joinRoom(multiJoinCode, multiName, undefined, '#ff7326')
      multiClientRef.current = client
      setMultiCode(code)
      setMultiPlayers(client.players)
      setMultiHostId(client.hostId)
      setMultiScreen('lobby')
      client.onEvent = (e) => {
        if (e.t === 'join') {
          setMultiPlayers((prev) => prev.find((p) => p.id === e.player.id) ? prev : [...prev, e.player])
        } else if (e.t === 'leave') {
          setMultiPlayers((prev) => prev.filter((p) => p.id !== e.playerId))
        } else if (e.t === 'host') {
          setMultiHostId(e.hostId)
        } else if (e.t === 'state') {
          const others = client.players.filter((p) => p.id !== client.playerId)
          engineRef.current?.setRemotePlayers(
            others.map((p) => {
              const st = client.state[p.id]
              return {
                id: p.id,
                name: p.name,
                color: p.color ?? st?.color,
                x: st?.x ?? 0,
                z: st?.z ?? 0,
                vx: st?.vx ?? 0,
                nitro: st?.nitro ?? 40,
                boosting: st?.boosting ?? false,
                boostAmount: 0,
              }
            }),
          )
        }
      }
      client.connect()
    } catch (err) {
      setMultiError(err instanceof Error ? err.message : 'Failed to join room')
    } finally {
      setMultiLoading(false)
    }
  }, [multiJoinCode, multiName])

  const startMultiplayerGame = useCallback(() => {
    const client = multiClientRef.current
    if (!client) return
    clearEvents()
    setResult(null)
    goPhase('playing')
    engineRef.current?.startRun()
    // start sending state updates
    const interval = window.setInterval(() => {
      if (phaseRef.current !== 'playing') return
      const engine = engineRef.current
      if (!engine) return
      const ms = engine.getMultiplayerState()
      client.sendState({
        id: client.playerId,
        x: ms.x,
        z: ms.z,
        speed: ms.speed,
        vx: ms.vx,
        nitro: ms.nitro,
        boosting: ms.boosting,
        color: '#ff7326',
        phase: ms.phase,
        distance: ms.distance,
        score: ms.score,
        updatedAt: Date.now(),
      })
    }, 50)
    timersRef.current.add(interval)
  }, [clearEvents, goPhase])

  const leaveMultiplayer = useCallback(() => {
    multiClientRef.current?.leaveRoom()
    multiClientRef.current = null
    setMultiMode(false)
    setMultiScreen('menu')
    setMultiPlayers([])
    setMultiCode('')
    engineRef.current?.setRemotePlayers([])
  }, [])
  // mark as used
  void leaveMultiplayer

  // Keyboard input.
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const control = KEY_MAP[e.code]
      if (control) {
        if (phaseRef.current === 'playing') {
          e.preventDefault()
          engineRef.current?.setControl(control, true)
        }
        return
      }
      if (e.repeat) return
      if (e.code === 'KeyP' || e.code === 'Escape') {
        if (phaseRef.current === 'playing') {
          e.preventDefault()
          pauseGame()
        } else if (phaseRef.current === 'paused') {
          e.preventDefault()
          resumeGame()
        }
      }
    }
    const onUp = (e: KeyboardEvent) => {
      const control = KEY_MAP[e.code]
      if (control) engineRef.current?.setControl(control, false)
    }
    const onBlur = () => {
      ALL_CONTROLS.forEach((c) => engineRef.current?.setControl(c, false))
    }
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [pauseGame, resumeGame])

  // Pause when the tab goes to the background.
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden && phaseRef.current === 'playing') pauseGame()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [pauseGame])

  const inGame = phase === 'playing' || phase === 'paused'

  return (
    <main className="game" data-phase={phase}>
      <div
        ref={mountRef}
        className="game-canvas"
        role="img"
        aria-label="حلبة سباق ثلاثية الأبعاد على كورنيش المدينة فالليل"
      />
      <div className="vignette" aria-hidden="true" />

      {ready && !error && phase === 'menu' && (
        <MenuScreen best={best} muted={muted} onStart={beginRun} onToggleMute={toggleMute} onMultiplayer={startMultiplayer} />
      )}

      {ready && !error && inGame && (
        <Hud stats={stats} muted={muted} onPause={pauseGame} onToggleMute={toggleMute} />
      )}

      {ready && !error && phase === 'playing' && (
        <TouchControls boosting={stats.boosting} onControl={setControl} />
      )}

      {phase === 'playing' && events.length > 0 && (
        <div className="feed" role="status" aria-live="polite">
          {events.map((event) => (
            <div key={event.id} className={`feed-item feed-item--${event.tone} feed-item--${event.kind}`}>
              <strong>{event.title}</strong>
              {event.detail && <span>{event.detail}</span>}
            </div>
          ))}
        </div>
      )}

      {ready && !error && phase === 'paused' && (
        <PauseScreen onResume={resumeGame} onRestart={beginRun} onMenu={goMenu} />
      )}

      {ready && !error && phase === 'over' && result && (
        <ResultScreen result={result} onRetry={beginRun} onMenu={goMenu} />
      )}

      {!ready && !error && <Loader />}

      // Multiplayer overlay
      {multiMode && (
        <div className="overlay overlay--multi" style={{ position: 'absolute', inset: 0, background: 'rgba(5, 11, 24, 0.8)' }}>
          {multiScreen === 'menu' && (
            <div style={{ padding: '2rem', color: '#fff' }}>
              <h2 style={{ marginBottom: '1rem' }}>العب مع الأصدقاء</h2>
              <p style={{ marginBottom: '1.5rem' }}>اختر طريقة اللعب</p>
              <button type="button" className="btn btn--primary" onClick={() => setMultiScreen('create')} style={{ width: '100%', marginBottom: '0.8rem' }}>
                room جديد
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => setMultiScreen('join')} style={{ width: '100%', marginBottom: '0.8rem' }}>
                الانضمام لغرفة
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => cancelMultiplayer()}>إلغاء</button>
            </div>
          )}
          {multiScreen === 'create' && (
            <div style={{ padding: '2rem', color: '#fff' }}>
              <h2 style={{ marginBottom: '1rem' }}>إنشاء room</h2>
              <p style={{ marginBottom: '1rem' }}>اسم اللاعب</p>
              <input
                type="text"
                value={multiName}
                onChange={(e) => setMultiName(e.target.value)}
                style={{ width: '100%', padding: '0.6rem', marginBottom: '1rem', background: '#1a1a2e', border: '1px solid #333', color: '#fff', borderRadius: '4px' }}
              />
              {multiLoading && <p style={{ textAlign: 'center' }}>جاري الإنشاء...</p>}
              {multiError && (
                <p style={{ color: '#ff6b6b', textAlign: 'center', marginBottom: '1rem' }}>{multiError}</p>
              )}
              <button type="button" className="btn btn--primary" onClick={createRoom} style={{ width: '100%', marginTop: '1rem' }}>
                إنشائي
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => setMultiScreen('menu')} style={{ width: '100%', marginTop: '0.5rem' }}>
                إلغاء
              </button>
            </div>
          )}
          {multiScreen === 'join' && (
            <div style={{ padding: '2rem', color: '#fff' }}>
              <h2 style={{ marginBottom: '1rem' }}>الانضمام لغرفة</h2>
              <p style={{ marginBottom: '1rem' }}>كود الغرفة</p>
              <input
                type="text"
                value={multiJoinCode}
                onChange={(e) => setMultiJoinCode(e.target.value)}
                style={{ width: '100%', padding: '0.6rem', marginBottom: '1rem', background: '#1a1a2e', border: '1px solid #333', color: '#fff', borderRadius: '4px' }}
              />
              {multiLoading && <p style={{ textAlign: 'center' }}>جاري الانضمام...</p>}
              {multiError && (
                <p style={{ color: '#ff6b6b', textAlign: 'center', marginBottom: '1rem' }}>{multiError}</p>
              )}
              <button type="button" className="btn btn--primary" onClick={joinRoom} style={{ width: '100%', marginTop: '1rem' }}>
                الانضمام
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => setMultiScreen('menu')} style={{ width: '100%', marginTop: '0.5rem' }}>
                إلغاء
              </button>
            </div>
          )}
          {multiScreen === 'lobby' && (
            <div style={{ padding: '2rem', color: '#fff' }}>
              <h2 style={{ marginBottom: '1rem' }}>room: {multiCode}</h2>
              <p style={{ marginBottom: '1rem', fontSize: '0.9rem' }}>اسمي: {multiName}</p>
              <p style={{ marginBottom: '1rem', fontSize: '0.9rem' }}>اسم المضيف: {multiHostId}</p>
              <p style={{ marginBottom: '1.5rem' }}>عدد اللاعبين: {multiPlayers.length}/8</p>
              <div style={{ background: '#1a1a2e', padding: '0.8rem', borderRadius: '4px', marginBottom: '1rem' }}>
                {[...multiPlayers].slice(0, 8).map((p) => (
                  <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: p.id === multiClientRef.current?.playerId ? '#ff7326' : '#777' }} aria-hidden="true" />
                    <span>{p.name}</span>
                  </div>
                ))}
              </div>
              {multiPlayers.length < 8 && (
                <button type="button" className="btn btn--primary" onClick={startMultiplayerGame} style={{ width: '100%', marginTop: '1rem' }}>
                  القيادة ({multiPlayers.length + 1} لاعب)
                </button>
              )}
              <button type="button" className="btn btn--ghost" onClick={() => cancelMultiplayer()} style={{ width: '100%', marginTop: '0.5rem' }}>
                إلغاء
              </button>
            </div>
          )}
        </div>
      )}

      {error && <ErrorScreen message={error} />}
    </main>
  )
}
