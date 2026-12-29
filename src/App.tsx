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
import { MenuScreen, type ModeRecords } from './ui/MenuScreen'
import { ErrorScreen, Loader, PauseScreen, ResultScreen } from './ui/Overlays'
import { TouchControls } from './ui/TouchControls'
import { VEHICLE_CATALOGUE, type VehicleId } from './game/vehicleCatalogue'
import { MODE_SCHEME, dailyChallenge, type ControlScheme, type GameMode, type GraphicsPreset } from './game/modes'

const BEST_KEY = 'corniche-best-v1'
const MUTE_KEY = 'corniche-muted-v1'
const VEHICLE_KEY = 'corniche-vehicle-v1'
const SCHEME_KEY = 'corniche-control-v1'
const RECORDS_KEY = 'corniche-records-v1'
const KEYS_KEY = 'corniche-keys-v1'
const GRAPHICS_KEY = 'corniche-graphics-v1'
const CAMERA_HEIGHT_KEY = 'corniche-camera-height-v1'
const GUIDE_KEY = 'corniche-guide-v1'

// Default vehicle if none selected: the high-poly GLB sedan.
const DEFAULT_VEHICLE: VehicleId = 'mint_realistic_modern_sedan'

const DEFAULT_RECORDS: ModeRecords = { raceBest: null, challenges: {} }

function loadVehicle(): VehicleId {
  try {
    const raw = localStorage.getItem(VEHICLE_KEY)
    if (raw === 'procedural_default') {
      localStorage.setItem(VEHICLE_KEY, DEFAULT_VEHICLE)
      return DEFAULT_VEHICLE
    }
    if (raw && VEHICLE_CATALOGUE.some((v) => v.id === raw && v.id.startsWith('mint_') && v.source === 'glb-yup')) return raw as VehicleId
  } catch {
    // Storage can be blocked; use the external CC0 3D sedan.
  }
  return DEFAULT_VEHICLE
}

function loadScheme(): ControlScheme {
  try {
    const raw = localStorage.getItem(SCHEME_KEY)
    if (raw === 'auto' || raw === 'manual' || raw === 'drag' || raw === 'tilt' || raw === 'onehand') return raw
  } catch {
    // ignore
  }
  return 'manual'
}

function loadGraphicsPreset(): GraphicsPreset {
  try {
    const raw = localStorage.getItem(GRAPHICS_KEY)
    if (raw === 'performance' || raw === 'balanced' || raw === 'high' || raw === 'ultra') return raw
  } catch {
    // ignore
  }
  return 'high'
}

function loadGuide(): boolean {
  try {
    return localStorage.getItem(GUIDE_KEY) !== '0'
  } catch {
    return true
  }
}

function loadCameraHeight(): number {
  try {
    const value = Number(localStorage.getItem(CAMERA_HEIGHT_KEY))
    if (Number.isFinite(value)) return Math.max(0, Math.min(1.5, value))
  } catch {
    // ignore
  }
  return 0.35
}

function loadRecords(): ModeRecords {
  try {
    const raw = JSON.parse(localStorage.getItem(RECORDS_KEY) ?? 'null') as Partial<ModeRecords> | null
    if (raw && typeof raw === 'object') {
      return {
        raceBest: typeof raw.raceBest === 'number' ? raw.raceBest : null,
        challenges: raw.challenges && typeof raw.challenges === 'object' ? raw.challenges : {},
      }
    }
  } catch {
    // ignore
  }
  return DEFAULT_RECORDS
}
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

const DEFAULT_KEY_MAP: Record<string, Control> = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowDown: 'brake',
  KeyS: 'brake',
  ArrowUp: 'gas',
  KeyW: 'gas',
  Space: 'gas',
  ShiftLeft: 'boost',
  ShiftRight: 'boost',
}

const VALID_CONTROLS: Control[] = ['left', 'right', 'brake', 'boost', 'gas']

function loadKeyMap(): Record<string, Control> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEYS_KEY) ?? 'null') as Record<string, unknown> | null
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      // Keep the saved map exactly as the player set it (remapped keys stay
      // removed); only drop entries with an unknown control name.
      const clean: Record<string, Control> = {}
      for (const [code, control] of Object.entries(raw)) {
        if (VALID_CONTROLS.includes(control as Control)) clean[code] = control as Control
      }
      if (Object.keys(clean).length > 0) return clean
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_KEY_MAP }
}

const ALL_CONTROLS: Control[] = ['left', 'right', 'brake', 'boost']

export function App() {
  const mountRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<GameEngine | null>(null)
  const timersRef = useRef<Set<number>>(new Set())

  const [phase, setPhase] = useState<Phase>('menu')
  const phaseRef = useRef<Phase>('menu')

  // Vehicle selection state (persisted in localStorage)
  const [selectedVehicleId, setSelectedVehicleId] = useState<VehicleId>(() => loadVehicle())

  // Game mode, challenge and control scheme state
  const [mode, setMode] = useState<GameMode>('free')
  const [todayChallenge] = useState(() => dailyChallenge())
  const [challengeId, setChallengeId] = useState<string>(() => dailyChallenge().id)
  const [controlScheme, setControlScheme] = useState<ControlScheme>(() => loadScheme())
  const [graphicsPreset, setGraphicsPreset] = useState<GraphicsPreset>(() => loadGraphicsPreset())
  const [guideEnabled, setGuideEnabled] = useState<boolean>(() => loadGuide())
  const [cameraHeight, setCameraHeight] = useState<number>(() => loadCameraHeight())
  const [keyMap, setKeyMap] = useState<Record<string, Control>>(() => loadKeyMap())
  const [online, setOnline] = useState<boolean>(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  const [records, setRecords] = useState<ModeRecords>(() => loadRecords())
  const recordsRef = useRef<ModeRecords>(records)
  recordsRef.current = records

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
    const prevBest = bestRef.current
    let isRecord = false

    if (raw.mode === 'endless' || raw.mode === 'free') {
      const next: Best = {
        score: Math.max(prevBest.score, raw.score),
        distance: Math.max(prevBest.distance, raw.distance),
      }
      bestRef.current = next
      setBest(next)
      try {
        localStorage.setItem(BEST_KEY, JSON.stringify(next))
      } catch {
        // ignore storage failures
      }
      isRecord = raw.score > prevBest.score
    } else if (raw.mode === 'race') {
      if (raw.won) {
        const prev = recordsRef.current.raceBest
        isRecord = prev === null || raw.raceTime < prev
        if (isRecord) {
          const next: ModeRecords = { ...recordsRef.current, raceBest: Math.round(raw.raceTime * 100) / 100 }
          recordsRef.current = next
          setRecords(next)
          try {
            localStorage.setItem(RECORDS_KEY, JSON.stringify(next))
          } catch {
            // ignore
          }
        }
      }
    } else if (raw.mode === 'challenge' && raw.won && raw.challengeId) {
      isRecord = true
      if (!recordsRef.current.challenges[raw.challengeId]) {
        const next: ModeRecords = {
          ...recordsRef.current,
          challenges: { ...recordsRef.current.challenges, [raw.challengeId]: true },
        }
        recordsRef.current = next
        setRecords(next)
        try {
          localStorage.setItem(RECORDS_KEY, JSON.stringify(next))
        } catch {
          // ignore
        }
      }
    }

    setResult({ ...raw, isRecord, bestScore: bestRef.current.score })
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

  // Persist the selected vehicle and preview it in the menu scene.
  useEffect(() => {
    try {
      localStorage.setItem(VEHICLE_KEY, selectedVehicleId)
    } catch {
      // ignore
    }
    if (!ready || phase !== 'menu') return
    engineRef.current?.setVehicle(selectedVehicleId).catch((err) => {
      console.error(err)
      setError('ما قدرناش نحملو موديل السيارة ثلاثي الأبعاد. تأكد من الإنترنت وعاود المحاولة.')
    })
  }, [selectedVehicleId, ready, phase])

  // Save the control scheme and react to network changes.
  useEffect(() => {
    try {
      localStorage.setItem(SCHEME_KEY, controlScheme)
    } catch {
      // ignore
    }
  }, [controlScheme])

  useEffect(() => {
    try { localStorage.setItem(GRAPHICS_KEY, graphicsPreset) } catch { /* ignore */ }
    engineRef.current?.setGraphicsPreset(graphicsPreset)
  }, [graphicsPreset, ready])

  useEffect(() => {
    try { localStorage.setItem(GUIDE_KEY, guideEnabled ? '1' : '0') } catch { /* ignore */ }
    engineRef.current?.setGuideEnabled(guideEnabled)
  }, [guideEnabled, ready])

  useEffect(() => {
    try { localStorage.setItem(CAMERA_HEIGHT_KEY, String(cameraHeight)) } catch { /* ignore */ }
    engineRef.current?.setCameraHeight(cameraHeight)
  }, [cameraHeight, ready])

  useEffect(() => {
    try {
      localStorage.setItem(KEYS_KEY, JSON.stringify(keyMap))
    } catch {
      // ignore
    }
  }, [keyMap])

  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])

  const changeMode = useCallback((next: GameMode) => {
    setMode(next)
    // Every mode has its own default control scheme.
    setControlScheme(MODE_SCHEME[next])
  }, [])

  const beginRun = useCallback(async () => {
    clearEvents()
    setResult(null)
    if (controlScheme === 'tilt') {
      // iOS needs an explicit permission ask from a user gesture.
      const orientation = window.DeviceOrientationEvent as unknown as
        | { requestPermission?: () => Promise<string> }
        | undefined
      if (typeof orientation?.requestPermission === 'function') {
        try {
          await orientation.requestPermission()
        } catch {
          // Refused: the other touch controls still work.
        }
      }
    }
    const engine = engineRef.current
    if (engine) {
      engine.setControlScheme(controlScheme)
      try {
        await engine.setVehicle(selectedVehicleId)
      } catch (err) {
        console.error(err)
        setError('ما قدرناش نحملو موديل السيارة ثلاثي الأبعاد. تأكد من الإنترنت وعاود المحاولة.')
        return
      }
      engine.startRun(mode, mode === 'challenge' ? challengeId : undefined)
    }
    goPhase('playing')
  }, [clearEvents, goPhase, selectedVehicleId, mode, challengeId, controlScheme])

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

  // Tilt steering: device orientation drives analog steer.
  useEffect(() => {
    if (controlScheme !== 'tilt') return
    const handler = (e: DeviceOrientationEvent) => {
      const gamma = (e as DeviceOrientationEvent & { gamma?: number | null }).gamma
      if (typeof gamma !== 'number') return
      const value = Math.max(-1, Math.min(1, gamma / 30))
      engineRef.current?.setAnalogSteer(value)
    }
    window.addEventListener('deviceorientation', handler)
    return () => {
      window.removeEventListener('deviceorientation', handler)
      engineRef.current?.setAnalogSteer(null)
    }
  }, [controlScheme])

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
      const control = keyMap[e.code]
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
      const control = keyMap[e.code]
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
  }, [pauseGame, resumeGame, keyMap])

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
        <MenuScreen
          best={best}
          muted={muted}
          online={online}
          onStart={beginRun}
          onToggleMute={toggleMute}
          onMultiplayer={startMultiplayer}
          selectedVehicleId={selectedVehicleId}
          onVehicleChange={setSelectedVehicleId}
          mode={mode}
          onModeChange={changeMode}
          challengeId={challengeId}
          onChallengeChange={setChallengeId}
          dailyChallengeId={todayChallenge.id}
          controlScheme={controlScheme}
          onControlSchemeChange={setControlScheme}
          graphicsPreset={graphicsPreset}
          onGraphicsPresetChange={setGraphicsPreset}
          guideEnabled={guideEnabled}
          onGuideChange={setGuideEnabled}
          cameraHeight={cameraHeight}
          onCameraHeightChange={setCameraHeight}
          records={records}
          keyMap={keyMap}
          onKeyMapChange={setKeyMap}
        />
      )}

      {ready && !error && inGame && (
        <Hud stats={stats} muted={muted} onPause={pauseGame} onToggleMute={toggleMute} />
      )}

      {ready && !error && phase === 'playing' && (
        <TouchControls
          boosting={stats.boosting}
          scheme={controlScheme}
          onControl={setControl}
          onAnalogSteer={(value) => engineRef.current?.setAnalogSteer(value)}
        />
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

      {/* Multiplayer overlay is only shown in the multiplayer menu/lobby.
          It must never cover the live 3D driving scene or the result screen. */}
      {multiMode && phase === 'menu' && (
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
