// tefmpx.js — MPX analyser of the TEF tuner (firmware with the U command, V205 tuners).
//
// The tuner's DSP copies 512 samples of the demodulated multiplex (8 bits, 162.5 or 168.75 kHz,
// about 3 ms) to its memory, the firmware reads them and sends them as a frame:
//   UH<rate>,<deviation>     sample rate in Hz, highest deviation since the last frame in 0.1 kHz (-1 = not known)
//   U<nn><32 hex digits>     16 samples, nn = 00..1F
// Here a frame becomes a spectrum and the figures of the analyser, in the line vtuner uses:
//   $MPX=<lo dB>,<hi dB>,<base64: a byte every 0.25 kHz, 0..255 over lo..hi>;PEAK=;P999=;POWER=;PILOT=;RDS=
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
const FULL = 14540 / 256        // a sample at 75 kHz deviation, at 168750 Hz (goes with 1 / rate)
const KHZ = [1, 2, 5, 8, 12, 15, 19, 25, 30, 38, 45, 50, 57, 62, 68, 73]
const RATIO = [1.0034, 1.0043, 1.0045, 1.0030, 1.0012, 0.9986, 0.9955, 0.9955, 0.9949, 0.9684, 0.9602, 0.9650, 0.9646, 0.9386, 0.9279, 0.9268]
// RDS deviation is its peak. What is measured is power, shown as the deviation of a sine: right for the
// pilot, but the RDS signal (biphase symbols shaped as in IEC 62106) peaks 1.44 times higher than a sine
// of the same power
const RDS_PEAK = 1.44
const SMOOTH = 0.24             // weight of a new frame in the spectrum shown (20 frames a second)
const SMOOTH_LINES = 0.077      // the same for pilot and RDS (about a second)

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

class Analyser {
  // out(line): takes the finished $MPX= lines
  // onFrame(power, hz): power of each FFT line of a frame, the lines hz apart (RDS2 is looked for there)
  constructor(out, onFrame) {
    this.out = out
    this.onFrame = onFrame
    this.re = new Float64Array(M)
    this.im = new Float64Array(M)
    this.reset()
  }

  // another station: nothing of the last one stays
  reset() {
    this.samples = null           // of the frame that is coming in
    this.power = null             // smoothed, per FFT line
    this.lines = null             // smoothed power of pilot and RDS
    this.seconds = []             // [second, sum, frames] for the MPX power, the last minute
    this.dev = null
    this.ignoreUntil = Date.now() + 100     // what the port still holds is of the old frequency
  }

  // one line of the tuner, without its U
  line(body) {
    if (body[0] === 'H') {
      this.samples = null
      const p = body.slice(1).split(',')
      const rate = parseInt(p[0], 10), dev = parseInt(p[1], 10)
      if (!(rate >= 150000 && rate <= 180000) || !Number.isFinite(dev) || Date.now() < this.ignoreUntil) return
      this.rate = rate
      this.frameDev = dev
      this.samples = new Int8Array(N)
      this.count = 0
      return
    }
    if (!this.samples) return
    // a line lost or damaged: the whole frame goes, the next one comes in a moment
    if (body.length !== 34 || !/^[0-9A-F]+$/.test(body) || parseInt(body.slice(0, 2), 16) * 16 !== this.count) { this.samples = null; return }
    for (let i = 2; i < 34; i += 2) this.samples[this.count++] = parseInt(body.slice(i, i + 2), 16)
    if (this.count === N) { const s = this.samples; this.samples = null; this.frame(s) }
  }

  frame(samples) {
    const { re, im, rate } = this
    let mean = 0
    for (let i = 0; i < N; i++) mean += samples[i]
    mean /= N
    re.fill(0); im.fill(0)
    for (let i = 0; i < N; i++) re[i] = (samples[i] - mean) * WINDOW[i]
    fft(re, im)

    const hz = rate / M, top = Math.min(M / 2 - 1, Math.floor(VALID_TO / hz))
    const full = FULL * N / 4 * 168750 / rate
    if (!this.power || this.gainRate !== rate) {          // the rate goes with the frequency
      this.gainRate = rate
      this.gain = new Float64Array(M / 2)
      // the DSP averages every two samples (cos), the rest is the measured response
      for (let k = 0; k <= top; k++) this.gain[k] = 1 / Math.pow(full * Math.cos(Math.PI / 2 * k / M) * response(k * hz / 1000), 2)
      this.power = null
    }
    const now = new Float64Array(top + 1)
    let total = 0
    for (let k = 0; k <= top; k++) {
      now[k] = (re[k] * re[k] + im[k] * im[k]) * this.gain[k]
      total += now[k]
    }
    if (this.onFrame) this.onFrame(now, hz)
    // A sine of 75 kHz adds up to 1.5 over the lines of its window (times PAD with the zeros added)
    const sum = (a, b) => { let p = 0; for (let k = Math.ceil(a / hz); k <= Math.min(top, Math.floor(b / hz)); k++) p += now[k]; return p / PAD / 1.5 }
    const lines = [sum(19000 - 2.5 * rate / N, 19000 + 2.5 * rate / N), sum(54600, 59400)]
    if (!this.power) { this.power = now; this.lines = lines }
    else {
      for (let k = 0; k <= top; k++) this.power[k] += SMOOTH * (now[k] - this.power[k])
      for (let i = 0; i < 2; i++) this.lines[i] += SMOOTH_LINES * (lines[i] - this.lines[i])
    }

    // MPX power (ITU-R BS.412): mean of the last minute, 0 dBr = a sine of 19 kHz deviation
    const second = Math.floor(Date.now() / 1000), last = this.seconds[this.seconds.length - 1]
    if (last && last[0] === second) { last[1] += total; last[2]++ } else this.seconds.push([second, total, 1])
    while (this.seconds.length && second - this.seconds[0][0] >= 60) this.seconds.shift()
    let p = 0, frames = 0
    for (const [, s, c] of this.seconds) { p += s; frames += c }
    const mpxPower = 10 * Math.log10(75 * 75 * (p / frames / PAD / 1.5) / (19 * 19) + 1e-6)

    if (this.frameDev >= 0) this.dev = this.frameDev / 10
    if (this.dev === null) return                         // the first frame after a tune: no deviation yet

    const bytes = Buffer.alloc(POINTS)
    for (let i = 0; i < POINTS; i++) {
      let v = 0
      const a = Math.round(i * STEP * 1000 / hz), b = Math.max(a, Math.round((i + 1) * STEP * 1000 / hz) - 1)
      for (let k = a; k <= Math.min(b, top); k++) if (this.power[k] > v) v = this.power[k]
      const db = 10 * Math.log10(v + 1e-12)
      bytes[i] = Math.max(0, Math.min(255, Math.round((db - LO) / (HI - LO) * 255)))
    }
    const d = this.dev.toFixed(1)
    this.out(`$MPX=${LO},${HI},${bytes.toString('base64')};PEAK=${d};P999=${d};POWER=${mpxPower.toFixed(1)}` +
      `;PILOT=${(75 * Math.sqrt(this.lines[0])).toFixed(2)};RDS=${(75 * RDS_PEAK * Math.sqrt(this.lines[1])).toFixed(2)}`)
  }
}

// $MPX= line -> message for the pages (as in vtuner's serial.js)
function parse(line) {
  const parts = line.slice(5).split(';'), p = parts[0].split(',')
  if (p.length < 3) return null
  const msg = { type: 'mpx', lo: +p[0], hi: +p[1], data: p[2] }
  for (const kv of parts.slice(1)) { const i = kv.indexOf('='); if (i > 0) msg[kv.slice(0, i).toLowerCase()] = +kv.slice(i + 1) }
  return msg
}

// ── who watches: the tuner sends frames only while a page has the analyser open ──
const watchers = new Set()
function watch(ws, on, port) {
  const before = watchers.size
  if (on) watchers.add(ws); else watchers.delete(ws)
  if (port && !!before !== !!watchers.size) port.write(`MPX=${watchers.size ? 1 : 0}\n`)
}
function publish(line) {
  const msg = parse(line)
  if (!msg) return
  const str = JSON.stringify(msg)
  for (const ws of watchers) {
    // a page on a slow connection skips frames instead of falling behind
    if (ws.readyState === ws.OPEN && ws.bufferedAmount < 16384) { try { ws.send(str) } catch (e) {} }
  }
}

module.exports = { Analyser, parse, watch, publish }
