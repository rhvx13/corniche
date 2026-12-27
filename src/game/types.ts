import type { GameMode } from './modes'

export type Phase = 'menu' | 'playing' | 'paused' | 'over'
export type Control = 'left' | 'right' | 'brake' | 'boost' | 'gas'
export type Tone = 'amber' | 'mint' | 'red' | 'cream'
export type GameEventKind = 'checkpoint' | 'nearmiss' | 'crash' | 'combo' | 'boost' | 'countdown' | 'mode'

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
  timeTotal: number
  distance: number
  checkpoint: number
  nextCheckpoint: number
  nitro: number
  boosting: boolean
  combo: number
  comboTime: number
  coins: number
  topSpeed: number
  mode: GameMode
  countdown: number
  raceTime: number
  raceProgress: number
  rivalGap: number
  challengeTitle: string
  challengeProgress: number
  challengeGoal: number
  challengeDone: boolean
}

export const EMPTY_STATS: Stats = {
  score: 0,
  speed: 0,
  time: 42,
  timeTotal: 42,
  distance: 0,
  checkpoint: 0,
  nextCheckpoint: 600,
  nitro: 40,
  boosting: false,
  combo: 0,
  comboTime: 0,
  coins: 0,
  topSpeed: 0,
  mode: 'endless',
  countdown: 0,
  raceTime: 0,
  raceProgress: 0,
  rivalGap: 0,
  challengeTitle: '',
  challengeProgress: 0,
  challengeGoal: 0,
  challengeDone: false,
}

export interface RunResult {
  score: number
  distance: number
  topSpeed: number
  checkpoints: number
  coins: number
  nearMisses: number
  mode: GameMode
  won: boolean
  raceTime: number
  challengeId?: string
  challengeTitle?: string
  challengeDone: boolean
  challengeProgress: number
  challengeGoal: number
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
