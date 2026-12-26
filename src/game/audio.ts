/**
 * All sound is synthesized with the Web Audio API: no asset downloads.
 * The context is created on the first user gesture (the start button).
 */
export type SfxName = 'coin' | 'crash' | 'checkpoint' | 'nearmiss' | 'boost' | 'start' | 'over' | 'click'

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

export class GameAudio {
  private ctx: AudioContext | null = null
  private master!: GainNode
  private engineGain!: GainNode
  private engineFilter!: BiquadFilterNode
  private osc1!: OscillatorNode
  private osc2!: OscillatorNode
  private windGain!: GainNode
  private windFilter!: BiquadFilterNode
  private noiseBuffer!: AudioBuffer
  private muted = false
  private lastUpdate = 0

  unlock() {
    try {
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!Ctor) return
        this.ctx = new Ctor()
        this.build()
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume()
    } catch {
      this.ctx = null
    }
  }

  private build() {
    const ctx = this.ctx!
    this.master = ctx.createGain()
    this.master.gain.value = this.muted ? 0 : 0.8
    this.master.connect(ctx.destination)

    // Two seconds of white noise for wind and impact sounds.
    const len = Math.floor(ctx.sampleRate * 2)
    this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = this.noiseBuffer.getChannelData(0)
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1

    // Engine: two detuned oscillators through a low-pass filter.
    this.engineGain = ctx.createGain()
    this.engineGain.gain.value = 0
    this.engineFilter = ctx.createBiquadFilter()
    this.engineFilter.type = 'lowpass'
    this.engineFilter.frequency.value = 480
    this.engineFilter.Q.value = 1.4
    this.engineFilter.connect(this.engineGain)
    this.engineGain.connect(this.master)

    this.osc1 = ctx.createOscillator()
    this.osc1.type = 'sawtooth'
    this.osc1.frequency.value = 58
    this.osc2 = ctx.createOscillator()
    this.osc2.type = 'square'
    this.osc2.frequency.value = 87
    const osc2Gain = ctx.createGain()
    osc2Gain.gain.value = 0.35
    this.osc1.connect(this.engineFilter)
    this.osc2.connect(osc2Gain).connect(this.engineFilter)
    this.osc1.start()
    this.osc2.start()

    // Wind: looping noise through a band-pass filter.
    this.windGain = ctx.createGain()
    this.windGain.gain.value = 0
    this.windFilter = ctx.createBiquadFilter()
    this.windFilter.type = 'bandpass'
    this.windFilter.frequency.value = 700
    this.windFilter.Q.value = 0.6
    const wind = ctx.createBufferSource()
    wind.buffer = this.noiseBuffer
    wind.loop = true
    wind.connect(this.windFilter).connect(this.windGain).connect(this.master)
    wind.start()
  }

  setMuted(muted: boolean) {
    this.muted = muted
    if (!this.ctx) return
    this.master.gain.setTargetAtTime(muted ? 0 : 0.8, this.ctx.currentTime, 0.04)
  }

  /** Called every frame; rates are throttled internally. */
  update(speedRatio: number, boosting: boolean, active: boolean) {
    const ctx = this.ctx
    if (!ctx) return
    const now = ctx.currentTime
    if (!active) {
      if (now - this.lastUpdate < 0.05) return
      this.lastUpdate = now
      this.engineGain.gain.setTargetAtTime(0, now, 0.07)
      this.windGain.gain.setTargetAtTime(0, now, 0.07)
      return
    }
    if (now - this.lastUpdate < 0.045) return
    this.lastUpdate = now
    const ratio = clamp(speedRatio, 0, 1.35)
    const freq = 54 + ratio * 112 + (boosting ? 26 : 0)
    this.osc1.frequency.setTargetAtTime(freq, now, 0.06)
    this.osc2.frequency.setTargetAtTime(freq * 1.502, now, 0.06)
    this.engineFilter.frequency.setTargetAtTime(430 + ratio * 1500 + (boosting ? 450 : 0), now, 0.08)
    this.engineGain.gain.setTargetAtTime(0.016 + ratio * 0.022 + (boosting ? 0.012 : 0), now, 0.09)
    this.windFilter.frequency.setTargetAtTime(520 + ratio * 1050 + (boosting ? 500 : 0), now, 0.1)
    this.windGain.gain.setTargetAtTime(0.008 + ratio * 0.03 + (boosting ? 0.045 : 0), now, 0.1)
  }

  private tone(
    freq: number,
    at: number,
    dur: number,
    opts: { type?: OscillatorType; gain?: number; endFreq?: number; attack?: number } = {},
  ) {
    const ctx = this.ctx
    if (!ctx) return
    const t = ctx.currentTime + at
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = opts.type ?? 'sine'
    osc.frequency.setValueAtTime(freq, t)
    if (opts.endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.endFreq), t + dur)
    const peak = Math.max(0.0002, opts.gain ?? 0.12)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(peak, t + (opts.attack ?? 0.012))
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    osc.connect(gain).connect(this.master)
    osc.start(t)
    osc.stop(t + dur + 0.03)
  }

  private noise(
    at: number,
    dur: number,
    opts: { gain?: number; type?: BiquadFilterType; f0?: number; f1?: number; q?: number; attack?: number } = {},
  ) {
    const ctx = this.ctx
    if (!ctx) return
    const t = ctx.currentTime + at
    const src = ctx.createBufferSource()
    src.buffer = this.noiseBuffer
    const filter = ctx.createBiquadFilter()
    filter.type = opts.type ?? 'bandpass'
    filter.Q.value = opts.q ?? 0.8
    filter.frequency.setValueAtTime(opts.f0 ?? 900, t)
    if (opts.f1) filter.frequency.exponentialRampToValueAtTime(Math.max(40, opts.f1), t + dur)
    const gain = ctx.createGain()
    const peak = Math.max(0.0002, opts.gain ?? 0.18)
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(peak, t + (opts.attack ?? 0.015))
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    src.connect(filter).connect(gain).connect(this.master)
    src.start(t)
    src.stop(t + dur + 0.04)
  }

  play(name: SfxName, index = 0) {
    this.unlock()
    if (!this.ctx || this.muted) return
    switch (name) {
      case 'coin': {
        const step = [0, 2, 4, 5, 7, 9, 11, 12][Math.min(index, 7)] ?? 0
        const base = 880 * Math.pow(2, step / 12)
        this.tone(base, 0, 0.09, { type: 'triangle', gain: 0.085 })
        this.tone(base * 1.5, 0.055, 0.13, { type: 'sine', gain: 0.07 })
        break
      }
      case 'nearmiss':
        this.noise(0, 0.26, { type: 'bandpass', f0: 520, f1: 2400, q: 1.2, gain: 0.13, attack: 0.05 })
        break
      case 'crash':
        this.noise(0, 0.5, { type: 'lowpass', f0: 1900, f1: 180, q: 0.7, gain: 0.42, attack: 0.004 })
        this.tone(110, 0, 0.42, { type: 'sine', gain: 0.3, endFreq: 42 })
        this.tone(64, 0.02, 0.25, { type: 'square', gain: 0.06, endFreq: 40 })
        break
      case 'checkpoint': {
        const notes = [523.25, 659.25, 783.99, 1046.5]
        notes.forEach((n, i) => this.tone(n, i * 0.085, 0.34, { type: 'triangle', gain: 0.13 }))
        this.noise(0, 0.4, { type: 'highpass', f0: 3600, gain: 0.035, attack: 0.12 })
        break
      }
      case 'boost':
        this.noise(0, 0.65, { type: 'bandpass', f0: 360, f1: 3200, q: 0.9, gain: 0.2, attack: 0.09 })
        this.tone(150, 0, 0.5, { type: 'sawtooth', gain: 0.045, endFreq: 360, attack: 0.06 })
        break
      case 'start':
        this.tone(392, 0, 0.16, { type: 'triangle', gain: 0.12 })
        this.tone(587.33, 0.1, 0.28, { type: 'triangle', gain: 0.13 })
        break
      case 'over': {
        const notes = [440, 349.23, 261.63, 196]
        notes.forEach((n, i) => this.tone(n, i * 0.17, 0.42, { type: 'triangle', gain: 0.11 }))
        break
      }
      case 'click':
        this.tone(720, 0, 0.06, { type: 'triangle', gain: 0.06 })
        break
    }
  }

  dispose() {
    try {
      if (this.ctx) void this.ctx.close()
    } catch {
      // ignore
    }
    this.ctx = null
  }
}
