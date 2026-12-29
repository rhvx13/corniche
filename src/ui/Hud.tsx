import { Coins, Flag, Pause, Target, Volume2, VolumeX, Zap } from 'lucide-react'

import type { Stats } from '../game/types'
import { Brand } from './Brand'

interface Props {
  stats: Stats
  muted: boolean
  onPause: () => void
  onToggleMute: () => void
}

const padSpeed = (kmh: number) => String(Math.max(0, Math.min(999, Math.round(kmh)))).padStart(3, '0')

export function Hud({ stats, muted, onPause, onToggleMute }: Props) {
  const race = stats.mode === 'race'
  const challenge = stats.mode === 'challenge'
  const free = stats.mode === 'free'
  const low = !race && !challenge && !free && stats.time <= 10
  const clock = race ? stats.raceTime : stats.time
  const timeText = Math.max(0, clock).toFixed(1).padStart(4, '0')
  const timePct = race
    ? Math.max(0, Math.min(100, stats.raceProgress * 100))
    : stats.timeTotal > 0
      ? Math.max(0, Math.min(100, (stats.time / stats.timeTotal) * 100))
      : 0
  const speedPct = Math.max(0, Math.min(100, (stats.speed / 260) * 100))
  const nitroPct = Math.max(0, Math.min(100, stats.nitro))
  const score = Math.max(0, Math.round(stats.score)).toLocaleString('en-US')
  const comboOn = stats.combo >= 2
  const timeLabel = challenge ? 'الباقي' : 'الوقت'
  const gap = stats.rivalGap

  return (
    <div className="hud">
      <div className="hud-brand">
        <Brand />
      </div>

      <div className="hud-controls">
        <button type="button" className="icon-btn" onClick={onPause} aria-label="وقفة" title="وقفة (Esc)">
          <Pause size={19} />
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleMute}
          aria-label={muted ? 'شغّل الصوت' : 'سكّت الصوت'}
          title={muted ? 'شغّل الصوت' : 'سكّت الصوت'}
        >
          {muted ? <VolumeX size={19} /> : <Volume2 size={19} />}
        </button>
      </div>

      {!free && <div className={`timer-box${low ? ' is-low' : ''}`} aria-label={`${timeLabel} ${timeText} ثانية`}>
        <span className="hud-label">{timeLabel}</span>
        <span className="timer-value">{timeText}</span>
        <span className="timer-track" aria-hidden="true"><i style={{ width: `${timePct}%` }} /></span>
      </div>}

      {race ? (
        <div
          className="cp-pill"
          aria-label={`تقدم السباق ${Math.round(stats.raceProgress * 100)} بالمية، الفارق مع الخصم ${gap} متر`}
        >
          <Flag size={14} aria-hidden="true" />
          <span>السباق</span>
          <b>{Math.round(stats.raceProgress * 100)}%</b>
          <span className={`cp-gap${gap < 0 ? ' is-behind' : ''}`}>
            {gap >= 0 ? `+${gap}` : gap} م
          </span>
        </div>
      ) : free ? (
        <div className="cp-pill" aria-label={`قيادة حرة، المسافة ${stats.distance} متر`}>
          <Flag size={14} aria-hidden="true" /><span>قيادة حرة</span><b>{stats.distance} م</b>
        </div>
      ) : challenge ? (
        <div className="cp-pill" aria-label={`${stats.challengeTitle}: ${stats.challengeProgress} من ${stats.challengeGoal}`}>
          <Target size={14} aria-hidden="true" />
          <span>{stats.challengeTitle}</span>
          <b>
            {Math.round(stats.challengeProgress * 10) / 10}/{stats.challengeGoal}
          </b>
        </div>
      ) : (
        <div className="cp-pill" aria-label={`المحطة الجاية بعد ${stats.nextCheckpoint} متر`}>
          <Flag size={14} aria-hidden="true" />
          <span>المحطة الجاية</span>
          <b>{stats.nextCheckpoint} م</b>
        </div>
      )}

      <div className="score-box">
        <span className="hud-label">النقاط</span>
        <strong className="score-value">{score}</strong>
        <div className="score-meta">
          <span className="coins-chip" aria-label={`${stats.coins} عملة`}>
            <Coins size={15} aria-hidden="true" />
            {stats.coins}
          </span>
          {comboOn && (
            <span className="combo-chip" aria-label={`كومبو ${stats.combo}`}>
              ×{stats.combo}
              <i aria-hidden="true">
                <b style={{ width: `${stats.comboTime * 100}%` }} />
              </i>
            </span>
          )}
        </div>
      </div>

      <div className="hud-bottom">
        <div className="speed-box" aria-label={`السرعة ${padSpeed(stats.speed)} كيلومتر فالساعة`}>
          <div className="speed-row">
            <span className="speed-value">{padSpeed(stats.speed)}</span>
            <span className="speed-unit">كم/س</span>
          </div>
          <span className="speed-track" aria-hidden="true">
            <i style={{ width: `${speedPct}%` }} />
          </span>
        </div>

        <div className={`nitro-box${stats.boosting ? ' is-boosting' : ''}`} aria-label={`النيترو ${nitroPct} بالمية`}>
          <div className="nitro-head">
            <span className="nitro-name">
              <Zap size={15} aria-hidden="true" />
              نيترو
            </span>
            <kbd className="nitro-key">Shift</kbd>
          </div>
          <span className="nitro-track" aria-hidden="true">
            <i style={{ width: `${nitroPct}%` }} />
          </span>
        </div>
      </div>

      {stats.countdown > 0 && (
        <div className="countdown" role="status" aria-live="assertive">
          <span>{Math.ceil(stats.countdown)}</span>
        </div>
      )}
    </div>
  )
}
