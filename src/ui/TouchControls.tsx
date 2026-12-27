import { ChevronLeft, ChevronRight, Zap } from 'lucide-react'
import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'

import type { ControlScheme } from '../game/modes'
import type { Control } from '../game/types'

interface Props {
  boosting: boolean
  scheme: ControlScheme
  onControl: (control: Control, pressed: boolean) => void
  onAnalogSteer: (value: number | null) => void
}

interface HoldProps {
  control: Control
  label: string
  className: string
  onControl: (control: Control, pressed: boolean) => void
  children: ReactNode
}

function HoldButton({ control, label, className, onControl, children }: HoldProps) {
  const press = () => onControl(control, true)
  const release = () => onControl(control, false)
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      onPointerDown={(e) => {
        e.preventDefault()
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          // Pointer capture is a nice-to-have; ignore if unavailable.
        }
        press()
      }}
      onPointerUp={(e) => {
        e.preventDefault()
        release()
      }}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault()
          press()
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault()
          release()
        }
      }}
      onBlur={release}
    >
      {children}
    </button>
  )
}

/** Drag anywhere on the road to steer. Drag distance sets the steering amount. */
function DragPad({ onAnalogSteer }: { onAnalogSteer: (value: number | null) => void }) {
  const startX = useRef<number | null>(null)
  const pointerId = useRef<number | null>(null)
  const [offset, setOffset] = useState(0)

  const apply = (clientX: number) => {
    if (startX.current === null) return
    const value = Math.max(-1, Math.min(1, (clientX - startX.current) / 90))
    setOffset(value)
    onAnalogSteer(value)
  }

  const release = (e?: ReactPointerEvent<HTMLDivElement>) => {
    if (e && pointerId.current !== null) {
      try {
        e.currentTarget.releasePointerCapture(pointerId.current)
      } catch {
        // ignore
      }
    }
    pointerId.current = null
    startX.current = null
    setOffset(0)
    onAnalogSteer(null)
  }

  return (
    <div
      className="touch-pad"
      aria-label="منطقة السحب للتوجيه"
      onPointerDown={(e) => {
        e.preventDefault()
        try {
          e.currentTarget.setPointerCapture(e.pointerId)
        } catch {
          // ignore
        }
        pointerId.current = e.pointerId
        startX.current = e.clientX
        setOffset(0)
        onAnalogSteer(0)
      }}
      onPointerMove={(e) => {
        if (pointerId.current === e.pointerId) apply(e.clientX)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={() => release()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="touch-pad__hint">اسحب يمين / يسار باش توجّه</span>
      <span
        className="touch-pad__knob"
        style={{ transform: `translateX(${Math.round(offset * 56)}px)` }}
        aria-hidden="true"
      />
    </div>
  )
}

export function TouchControls({ boosting, scheme, onControl, onAnalogSteer }: Props) {
  return (
    <>
      {scheme === 'drag' && <DragPad onAnalogSteer={onAnalogSteer} />}
      <div className={`touch${scheme === 'drag' ? ' touch--drag' : ''}`} aria-label="أزرار اللمس">
        {scheme !== 'drag' && scheme !== 'tilt' && (
          <div className="touch-steer">
            <HoldButton control="left" label="توجيه لليسار" className="touch-btn touch-btn--steer" onControl={onControl}>
              <ChevronLeft size={34} strokeWidth={2.4} aria-hidden="true" />
            </HoldButton>
            <HoldButton control="right" label="توجيه لليمين" className="touch-btn touch-btn--steer" onControl={onControl}>
              <ChevronRight size={34} strokeWidth={2.4} aria-hidden="true" />
            </HoldButton>
          </div>
        )}

        <div className="touch-actions">
          <HoldButton control="brake" label="الفران" className="touch-btn touch-btn--brake" onControl={onControl}>
            <span>فران</span>
          </HoldButton>
          {scheme === 'manual' && (
            <HoldButton control="gas" label="الغاز" className="touch-btn touch-btn--gas" onControl={onControl}>
              <span>غاز</span>
            </HoldButton>
          )}
          <HoldButton
            control="boost"
            label="النيترو"
            className={`touch-btn touch-btn--nitro${boosting ? ' is-on' : ''}`}
            onControl={onControl}
          >
            <Zap size={24} strokeWidth={2.2} aria-hidden="true" />
            <span>نيترو</span>
          </HoldButton>
        </div>
      </div>
    </>
  )
}
