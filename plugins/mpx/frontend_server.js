// Takes the tuner's MPX frames (UH... / U<nn>...) from the data stream and sends spectra to the pages.
'use strict'
const api = require('../../server/plugins_api')
const helpers = require('../../server/helpers')
const { logInfo } = require('../../server/console')
const { Analyser, parse } = require('./analyser')

const EVERY = 50    // ms between frames (20 a second, as in SI-webserver); about 23 kB/s on the serial link
const watchers = new Set()
let partial = ''

const send = msg => {
  const s = JSON.stringify(msg)
  for (const ws of watchers) if (ws.readyState === ws.OPEN && ws.bufferedAmount < 16384) ws.send(s)
}
const analyser = new Analyser(line => { const m = parse(line); if (m) send(m) })
const tuner = on => api.sendPrivilegedCommand(on ? `U${EVERY}` : 'U0', true)

// MPX lines are taken out of the raw stream, before handleData: other plugins (Spectrum Graph) read
// every U line as a scan result. Scan results contain '=', MPX lines do not. No core file is edited.
const resolve = helpers.resolveDataBuffer
helpers.resolveDataBuffer = function (data, wss, rdsWss) {
  const lines = (partial + data.toString()).split('\n')
  partial = lines.pop()
  const rest = []
  for (const raw of lines) {
    const line = raw.trim()
    if (line[0] === 'U' && !line.includes('=')) {
      try { if (watchers.size && !/^U\d{1,4}$/.test(line)) analyser.line(line.slice(1)) }
      catch (e) { logInfo('MPX plugin: ' + e.message) }
      continue
    }
    if (line[0] === 'T') { analyser.reset(); send({ type: 'mpxReset' }) }
    rest.push(raw)
  }
  if (rest.length) resolve(rest.join('\n') + '\n', wss, rdsWss)
}

// a tuner left streaming by an earlier run is stopped
setTimeout(() => { if (!watchers.size) tuner(false) }, 8000)

function watch(ws, on) {
  const before = watchers.size
  if (on) watchers.add(ws); else watchers.delete(ws)
  if (!!before !== !!watchers.size) { analyser.reset(); tuner(watchers.size > 0) }
}

;(function attach() {
  const pws = api.getPluginsWss()
  if (!pws) return setTimeout(attach, 500)
  pws.on('connection', ws => {
    ws.on('message', raw => {
      try { const m = JSON.parse(raw); if (m.type === 'mpxWatch') watch(ws, m.on === true) } catch (e) {}
    })
    ws.on('close', () => watch(ws, false))
  })
})()
