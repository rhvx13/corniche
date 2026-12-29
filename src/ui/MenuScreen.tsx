import {
  ArrowLeft,
  Car,
  Flag,
  Gamepad2,
  Infinity as InfinityIcon,
  Settings,
  Target,
  Trophy,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react'
import { useEffect, useState } from 'react'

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

const MODES: GameMode[] = ['free', 'race', 'challenge']
const SCHEMES: ControlScheme[] = ['manual', 'auto', 'drag', 'tilt', 'onehand']

export function MenuScreen(props: Props) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [capturing, setCapturing] = useState<Control | null>(null)
  const controlLabels: Record<Control, string> = {
    left: 'يسار',
    right: 'يمين',
    brake: 'فران / دريفت',
    boost: 'نيترو',
    gas: 'غاز',
  }
  const effectiveMap = props.keyMap ?? {}
  const keysFor = (control: Control) =>
    Object.entries(effectiveMap)
      .filter(([, value]) => value === control)
      .map(([key]) => key)

  useEffect(() => {
    if (!capturing || !props.onKeyMapChange) return
    const handler = (event: KeyboardEvent) => {
      event.preventDefault()
      const next = { ...effectiveMap }
      for (const key of Object.keys(next)) {
        if (next[key] === capturing) delete next[key]
      }
      next[event.code] = capturing
      props.onKeyMapChange?.(next)
      setCapturing(null)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [capturing, effectiveMap, props.onKeyMapChange])

  return (
    <section className="screen menu" aria-label="القائمة الرئيسية">
      <header className="menu-top">
        <Brand />
        {!settingsOpen && (
          <button type="button" className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="الإعدادات" title="الإعدادات">
            <Settings size={20} />
          </button>
        )}
      </header>

      {!settingsOpen ? (
        <div className="menu-panel menu-panel--home">
          <p className="menu-kicker"><span className="kicker-dot" aria-hidden="true" /> لعبة قيادة ثلاثية الأبعاد</p>
          <h1 className="menu-title">كورنيش</h1>
          <p className="menu-tagline">الطريق مفتوح، <span>سوق بطريقتك.</span></p>
          <div className="menu-cta">
            <button type="button" className="btn btn--primary btn--hero" onClick={props.onStart} autoFocus>
              <span>ابدأ اللعب</span>
              <span className="btn-arrow" aria-hidden="true"><ArrowLeft size={20} strokeWidth={2.4} /></span>
            </button>
            <button type="button" className="btn btn--ghost btn--hero" onClick={() => setSettingsOpen(true)}>
              <Settings size={17} /> الإعدادات
            </button>
          </div>
        </div>
      ) : (
        <div className="menu-panel menu-panel--settings">
          <div className="menu-settings-head">
            <div>
              <p className="menu-kicker"><span className="kicker-dot" aria-hidden="true" /> تخصيص التجربة</p>
              <h1 className="menu-title">الإعدادات</h1>
            </div>
            <button type="button" className="btn btn--ghost" onClick={() => { setCapturing(null); setSettingsOpen(false) }}>
              رجوع
            </button>
          </div>

          <div className="menu-row">
            <span className="menu-row-label">وضع اللعب</span>
            <div className="chip-row" role="group" aria-label="وضع اللعب">
              {MODES.map((mode) => (
                <button key={mode} type="button" className={'chip' + (props.mode === mode ? ' is-on' : '')}
                  aria-pressed={props.mode === mode} onClick={() => props.onModeChange(mode)}>
                  {mode === 'free' ? <InfinityIcon size={15} /> : mode === 'race' ? <Flag size={15} /> : <Target size={15} />}
                  {MODE_LABELS[mode]}
                </button>
              ))}
            </div>
          </div>

          {props.mode === 'race' && <p className="menu-hint">سباق 1600 متر ضد خصم. أحسن وقت: {props.records.raceBest == null ? 'مازال ما تسجل حتى وقت' : props.records.raceBest.toFixed(1) + ' ثانية'}.</p>}

          {props.mode === 'challenge' && (
            <div className="challenge-list" role="listbox" aria-label="التحديات">
              {CHALLENGES.map((challenge) => (
                <button key={challenge.id} type="button" role="option" aria-selected={props.challengeId === challenge.id}
                  className={'challenge-chip' + (props.challengeId === challenge.id ? ' is-on' : '')}
                  onClick={() => props.onChallengeChange(challenge.id)}>
                  <span className="challenge-title">{challenge.title}{challenge.id === props.dailyChallengeId && <em>اليوم</em>}{props.records.challenges[challenge.id] && <i aria-label="مكتمل">✓</i>}</span>
                  <span className="challenge-detail">{challenge.detail} · {challenge.time} ثانية</span>
                </button>
              ))}
            </div>
          )}

          <div className="menu-row">
            <span className="menu-row-label"><Gamepad2 size={15} /> طريقة التحكم</span>
            <div className="chip-row" role="group" aria-label="طريقة التحكم">
              {SCHEMES.map((scheme) => (
                <button key={scheme} type="button" className={'chip' + (props.controlScheme === scheme ? ' is-on' : '')}
                  aria-pressed={props.controlScheme === scheme} onClick={() => props.onControlSchemeChange(scheme)}>
                  {CONTROL_SCHEME_LABELS[scheme]}
                </button>
              ))}
            </div>
          </div>
          <p className="menu-hint">{CONTROL_SCHEME_HINTS[props.controlScheme]}</p>

          {props.onKeyMapChange && (
            <div className="menu-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <span className="menu-row-label">تخصيص مفاتيح لوحة المفاتيح</span>
              <div className="chip-row">
                {(['left', 'right', 'brake', 'boost', 'gas'] as Control[]).map((control) => (
                  <button key={control} type="button" className={'chip' + (capturing === control ? ' is-on' : '')}
                    onClick={() => setCapturing(control)}>
                    {controlLabels[control]}: {keysFor(control).join(' / ') || '—'}
                  </button>
                ))}
              </div>
              {capturing && <p className="menu-hint">اضغط على الزر الذي تريد تخصيصه لـ {controlLabels[capturing]}.</p>}
            </div>
          )}

          <div className="menu-row">
            <span className="menu-row-label"><Car size={15} /> السيارة</span>
            <select className="menu-select" value={props.selectedVehicleId} onChange={(event) => props.onVehicleChange?.(event.target.value as VehicleId)} aria-label="اختر السيارة">
              {VEHICLE_CATALOGUE.filter((vehicle) => vehicle.source === 'glb-yup').map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>{vehicle.displayName}</option>
              ))}
            </select>
          </div>

          <div className="menu-settings">
            <div className="menu-settings-grid">
              <label>
                <span>جودة الرسومات</span>
                <select value={props.graphicsPreset} onChange={(event) => props.onGraphicsPresetChange(event.target.value as GraphicsPreset)}>
                  <option value="ultra">فائقة</option><option value="high">عالية</option><option value="balanced">متوازنة</option><option value="performance">أداء أسرع</option>
                </select>
              </label>
              {props.onGuideChange && (
                <label>
                  <span>مساعد الطريق</span>
                  <select value={props.guideEnabled ? 'on' : 'off'} onChange={(event) => props.onGuideChange?.(event.target.value === 'on')}>
                    <option value="on">شغال</option><option value="off">مطفي</option>
                  </select>
                </label>
              )}
              <label>
                <span>ارتفاع الكاميرا</span>
                <input type="range" min="0" max="1.5" step="0.1" value={props.cameraHeight}
                  onChange={(event) => props.onCameraHeightChange(Number(event.target.value))} />
              </label>
            </div>
          </div>

          <div className="menu-row">
            <span className="menu-row-label">الصوت</span>
            <button type="button" className="chip" onClick={props.onToggleMute}>
              {props.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              {props.muted ? 'تشغيل الصوت' : 'كتم الصوت'}
            </button>
          </div>

          {props.onMultiplayer && (
            <div className="menu-row">
              <span className="menu-row-label">اللعب مع الأصدقاء</span>
              <button type="button" className="btn btn--ghost" disabled={!props.online} onClick={props.onMultiplayer}>
                {props.online ? 'فتح اللعب الجماعي' : <><WifiOff size={15} /> غير متصل بالإنترنت</>}
              </button>
            </div>
          )}

          <div className="menu-best" aria-label="أفضل نتيجة">
            <span className="best-icon" aria-hidden="true"><Trophy size={18} /></span>
            <p><span>أفضل نتيجة</span><strong>{props.best.score.toLocaleString('en-US')} نقطة</strong><em>{props.best.distance.toLocaleString('en-US')} م</em></p>
          </div>

          <button type="button" className="btn btn--primary btn--hero" onClick={() => { setCapturing(null); setSettingsOpen(false) }}>
            حفظ الإعدادات والرجوع
          </button>
        </div>
      )}
      <footer className="menu-foot"><span>قيادة حرة · سباق · تحديات</span></footer>
    </section>
  )
}
