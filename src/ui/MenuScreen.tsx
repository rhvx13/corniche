import { ArrowLeft, Trophy, Volume2, VolumeX } from 'lucide-react'

import type { Best } from '../game/types'
import { Brand } from './Brand'

interface Props {
  best: Best
  muted: boolean
  onStart: () => void
  onToggleMute: () => void
  onMultiplayer?: () => void
}

export function MenuScreen({ best, muted, onStart, onToggleMute, onMultiplayer }: Props) {
  return (
    <section className="screen menu" aria-label="القائمة الرئيسية">
      <header className="menu-top">
        <Brand />
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleMute}
          aria-label={muted ? 'شغّل الصوت' : 'سكّت الصوت'}
          title={muted ? 'شغّل الصوت' : 'سكّت الصوت'}
        >
          {muted ? <VolumeX size={19} /> : <Volume2 size={19} />}
        </button>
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

        <p className="menu-copy">
          سوق على كورنيش المدينة، تفادى السيارات، لمّ العملات، ووصل لنقاط التفتيش قبل ما يسالي الوقت.
        </p>

        <div className="menu-cta">
          <button type="button" className="btn btn--primary btn--hero" onClick={onStart} autoFocus>
            <span>ابدأ القيادة</span>
            <span className="btn-arrow" aria-hidden="true">
              <ArrowLeft size={20} strokeWidth={2.4} />
            </span>
          </button>
          {onMultiplayer && (
            <button type="button" className="btn btn--ghost btn--hero" onClick={onMultiplayer}>
              <span>العب مع الأصدقاء</span>
            </button>
          )}
        </div>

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

        <p className="menu-touch-hint">فالتيليفون؟ استعمل أزرار التوجيه والنيترو اللي تحت.</p>
      </div>

      <footer className="menu-foot">
        <span>السيارة كتسوق بوحدها</span>
        <span className="foot-sep" aria-hidden="true" />
        <span>نتا كتوجّه، تفرّن، وتدوز النيترو</span>
      </footer>
    </section>
  )
}
