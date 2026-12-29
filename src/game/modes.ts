export type GameMode = 'free' | 'endless' | 'race' | 'challenge'
export type ControlScheme = 'auto' | 'manual' | 'drag' | 'tilt' | 'onehand'

export type GraphicsPreset = 'performance' | 'balanced' | 'high' | 'ultra'

export const MODE_LABELS: Record<GameMode, string> = {
  free: 'قيادة حرة',
  endless: 'تحدي الوقت',
  race: 'سباق',
  challenge: 'تحدي',
}

export const CONTROL_SCHEME_LABELS: Record<ControlScheme, string> = {
  auto: 'تلقائي',
  manual: 'يدوي',
  drag: 'سحب',
  tilt: 'إمالة',
  onehand: 'يد واحدة',
}

export const CONTROL_SCHEME_HINTS: Record<ControlScheme, string> = {
  auto: 'السيارة كتسوق بوحدها. نتا كتوجّه، تفرّن، وتدوز النيترو.',
  manual: 'كتسوق بالغاز. زيد الفران والنيترو فاش تحتاجهم.',
  drag: 'اسحب صبعك يمين ولا يسار باش توجّه. السيارة كتسوق بوحدها.',
  tilt: 'أَمِل الهاتف يمين ولا يسار باش توجّه. السيارة كتسوق بوحدها.',
  onehand: 'يد واحدة: توجّه يمين/يسار + نيترو. السيارة كتسوق بوحدها.',
}

/** Each mode starts with its own default control scheme. */
export const MODE_SCHEME: Record<GameMode, ControlScheme> = {
  free: 'manual',
  endless: 'auto',
  race: 'manual',
  challenge: 'drag',
}

export const RACE = {
  /** Race length in metres. */
  goal: 1600,
  /** Base speed of the rival car in m/s. */
  rivalPace: 39.5,
  /** Seconds of the start countdown. */
  countdown: 3.2,
}

export type ChallengeKind = 'coins' | 'nearMiss' | 'topSpeed' | 'noCrash' | 'checkpoints'

export interface ChallengeDef {
  id: string
  title: string
  detail: string
  kind: ChallengeKind
  goal: number
  time: number
}

export const CHALLENGES: ChallengeDef[] = [
  { id: 'coins', title: 'جامع العملات', detail: 'لمّ 12 عملة قبل ما يسالي الوقت', kind: 'coins', goal: 12, time: 50 },
  { id: 'nearmiss', title: 'تجاوزات خطرة', detail: 'دوز 10 سيارات بلا ما تخبط فيهم', kind: 'nearMiss', goal: 10, time: 55 },
  { id: 'nocrash', title: 'بلا طيحة', detail: 'بقى 40 ثانية بلا خبطة', kind: 'noCrash', goal: 40, time: 40 },
  { id: 'speed', title: 'وحش السرعة', detail: 'وصل 220 كم/س', kind: 'topSpeed', goal: 220, time: 45 },
  { id: 'checkpoints', title: 'محطات', detail: 'دوز 3 محطات تفتيش', kind: 'checkpoints', goal: 3, time: 70 },
]

export function getChallenge(id: string | undefined): ChallengeDef | undefined {
  return CHALLENGES.find((c) => c.id === id)
}

/** Deterministic challenge of the day. It changes once per day. */
export function dailyChallenge(now: number = Date.now()): ChallengeDef {
  const day = Math.floor(now / 86400000)
  return CHALLENGES[day % CHALLENGES.length]
}
