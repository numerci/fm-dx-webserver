// Peak levels (dBFS) of the audio captured by the webserver (PCM, before MP3 encoding), every 50 ms:
// left, right, sum (L+R)/2 and difference (L-R)/2.
'use strict'
const EVERY = 0.05          // s
const decibels = v => Math.round(Math.max(-100, 20 * Math.log10(v + 1e-12)) * 10) / 10

// audio: the webserver's 3las module; out(l, r, s, d): takes each reading
function meter(audio, out) {
  let source = null, timer = null, rest = null, count = 0, peak = [0, 0, 0, 0]
  const clear = () => { rest = null; count = 0; peak = [0, 0, 0, 0] }

  function onData(data) {
    const { Channels: channels, SampleRate: rate } = audio.Server
    const buffer = rest ? Buffer.concat([rest, data]) : data
    const size = 2 * channels, whole = buffer.length - buffer.length % size
    rest = whole < buffer.length ? Buffer.from(buffer.subarray(whole)) : null
    for (let at = 0; at < whole; at += size) {
      const l = buffer.readInt16LE(at) / 32768, r = channels > 1 ? buffer.readInt16LE(at + 2) / 32768 : l   // mono feeds both sides
      const now = [Math.abs(l), Math.abs(r), Math.abs(l + r) / 2, Math.abs(l - r) / 2]
      for (let c = 0; c < 4; c++) if (now[c] > peak[c]) peak[c] = now[c]
      if (++count >= rate * EVERY) { out(...peak.map(decibels)); count = 0; peak = [0, 0, 0, 0] }
    }
  }

  function listen(next) {
    if (next === source) return
    source?.off('data', onData)
    source = next
    clear()
    source?.on('data', onData)
  }

  // listen only while somebody looks; the webserver replaces the stream when it restarts the capture
  return function follow(on) {
    clearInterval(timer)
    timer = on ? setInterval(() => listen(audio.Server?.StdIn || null), 1000) : null
    listen((on && audio.Server?.StdIn) || null)
  }
}

module.exports = { meter }
