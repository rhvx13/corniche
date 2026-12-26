import { ChevronLeft, ChevronRight, Zap } from 'lucide-react'
import type { ReactNode } from 'react'

import type { Control } from '../game/types'

interface Props {
  boosting: boolean
  onControl: (control: Control, pressed: boolean) => void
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

export function TouchControls({ boosting, onControl }: Props) {
  return (
    <div className="touch" aria-label="أزرار اللمس">
      <div className="touch-steer">
        <HoldButton control="left" label="توجيه لليسار" className="touch-btn touch-btn--steer" onControl={onControl}>
          <ChevronLeft size={34} strokeWidth={2.4} aria-hidden="true" />
        </HoldButton>
        <HoldButton control="right" label="توجيه لليمين" className="touch-btn touch-btn--steer" onControl={onControl}>
          <ChevronRight size={34} strokeWidth={2.4} aria-hidden="true" />
        </HoldButton>
      </div>

      <div className="touch-actions">
        <HoldButton control="brake" label="الفران" className="touch-btn touch-btn--brake" onControl={onControl}>
          <span>فران</span>
        </HoldButton>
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
  )
}
