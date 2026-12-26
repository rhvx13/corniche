export type Phase = 'menu' | 'playing' | 'paused' | 'over'
export type Control = 'left' | 'right' | 'brake' | 'boost'
export type Tone = 'amber' | 'mint' | 'red' | 'cream'
export type GameEventKind = 'checkpoint' | 'nearmiss' | 'crash' | 'combo' | 'boost'

export interface GameEvent {
  id: number
  kind: GameEventKind
  title: string
  detail?: string
  tone: Tone
}

export interface Stats {
  score: number
  speed: number
  time: number
  distance: number
  checkpoint: number
  nextCheckpoint: number
  nitro: number
  boosting: boolean
  combo: number
  comboTime: number
  coins: number
  topSpeed: number
}

export const EMPTY_STATS: Stats = {
  score: 0,
  speed: 0,
  time: 42,
  distance: 0,
  checkpoint: 0,
  nextCheckpoint: 600,
  nitro: 40,
  boosting: false,
  combo: 0,
  comboTime: 0,
  coins: 0,
  topSpeed: 0,
}

export interface RunResult {
  score: number
  distance: number
  topSpeed: number
  checkpoints: number
  coins: number
  nearMisses: number
}

export interface Best {
  score: number
  distance: number
}

export interface ResultView extends RunResult {
  isRecord: boolean
  bestScore: number
}

export interface EngineCallbacks {
  onStats: (stats: Stats) => void
  onEvent: (event: GameEvent) => void
  onEnd: (result: RunResult) => void
  onReady: () => void
  onError: (message: string) => void
}
