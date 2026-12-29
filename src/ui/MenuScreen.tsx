import {
  ArrowLeft,
  Car,
  Flag,
  Gamepad2,
  Infinity as InfinityIcon,
  Target,
  Trophy,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react'

import {
  CHALLENGES,
  CONTROL_SCHEME_HINTS,
  CONTROL_SCHEME_LABELS,
  MODE_LABELS,
  type ControlScheme,
  type GameMode,
  type GraphicsPreset,
} from '../game/modes'
import type { Best, Control } from '../game/types'
import { VEHICLE_CATALOGUE, type VehicleId } from '../game/vehicleCatalogue'
import { Brand } from './Brand'
import { useEffect, useState } from 'react'

export interface ModeRecords {
  raceBest: number | null
  challenges: Record<string, boolean>
}

interface Props {
  best: Best
  muted: boolean
  online: boolean
  onStart: () => void
  onToggleMute: () => void
  onMultiplayer?: () => void
  selectedVehicleId?: VehicleId
  onVehicleChange?: (id: VehicleId) => void
  mode: GameMode
  onModeChange: (mode: GameMode) => void
  challengeId: string
  onChallengeChange: (id: string) => void
  dailyChallengeId: string
  controlScheme: ControlScheme
  onControlSchemeChange: (scheme: ControlScheme) => void
  graphicsPreset: GraphicsPreset
  onGraphicsPresetChange: (preset: GraphicsPreset) => void
  guideEnabled?: boolean
  onGuideChange?: (enabled: boolean) => void
  cameraHeight: number
  onCameraHeightChange: (height: number) => void
  records: ModeRecords
  keyMap?: Record<string, Control>
  onKeyMapChange?: (map: Record<string, Control>) => void
}

const MODES: GameMode[] = ['endless', 'race', 'challenge']
const SCHEMES: ControlScheme[] = ['auto', 'manual', 'drag', 'tilt', 'onehand']

const START_LABELS: Record<GameMode, string> = {
  endless: 'ابدأ القيادة',
  race: 'ابدا السباق',
  challenge: 'ابدا التحدي',
}

export function MenuScreen({
  best,
  muted,
  online,
  onStart,
  onToggleMute,
  onMultiplayer,
  selectedVehicleId,
  onVehicleChange,
  mode,
  onModeChange,
  challengeId,
  onChallengeChange,
  dailyChallengeId,
  controlScheme,
  onControlSchemeChange,
  graphicsPreset,
  onGraphicsPresetChange,
  guideEnabled = true,
  onGuideChange,
  cameraHeight,
  onCameraHeightChange,
  records,
  keyMap,
  onKeyMapChange,
}: Props) {
  const [capturing, setCapturing] = useState<Control | null>(null)
  const effectiveMap = keyMap ?? {}
  const controlLabels: Record<Control, string> = {
    left: 'يسار',
    right: 'يمين',
    brake: 'فران',
    boost: 'نيترو',
    gas: 'غاز',
  }
  // Reverse map: control -> list of keys
  const keysFor = (c: Control) =>
    Object.entries(effectiveMap)
      .filter(([, v]) => v === c)
      .map(([k]) => k)
  // Capture key press
  useEffect(() => {
    if (!capturing) return
    const handler = (e: KeyboardEvent) => {
      e.preventDefault()
      if (!onKeyMapChange) return
      const next = { ...effectiveMap }
      // remove previous binding for this key code? keep; remove capturing control from other keys
      for (const k of Object.keys(next)) {
        if (next[k] === capturing) delete next[k]
      }
      next[e.code] = capturing
      onKeyMapChange(next)
      setCapturing(null)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [capturing, effectiveMap, onKeyMapChange])
  return (
    <section className="screen menu" aria-label="القائمة الرئيسية">
      <header className="menu-top">
        <Brand />
        <div className="menu-top-actions">
          {!online && (
            <span className="offline-chip" role="status">
              <WifiOff size={14} aria-hidden="true" />
              أوفلاين
            </span>
          )}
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
      </header>

      <div className="menu-panel">
        <p className="menu-kicker">
          <span className="kicker-dot" aria-hidden="true" />
          لعبة قيادة ليلية على الكورنيش
        </p>

        <h1 className="menu-title" aria-label="كورنيش">
          كورنيش
        </h1>

        <p className="menu-tagline">
          الليل مفتوح، <span>والطريق ليك.</span>
        </p>

        <div className="mode-tabs" role="tablist" aria-label="وضع اللعب">
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              className={`mode-tab${mode === m ? ' is-on' : ''}`}
              onClick={() => onModeChange(m)}
            >
              {m === 'endless' ? (
                <InfinityIcon size={16} aria-hidden="true" />
              ) : m === 'race' ? (
                <Flag size={16} aria-hidden="true" />
              ) : (
                <Target size={16} aria-hidden="true" />
              )}
              <span>{MODE_LABELS[m]}</span>
            </button>
          ))}
        </div>

        {mode === 'race' && (
          <p className="mode-info">
            سباق 1600 م ضد خصم. أول واحد يوصل للخط كيربح.
            {records.raceBest != null ? ` أحسن وقت: ${records.raceBest.toFixed(1)} ثانية.` : ''}
          </p>
        )}

        {mode === 'challenge' && (
          <div className="challenge-list" role="listbox" aria-label="التحديات">
            {CHALLENGES.map((c) => (
              <button
                key={c.id}
                type="button"
                role="option"
                aria-selected={challengeId === c.id}
                className={`challenge-chip${challengeId === c.id ? ' is-on' : ''}`}
                onClick={() => onChallengeChange(c.id)}
              >
                <span className="challenge-title">
                  {c.title}
                  {c.id === dailyChallengeId && <em>اليوم</em>}
                  {records.challenges[c.id] && <i aria-label="مكمل">✓</i>}
                </span>
                <span className="challenge-detail">
                  {c.detail} · {c.time} ثانية
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="menu-row">
          <span className="menu-row-label">
            <Gamepad2 size={14} aria-hidden="true" />
            التحكم
          </span>
          <div className="chip-row" role="group" aria-label="طريقة التحكم">
            {SCHEMES.map((s) => (
              <button
                key={s}
                type="button"
                className={`chip${controlScheme === s ? ' is-on' : ''}`}
                aria-pressed={controlScheme === s}
                onClick={() => onControlSchemeChange(s)}
              >
                {CONTROL_SCHEME_LABELS[s]}
              </button>
            ))}
          </div>
        </div>
        <p className="menu-hint">{CONTROL_SCHEME_HINTS[controlScheme]}</p>

        {onKeyMapChange && (
          <div className="menu-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
            <span className="menu-row-label">تخصيص المفاتيح</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.4rem' }}>
              {(['left', 'right', 'brake', 'boost', 'gas'] as Control[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`chip${capturing === c ? ' is-on' : ''}`}
                  onClick={() => setCapturing(c)}
                >
                  {controlLabels[c]}: {keysFor(c).join(', ') || '—'}
                </button>
              ))}
            </div>
            {capturing && <p className="menu-hint">اضغط على مفتاح لتعيين «{controlLabels[capturing]}»</p>}
          </div>
        )}

        <div className="menu-row">
          <span className="menu-row-label">
            <Car size={14} aria-hidden="true" />
            السيارة · {VEHICLE_CATALOGUE.filter((v) => v.source === 'glb').length} موديلات 3D
          </span>
          <select
            className="menu-select"
            value={selectedVehicleId}
            onChange={(e) => onVehicleChange?.(e.target.value as VehicleId)}
            aria-label="اختر السيارة"
          >
            {VEHICLE_CATALOGUE.filter((v) => v.source !== 'procedural').map((v) => (
              <option key={v.id} value={v.id}>
                {v.displayName}
              </option>
            ))}
          </select>
        </div>

        <details className="menu-settings">
          <summary>إعدادات القيادة والجودة</summary>
          <div className="menu-settings-grid">
            <label>
              <span>جودة الرسومات</span>
              <select value={graphicsPreset} onChange={(e) => onGraphicsPresetChange(e.target.value as GraphicsPreset)}>
                <option value="ultra">8K فائقة</option>
                <option value="high">عالية</option>
                <option value="balanced">متوازنة</option>
                <option value="performance">أداء أسرع</option>
              </select>
            </label>
            {onGuideChange && (
              <label>
                <span>دليل الطريق</span>
                <select value={guideEnabled ? 'on' : 'off'} onChange={(e) => onGuideChange(e.target.value === 'on')}>
                  <option value="on">شغال</option>
                  <option value="off">مطفي</option>
                </select>
              </label>
            )}
            <label>
              <span>ارتفاع الكاميرا</span>
              <input
                type="range"
                min="0"
                max="1.5"
                step="0.1"
                value={cameraHeight}
                onChange={(e) => onCameraHeightChange(Number(e.target.value))}
              />
            </label>
          </div>
          <p className="menu-hint">
            8K فائقة: أعلى وضوح ممكن (حتى 7680×4320 على الأجهزة القادرة) مع أفضل الظلال والانعكاسات. الجودة كتتكيّف تلقائياً باش تبقى اللعبة سلسة.
          </p>
        </details>

        <div className="menu-cta">
          <button type="button" className="btn btn--primary btn--hero" onClick={onStart} autoFocus>
            <span>{START_LABELS[mode]}</span>
            <span className="btn-arrow" aria-hidden="true">
              <ArrowLeft size={20} strokeWidth={2.4} />
            </span>
          </button>
          {onMultiplayer && (
            <button
              type="button"
              className="btn btn--ghost btn--hero"
              onClick={onMultiplayer}
              disabled={!online}
              title={online ? undefined : 'اللعب مع الأصدقاء يحتاج إنترنت'}
            >
              <span>{online ? 'العب مع الأصدقاء' : 'الأصدقاء يحتاجون إنترنت'}</span>
            </button>
          )}
        </div>

        <p className="offline-note">اللعب الفردي (طرقة حرة، سباق، تحدي) خدام حتى بلا إنترنت.</p>

        <div className="menu-best" aria-label="أحسن نتيجة">
          <span className="best-icon" aria-hidden="true">
            <Trophy size={18} />
          </span>
          {best.score > 0 ? (
            <p>
              <span>أحسن نتيجة</span>
              <strong>{best.score.toLocaleString('en-US')} نقطة</strong>
              <em>{best.distance.toLocaleString('en-US')} م</em>
            </p>
          ) : (
            <p>
              <span>أحسن نتيجة</span>
              <strong>مازال الطريق خاوي</strong>
              <em>سجّل أول نتيجة ديالك</em>
            </p>
          )}
        </div>

        <div className="menu-keys" aria-label="التحكم بالكيبورد">
          <div className="key-group">
            <span className="keys">
              <kbd>←</kbd>
              <kbd>→</kbd>
            </span>
            <span>التوجيه</span>
          </div>
          <div className="key-group">
            <span className="keys">
              <kbd>Space</kbd>
            </span>
            <span>الغاز (يدوي)</span>
          </div>
          <div className="key-group">
            <span className="keys">
              <kbd>Shift</kbd>
            </span>
            <span>النيترو</span>
          </div>
          <div className="key-group">
            <span className="keys">
              <kbd>S</kbd>
            </span>
            <span>الفران</span>
          </div>
        </div>

        <p className="menu-touch-hint">
          {controlScheme === 'drag'
            ? 'فالتيليفون؟ اسحب صبعك على الطريق يمين ولا يسار باش توجّه.'
            : controlScheme === 'manual'
              ? 'فالتيليفون؟ ورّك الغاز، الفران، والنيترو اللي تحت.'
              : 'فالتيليفون؟ استعمل أزرار التوجيه والنيترو اللي تحت.'}
        </p>
      </div>

      <footer className="menu-foot">
        <span>الطريق خدام أوفلاين</span>
        <span className="foot-sep" aria-hidden="true" />
        <span>طرقة حرة · سباق · تحديات</span>
      </footer>
    </section>
  )
}
