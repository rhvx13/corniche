import { Home, Play, RotateCcw, Trophy } from 'lucide-react'

import type { ResultView } from '../game/types'
import { BrandMark } from './Brand'

export function PauseScreen({
  onResume,
  onRestart,
  onMenu,
}: {
  onResume: () => void
  onRestart: () => void
  onMenu: () => void
}) {
  return (
    <div className="overlay overlay--pause" role="dialog" aria-modal="true" aria-labelledby="pause-title">
      <div className="panel panel--pause">
        <span className="panel-kicker">وقفة قصيرة</span>
        <h2 id="pause-title" className="panel-title">
          واقفين شوية
        </h2>
        <p className="panel-copy">الطريق كيتسناك. كمّل وقت ما بغيت.</p>
        <div className="panel-actions">
          <button type="button" className="btn btn--primary btn--wide" onClick={onResume} autoFocus>
            <Play size={18} fill="currentColor" aria-hidden="true" />
            كمّل القيادة
          </button>
          <div className="panel-actions-row">
            <button type="button" className="btn btn--ghost" onClick={onRestart}>
              <RotateCcw size={17} aria-hidden="true" />
              عاود من الأول
            </button>
            <button type="button" className="btn btn--ghost" onClick={onMenu}>
              <Home size={17} aria-hidden="true" />
              الرئيسية
            </button>
          </div>
        </div>
        <p className="panel-hint">
          <kbd>Esc</kbd> ولا <kbd>P</kbd> باش تكمل
        </p>
      </div>
    </div>
  )
}

export function ResultScreen({
  result,
  onRetry,
  onMenu,
}: {
  result: ResultView
  onRetry: () => void
  onMenu: () => void
}) {
  const race = result.mode === 'race'
  const challenge = result.mode === 'challenge'
  const record = result.isRecord && (race ? result.won : challenge ? result.won : result.score > 0)
  const kicker = race ? 'سباق' : challenge ? 'تحدي' : 'سالي الوقت'
  const title = race
    ? result.won
      ? 'ربحتي السباق!'
      : 'الخصم سبقك'
    : challenge
      ? result.won
        ? 'التحدي كمل!'
        : 'التحدي ما كملش'
      : 'المشوار سالا'
  const recordText = race ? 'أحسن وقت جديد' : challenge ? 'تحدي مكمل ✓' : 'رقم قياسي جديد'
  return (
    <div className="overlay overlay--result" role="dialog" aria-modal="true" aria-labelledby="result-title">
      <div className="panel panel--result">
        <div className="result-head">
          <div>
            <span className="panel-kicker panel-kicker--red">{kicker}</span>
            <h2 id="result-title" className="panel-title">
              {title}
            </h2>
          </div>
          {record && (
            <span className="record-chip">
              <Trophy size={16} aria-hidden="true" />
              {recordText}
            </span>
          )}
        </div>

        <div className="result-score">
          <span>{race ? 'وقت السباق' : challenge ? 'النقاط' : 'النقاط'}</span>
          <strong>
            {race
              ? `${result.raceTime.toFixed(1)}ث`
              : result.score.toLocaleString('en-US')}
          </strong>
        </div>

        <dl className="result-stats">
          {race ? (
            <div>
              <dt>المسافة</dt>
              <dd>
                {result.distance.toLocaleString('en-US')} <small>م</small>
              </dd>
            </div>
          ) : challenge ? (
            <div>
              <dt>التقدم</dt>
              <dd>
                {result.challengeProgress} <small>/ {result.challengeGoal}</small>
              </dd>
            </div>
          ) : (
            <div>
              <dt>المسافة</dt>
              <dd>
                {result.distance.toLocaleString('en-US')} <small>م</small>
              </dd>
            </div>
          )}
          <div>
            <dt>أقصى سرعة</dt>
            <dd>
              {result.topSpeed} <small>كم/س</small>
            </dd>
          </div>
          <div>
            <dt>العملات</dt>
            <dd>{result.coins}</dd>
          </div>
          <div>
            {challenge ? (
              <>
                <dt>المسافة</dt>
                <dd>
                  {result.distance.toLocaleString('en-US')} <small>م</small>
                </dd>
              </>
            ) : (
              <>
                <dt>نقاط التفتيش</dt>
                <dd>{result.checkpoints}</dd>
              </>
            )}
          </div>
        </dl>

        <div className="result-actions">
          <button type="button" className="btn btn--primary" onClick={onRetry} autoFocus>
            <RotateCcw size={18} aria-hidden="true" />
            عاود المحاولة
          </button>
          <button type="button" className="btn btn--ghost" onClick={onMenu}>
            <Home size={17} aria-hidden="true" />
            الرئيسية
          </button>
        </div>

        {!race && !challenge && (
          <p className="result-best">
            <Trophy size={14} aria-hidden="true" />
            أحسن نتيجة: <b>{result.bestScore.toLocaleString('en-US')}</b> نقطة
          </p>
        )}
      </div>
    </div>
  )
}

export function Loader() {
  return (
    <div className="overlay overlay--loader" role="status" aria-live="polite">
      <div className="loader-inner">
        <BrandMark size={58} />
        <span className="loader-title">كورنيش</span>
        <span className="loader-text">كنوجدو الطريق...</span>
        <span className="loader-track" aria-hidden="true">
          <i />
        </span>
      </div>
    </div>
  )
}

export function ErrorScreen({ message }: { message: string }) {
  return (
    <div className="overlay overlay--error" role="alert">
      <div className="panel panel--error">
        <BrandMark size={46} />
        <h2 className="panel-title">الطريق مسدود</h2>
        <p className="panel-copy">{message}</p>
        <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
          <RotateCcw size={17} aria-hidden="true" />
          عاود التحميل
        </button>
      </div>
    </div>
  )
}
