// Measures the audio captured by the webserver (PCM, before MP3 encoding) and sends the levels to the pages.
'use strict'
const api = require('../../server/plugins_api')
const audio = require('../../server/stream/3las.server')
const { logInfo, logError } = require('../../server/console')

// spectrum band centres in Hz (FM audio ends at 15 kHz)
const BANDS = [31, 44, 63, 88, 125, 175, 250, 350, 500, 700, 1000, 1400, 2000, 2800, 4000, 5600, 8000, 10000, 12500, 15000]
const N = 8192              // spectrum window
const EVERY = 0.02          // s of audio per message (50 a second)
const BACKLOG_MAX = 16384   // bytes waiting for a page: one on a slow connection skips readings instead of falling behind
const WATCH_MAX = 64        // bytes; other plugins send long messages here, which are not worth parsing

const window_ = Float64Array.from({ length: N }, (_, i) => 0.42 - 0.5 * Math.cos(2 * Math.PI * i / N) + 0.08 * Math.cos(4 * Math.PI * i / N))
const windowPower = window_.reduce((sum, w) => sum + w * w, 0)
const re = new Float64Array(N), im = new Float64Array(N)
const history = [new Float32Array(N), new Float32Array(N)]
const cos = Float64Array.from({ length: N / 2 }, (_, k) => Math.cos(2 * Math.PI * k / N))
const sin = Float64Array.from({ length: N / 2 }, (_, k) => -Math.sin(2 * Math.PI * k / N))
const watchers = new Map()  // page -> whether it shows the spectrum
let source = null, rest = null, position = 0, count = 0
let peak = [0, 0]

// in-place radix-2 FFT
function fft() {
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j |= bit
    if (i < j) {
      let t = re[i]; re[i] = re[j]; re[j] = t
      t = im[i]; im[i] = im[j]; im[j] = t
    }
  }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size
    for (let start = 0; start < N; start += size) {
      for (let k = 0, i = start; k < half; k++, i++) {
        const j = i + half, c = cos[k * step], s = sin[k * step]
        const x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c
        re[j] = re[i] - x; im[j] = im[i] - y
        re[i] += x; im[i] += y
      }
    }
  }
}

const decibels = power => Math.round(Math.max(-100, 10 * Math.log10(power + 1e-12)) * 10) / 10

// mean square per band, the average of left and right (one complex FFT carries both)
function bands(rate) {
  for (let i = 0; i < N; i++) {
    const at = (position + i) % N
    re[i] = history[0][at] * window_[i]
    im[i] = history[1][at] * window_[i]
  }
  fft()
  const hz = rate / N
  return BANDS.map((centre, b) => {
    // edges half way (geometrically) to the neighbouring bands
    const lo = b ? Math.sqrt(BANDS[b - 1] * centre) : centre / 1.2
    const hi = b < BANDS.length - 1 ? Math.sqrt(centre * BANDS[b + 1]) : centre * 1.05
    const first = Math.max(1, Math.round(lo / hz)), end = Math.min(N / 2, Math.max(first + 1, Math.round(hi / hz)))
    let power = 0
    for (let k = first; k < end; k++) power += re[k] ** 2 + im[k] ** 2 + re[N - k] ** 2 + im[N - k] ** 2
    return decibels(power / (2 * N * windowPower))
  })
}

// Sent as binary: fm-dx-webserver relays whatever any page writes to /data_plugins to all pages, always as text,
// so a binary message can only come from here
const pack = message => Buffer.from(JSON.stringify(message))
function send(ws, data) {
  if (ws.readyState === ws.OPEN && ws.bufferedAmount < BACKLOG_MAX) ws.send(data)
}

function measure(rate) {
  const [l, r] = peak.map(v => decibels(v * v))    // highest sample, dBFS
  let levels, spectrum                             // the spectrum is computed only when some page shows it
  for (const [ws, wantsBands] of watchers) {
    if (wantsBands) send(ws, spectrum ??= pack({ type: 'stpeak', l, r, b: bands(rate) }))
    else send(ws, levels ??= pack({ type: 'stpeak', l, r }))
  }
  count = 0; peak = [0, 0]
}

function onData(data) {
  const { Channels: channels, SampleRate: rate } = audio.Server
  const buffer = rest ? Buffer.concat([rest, data]) : data
  const size = 2 * channels, whole = buffer.length - buffer.length % size
  rest = whole < buffer.length ? Buffer.from(buffer.subarray(whole)) : null
  for (let at = 0; at < whole; at += size) {
    for (let c = 0; c < 2; c++) {
      const v = buffer.readInt16LE(at + (c < channels ? 2 * c : 0)) / 32768   // mono feeds both sides
      history[c][position] = v
      if (Math.abs(v) > peak[c]) peak[c] = Math.abs(v)
    }
    position = (position + 1) % N
    if (++count >= rate * EVERY) measure(rate)
  }
}

// listen only while somebody looks; the webserver replaces the stream when it restarts the capture
function follow() {
  const next = (watchers.size && audio.Server?.StdIn) || null
  if (next === source) return
  source?.off('data', onData)
  source = next
  rest = null; count = 0; peak = [0, 0]
  history.forEach(h => h.fill(0))
  source?.on('data', onData)
}

// ---- the pages ----
function unwatch(ws) {
  watchers.delete(ws)
  follow()
}

function listen(ws) {
  ws.on('message', raw => {
    if (raw.length > WATCH_MAX) return
    let msg
    try { msg = JSON.parse(raw) } catch { return }
    if (msg?.type !== 'stpeakWatch') return
    if (msg.on !== true) return unwatch(ws)
    watchers.set(ws, msg.bands === true)
    send(ws, pack({ type: 'stpeakBands', f: BANDS }))
    follow()
  })
  ws.on('close', () => unwatch(ws))
}

const pluginsWss = api.getPluginsWss?.()
if (pluginsWss) {
  pluginsWss.clients.forEach(listen)      // plugins are started one by one: pages can be connected already
  pluginsWss.on('connection', listen)
  setInterval(follow, 1000).unref()
  logInfo('Stereo vu meter: measuring the captured audio')
} else {
  logError('Stereo vu meter: not started, this version of fm-dx-webserver has no plugins API')
}
