// MPX analyser of the TEF tuner (firmware with the U command, V205 tuners).
//
// The tuner's DSP copies 512 samples of the demodulated multiplex (8 bits, 162.5 or 168.75 kHz,
// about 3 ms) to its memory, the firmware reads them and sends them as a frame:
//   UH<rate>,<deviation>     sample rate in Hz, highest deviation since the last frame in 0.1 kHz (-1 = not known)
//   U<nn><32 hex digits>     16 samples, nn = 00..1F
// Here a frame becomes a spectrum and the figures of the analyser:
//   lo, hi, data             dB, dB, base64: a byte every 0.25 kHz, 0..255 over lo..hi
//   dev, pilot, rds          kHz
//   tuner                    kHz, the deviation as the tuner gave it, before the correction
//   power                    MPX power, dBr
//   lm, ls, ll               loudness, LKFS: momentary, short-term, long-term
// 0 dB = a sine of 75 kHz deviation. The frames are samples in time, not a continuous signal: the
// spectrum and the MPX power are averages over them; the deviation is followed by the DSP all the time.
//
// Scale and frequency response were measured with a generator by Sjef Verhoeven (PE5PVB), whose
// TEF6686_ESP32 firmware the capture comes from: https://github.com/PE5PVB/TEF6686_ESP32 (GPL-3.0)
'use strict'

const N = 512                   // samples in a frame
const M = 2048                  // FFT length: zeros added, so a narrow line is read at its full height
const PAD = M / N
const LO = -80, HI = 0          // dB
const STEP = 0.25, POINTS = 292 // kHz between two points sent; 0..73 kHz
const VALID_TO = 73500          // Hz, measured response ends about here
const DEV_TRIM = -0.6          // kHz added to the deviation shown, to agree with a DEVA BandScanner
const FULL = 14540 / 256        // a sample at 75 kHz deviation, at 168750 Hz (goes with 1 / rate)
const KHZ = [1, 2, 5, 8, 12, 15, 19, 25, 30, 38, 45, 50, 57, 62, 68, 73]
const RATIO = [1.0034, 1.0043, 1.0045, 1.0030, 1.0012, 0.9986, 0.9955, 0.9955, 0.9949, 0.9684, 0.9602, 0.9650, 0.9646, 0.9386, 0.9279, 0.9268]
// RDS deviation is its peak. What is measured is power, shown as the deviation of a sine: right for the
// pilot, but the RDS signal (biphase symbols shaped as in IEC 62106) peaks 1.44 times higher than a sine
// of the same power
const RDS_PEAK = 1.44
const QUANT = 1 / 12            // noise of rounding the samples to 8 bits, in steps squared; taken off the spectrum shown

// Averages follow the time, not the number of frames: how many come in a second depends on the link to the tuner
const FRAME_MS = 50             // the interval that these weights of a new frame were chosen for
const SMOOTH = 0.1              // spectrum shown (about half a second)
const SMOOTH_LINES = 0.077      // pilot and RDS (about a second)
const SMOOTH_OFFSET = 1 / 1200  // tuning offset (a minute)
const SMOOTH_LOST = 1 / 60      // what the deviation of the tuner misses (3 s)
const clamp = (v, from, to) => Math.max(from, Math.min(to, v))
const later = (weight, ms) => 1 - (1 - weight) ** (ms / FRAME_MS)

// Loudness (ITU-R BS.1770) of the received audio, estimated: L+R and L−R are taken from the frame spectrum,
// after 50 µs de-emphasis; 0 dB full scale = 75 kHz deviation
const DEEMPHASIS = 50e-6
const K_FILTERS = [             // BS.1770 K-weighting, b0 b1 b2 a1 a2 at 48 kHz
  [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
  [1, -2, 1, -1.99004745483398, 0.99007225036621]
]
function weight(hz) {
  const w = 2 * Math.PI * hz / 48000
  let power = 1 / (1 + (2 * Math.PI * hz * DEEMPHASIS) ** 2)
  for (const [b0, b1, b2, a1, a2] of K_FILTERS) {
    const abs2 = (c0, c1, c2) => (c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w)) ** 2 + (c1 * Math.sin(w) + c2 * Math.sin(2 * w)) ** 2
    power *= abs2(b0, b1, b2) / abs2(1, a1, a2)
  }
  return power
}
const BASS_WEIGHT = weight(100)   // for what a 3 ms frame sees as its mean
const SILENCE = -70               // LKFS, the absolute gate
const SILENCE_POWER = 10 ** ((SILENCE + 0.691) / 10)
const lkfs = power => power > 0 ? Math.max(SILENCE, -0.691 + 10 * Math.log10(power)) : SILENCE
const BLOCK_MS = 100
const LONG_TERM = 10000           // ms, long-term loudness period (the reference analyser's setting)

function response(khz) {
  if (khz <= KHZ[0]) return RATIO[0]
  for (let i = 1; i < KHZ.length; i++) {
    if (khz <= KHZ[i]) return RATIO[i - 1] + (RATIO[i] - RATIO[i - 1]) * (khz - KHZ[i - 1]) / (KHZ[i] - KHZ[i - 1])
  }
  return RATIO[RATIO.length - 1]
}

const WINDOW = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N))
const COS = Float64Array.from({ length: M / 2 }, (_, k) => Math.cos(2 * Math.PI * k / M))
const SIN = Float64Array.from({ length: M / 2 }, (_, k) => -Math.sin(2 * Math.PI * k / M))

function fft(re, im) {
  for (let i = 1, j = 0; i < M; i++) {
    let bit = M >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { let x = re[i]; re[i] = re[j]; re[j] = x; x = im[i]; im[i] = im[j]; im[j] = x }
  }
  for (let half = 1; half < M; half <<= 1) {
    const step = M / 2 / half
    for (let a = 0; a < M; a += 2 * half) {
      for (let k = 0; k < half; k++) {
        const c = COS[k * step], s = SIN[k * step], p = a + k, q = p + half
        const x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c
        re[q] = re[p] - x; im[q] = im[p] - y
        re[p] += x; im[p] += y
      }
    }
  }
}

// The DSP averages every two samples before it looks for the highest and the lowest one, so its deviation misses a
// part of the pilot, L−R and RDS: about 1 kHz of 73 on a stereo station, nothing on mono without RDS. How much depends
// on the programme, so it is measured on each frame: the peak with these filters, which undo the loss (at the samples
// and halfway between them), less the peak without. The tuner looks over the 50 ms between two frames, a frame is 3 ms
// of it, and the longer one looks the closer the samples come to the peak: a single frame would put the loss too high.
// So both peaks are taken over as many frames as make up those 50 ms
const TAPS = 10                 // on each side
const PEAK_FRAMES = 17          // 50 ms * 168750 Hz / (N - 2 * TAPS)
function restoring(rate, loss) {
  const STEPS = 512, filters = [0, 0.5].map(shift => Float64Array.from({ length: 2 * TAPS + 1 }, (_, i) => {
    const at = i - TAPS + shift
    let sum = 0
    for (let s = 0; s < STEPS; s++) {
      const f = (s + 0.5) / STEPS * rate / 2
      const fade = clamp((rate / 2 - f) / (rate / 2 - VALID_TO), 0, 1)
      sum += fade / loss(Math.min(f, VALID_TO)) * Math.cos(2 * Math.PI * f / rate * at)
    }
    return sum / STEPS * (0.5 + 0.5 * Math.cos(Math.PI * at / (TAPS + 1)))
  }))
  // 1 for the mean, which the tuning offset is a part of
  return filters.map(h => { const all = h.reduce((a, b) => a + b); return h.map(v => v / all / loss(0)) })
}

// What depends only on the sample rate (it goes with the frequency), per FFT line
function scaleFor(rate) {
  const hz = rate / M, top = Math.min(M / 2 - 1, Math.floor(VALID_TO / hz))
  const full = FULL * N / 4 * 168750 / rate
  const amplitude = FULL * 168750 / rate                       // of a sine of 75 kHz, in sample steps
  const gain = new Float64Array(top + 1), floor = new Float64Array(top + 1)
  const mid = new Float64Array(top + 1), side = new Float64Array(top + 1)     // loudness: from power to mean square
  const loss = f => Math.cos(Math.PI / 2 * f / rate) * response(f / 1000)     // the average of two samples, and the measured response
  const toMeanSquare = full * full * 2 / (M * 3 * N / 8) / amplitude ** 2
  for (let k = 0; k <= top; k++) {
    gain[k] = 1 / Math.pow(full * loss(k * hz), 2)
    floor[k] = QUANT * 3 * N / 8 * gain[k]                     // 3N/8: the sum of the window squared
    const f = k * hz
    if (k && f <= 15000) mid[k] = toMeanSquare * weight(f)
    if (f >= 23000 && f <= 53000) side[k] = 2 * toMeanSquare * weight(Math.abs(f - 38000))   // two sidebands, half the amplitude each
  }
  return { rate, hz, top, amplitude, gain, floor, mid, side, filters: restoring(rate, loss) }
}

const round = (v, digits) => +v.toFixed(digits)

class Analyser {
  // out(values): takes the figures of each frame
  // now(): a clock in ms that is never set back
  constructor(out, now = () => performance.now()) {
    this.out = out
    this.now = now
    this.re = new Float64Array(M)
    this.im = new Float64Array(M)
    this.scale = null
    this.reset()
  }

  // another station: nothing of the last one stays
  reset() {
    this.samples = null           // of the frame that is coming in
    this.power = null             // smoothed, per FFT line
    this.lines = null             // smoothed power of pilot and RDS
    this.seconds = []             // [second, sum, frames] for the MPX power, the last minute
    this.dev = null
    this.offset = 0               // tuning offset in sample steps: the mean of the last minute's frames
    this.lost = 0                 // kHz the deviation of the tuner misses
    this.peaks = []               // lowest and highest value of the last frames: samples, signal
    this.tuner = 0                // kHz, deviation as the tuner gave it
    this.frames = 0
    this.frameAt = 0
    this.recent = []              // [time, channel power sum] of the frames of the last 3 s
    this.blocks = []              // [time, momentary (400 ms) power], one every 100 ms, of the long-term period
    this.blockAt = -Infinity
    this.longTerm = SILENCE
    this.ignoreUntil = this.now() + 100     // what the port still holds is of the old frequency
  }

  // one line of the tuner, without its U
  line(body) {
    if (body[0] === 'H') {
      this.samples = null
      const [rate, dev] = body.slice(1).split(',').map(v => parseInt(v, 10))
      if (!(rate >= 150000 && rate <= 180000) || !Number.isFinite(dev) || this.now() < this.ignoreUntil) return
      this.rate = rate
      this.frameDev = dev
      this.samples = new Int8Array(N)
      this.count = 0
      return
    }
    if (!this.samples) return
    // a line lost or damaged: the whole frame goes, the next one comes in a moment
    if (!/^[0-9A-F]{34}$/.test(body) || parseInt(body.slice(0, 2), 16) * 16 !== this.count) { this.samples = null; return }
    for (let i = 2; i < 34; i += 2) this.samples[this.count++] = parseInt(body.slice(i, i + 2), 16)
    if (this.count === N) { const s = this.samples; this.samples = null; this.frame(s) }
  }

  frame(samples) {
    if (this.scale?.rate !== this.rate) { this.scale = scaleFor(this.rate); this.power = null; this.peaks = [] }
    const { re, im } = this, { hz, top, amplitude, gain } = this.scale
    const time = this.now(), passed = this.frames ? time - this.frameAt : FRAME_MS
    this.frameAt = time
    this.frames++

    let mean = 0
    for (let i = 0; i < N; i++) mean += samples[i]
    mean /= N
    re.fill(0); im.fill(0)
    for (let i = 0; i < N; i++) re[i] = (samples[i] - mean) * WINDOW[i]
    fft(re, im)

    const power = new Float64Array(top + 1)
    let excess = 0                // power the response correction adds
    for (let k = 0; k <= top; k++) {
      const raw = re[k] * re[k] + im[k] * im[k]
      power[k] = raw * gain[k]
      excess += raw * (gain[k] - gain[0])
    }
    // A sine of 75 kHz adds up to 1.5 over the lines of its window (times PAD with the zeros added)
    const sum = (a, b) => { let p = 0; for (let k = Math.ceil(a / hz); k <= Math.min(top, Math.floor(b / hz)); k++) p += power[k]; return p / PAD / 1.5 }
    const around = 2.5 * this.rate / N
    const lines = [sum(19000 - around, 19000 + around), sum(54600, 59400)]
    if (!this.power) { this.power = power; this.lines = lines }
    else {
      const smooth = later(SMOOTH, passed), smoothLines = later(SMOOTH_LINES, passed)
      for (let k = 0; k <= top; k++) this.power[k] += smooth * (power[k] - this.power[k])
      for (let i = 0; i < lines.length; i++) this.lines[i] += smoothLines * (lines[i] - this.lines[i])
    }

    this.offset += (mean - this.offset) * Math.max(1 / this.frames, later(SMOOTH_OFFSET, passed))
    const mpxPower = this.mpxPower(samples, excess, time)

    this.lost += (this.lostPeak(samples) - this.lost) * Math.max(1 / this.frames, later(SMOOTH_LOST, passed))
    if (this.frameDev >= 0) {
      this.tuner = this.frameDev / 10
      this.dev = this.tuner && Math.max(0, this.tuner + this.lost + DEV_TRIM)     // 0: no measurement, just after a tune
    }
    if (this.dev === null) return                         // the first frame after a tune: no deviation yet

    const [lm, ls, ll] = this.loudness(power, ((mean - this.offset) / amplitude) ** 2, time)
    this.out({
      lo: LO, hi: HI, data: this.points().toString('base64'),
      dev: round(this.dev, 1), tuner: this.tuner, power: round(mpxPower, 1),
      pilot: round(75 * Math.sqrt(this.lines[0]), 2), rds: round(75 * RDS_PEAK * Math.sqrt(this.lines[1]), 2),
      lm: round(lm, 1), ls: round(ls, 1), ll: round(ll, 1)
    })
  }

  // kHz between the peak of the signal and that of the samples, over the last frames. Half the distance between the highest
  // and the lowest value, as the tuner measures: the tuning offset does not count
  lostPeak(samples) {
    let low = Infinity, high = -Infinity, lowest = Infinity, highest = -Infinity
    for (let i = TAPS; i < N - TAPS; i++) {
      low = Math.min(low, samples[i]); high = Math.max(high, samples[i])
      for (const filter of this.scale.filters) {
        let v = 0
        for (let j = 0; j < filter.length; j++) v += filter[j] * samples[i + TAPS - j]
        lowest = Math.min(lowest, v); highest = Math.max(highest, v)
      }
    }
    this.peaks.push([low, high, lowest, highest])
    if (this.peaks.length > PEAK_FRAMES) this.peaks.shift()
    for (const [l, h, ls, hs] of this.peaks) {
      low = Math.min(low, l); high = Math.max(high, h); lowest = Math.min(lowest, ls); highest = Math.max(highest, hs)
    }
    return 75 * ((highest - lowest) - (high - low)) / 2 / this.scale.amplitude
  }

  // The spectrum as it is shown: a byte for each point, the highest line in it
  points() {
    const { hz, top, floor } = this.scale, bytes = Buffer.alloc(POINTS)
    for (let i = 0; i < POINTS; i++) {
      let v = 0
      const a = Math.round(i * STEP * 1000 / hz), b = Math.max(a, Math.round((i + 1) * STEP * 1000 / hz) - 1)
      for (let k = a; k <= Math.min(b, top); k++) v = Math.max(v, this.power[k] - floor[k], floor[k] / 10)
      const db = 10 * Math.log10(v + 1e-12)
      bytes[i] = clamp(Math.round((db - LO) / (HI - LO) * 255), 0, 255)
    }
    return bytes
  }

  // MPX power (ITU-R BS.412): mean of the last minute, 0 dBr = a sine of 19 kHz deviation.
  // Summed over the samples, not the spectrum: a frame is 3 ms, so bass shows up as its mean, which the
  // spectrum leaves out. Only the long mean (the tuning offset) is not modulation
  mpxPower(samples, excess, time) {
    let square = 0
    for (let i = 0; i < N; i++) square += (samples[i] - this.offset) ** 2
    const total = 2 * square / N / this.scale.amplitude ** 2 + excess / PAD / 1.5
    const second = Math.floor(time / 1000), last = this.seconds[this.seconds.length - 1]
    if (last?.[0] === second) { last[1] += total; last[2]++ } else this.seconds.push([second, total, 1])
    while (second - this.seconds[0][0] >= 60) this.seconds.shift()
    let sum = 0, frames = 0
    for (const [, s, c] of this.seconds) { sum += s; frames += c }
    return 10 * Math.log10(75 * 75 * (sum / frames) / (19 * 19) + 1e-6)
  }

  // [momentary, short-term, long-term] in LKFS; bass: mean square of what the spectrum leaves out
  loudness(power, bass, time) {
    const { floor, mid, side } = this.scale
    const stereo = 75 * Math.sqrt(this.lines[0]) > 2                   // kHz of pilot; without it L−R is only noise
    let sum = BASS_WEIGHT * bass
    for (let k = 1; k < power.length; k++) {
      const w = mid[k] + (stereo ? side[k] : 0)
      if (w) sum += Math.max(0, power[k] - floor[k]) * w
    }
    this.recent.push([time, 2 * sum])                                  // L² + R² = 2 (M² + S²)
    while (time - this.recent[0][0] >= 3000) this.recent.shift()
    let all = 0, latest = 0, count = 0
    for (const [t, p] of this.recent) { all += p; if (time - t < 400) { latest += p; count++ } }
    const momentary = latest / count
    if (time - this.blockAt >= BLOCK_MS) {
      this.blockAt = time
      this.blocks.push([time, momentary])
      while (time - this.blocks[0][0] >= LONG_TERM) this.blocks.shift()
      this.longTerm = this.gated()
    }
    return [lkfs(momentary), lkfs(all / this.recent.length), this.longTerm]
  }

  // Mean of the blocks that are not silence, then of those not more than 10 dB under that mean
  gated() {
    const above = gate => {
      let sum = 0, n = 0
      for (const [, power] of this.blocks) if (power > gate) { sum += power; n++ }
      return n ? sum / n : 0
    }
    const mean = above(SILENCE_POWER)
    return mean ? lkfs(above(Math.max(SILENCE_POWER, mean / 10))) : SILENCE
  }
}

module.exports = { Analyser }
