// Takes the tuner's MPX frames (UH... / U<nn>...) from the data stream and sends spectra to the pages.
'use strict'
const api = require('../../server/plugins_api')
const helpers = require('../../server/helpers')
const { logInfo, logError } = require('../../server/console')
const { Analyser } = require('./analyser')
const { meter } = require('./levels')

const EVERY = 50            // ms between frames (20 a second, as in SI-webserver): about 23 kB/s. A serial port at 115200 baud
                            // carries half of that, and the tuner then sends as many frames as fit
const RETRY = 5000          // ms between two commands sent because the tuner does not do what was asked
const NO_FRAMES = 3000      // ms without a frame while somebody watches: the tuner was restarted, for instance
const MPX_LINE_MAX = 40     // characters; a longer start of a line is not an MPX line
const BACKLOG_MAX = 16384   // bytes waiting for a page: one on a slow connection skips frames instead of falling behind

const now = () => performance.now()
const watchers = new Set()

// Sent as binary: fm-dx-webserver relays whatever any page writes to /data_plugins to all pages, always as text,
// so a binary message can only come from here
function send(msg) {
  const data = Buffer.from(JSON.stringify(msg))
  for (const ws of watchers) if (ws.readyState === ws.OPEN && ws.bufferedAmount < BACKLOG_MAX) ws.send(data)
}
const analyser = new Analyser(values => send({ type: 'mpx', ...values }))

// left and right of the graph in the page; without the audio module of the webserver all the rest still works
let followAudio = () => {}
try { followAudio = meter(require('../../server/stream/3las.server'), (l, r, s, d) => send({ type: 'lr', l, r, s, d })) }
catch (e) { logError(`[MPX analyser] No audio levels: ${e.message}`) }

// ---- the tuner ----
let commandAt = -Infinity, frameAt = -Infinity

function command() {
  commandAt = now()
  api.sendPrivilegedCommand(watchers.size ? `U${EVERY}` : 'U0', true)
    .catch(e => logError(`[MPX analyser] Command not sent: ${e.message}`))
}

// Called while the tuner is sending. Its state is not known for certain: it forgets the command when it is
// restarted, and an earlier run of the server can have left it streaming
function check(isFrame) {
  const time = now()
  const wrong = watchers.size ? !isFrame && time - frameAt > NO_FRAMES : isFrame
  if (wrong && time - commandAt > RETRY) command()
}

function watch(ws, on) {
  const before = watchers.size
  if (on) watchers.add(ws); else watchers.delete(ws)
  if (!before === !watchers.size) return
  followAudio(watchers.size > 0)
  analyser.reset()
  frameAt = now()
  command()
}

// ---- the data stream ----
// MPX lines are taken out of the raw stream, before handleData: other plugins (Spectrum Graph) read every U line
// as a scan result. Scan results contain '=', MPX lines do not. All the rest goes on at once, also unfinished
// lines: Spectrum Graph draws a scan while it comes in.
let held = ''               // start of a line that can still become an MPX line
let passing = false         // the start of this line has gone on already

function lineStarts(line) {
  if (line[0] === 'T') { analyser.reset(); send({ type: 'mpxReset' }) }   // another station
}

function mpxLine(line) {
  if (/^U\d{1,4}$/.test(line)) return                                    // the reply to the command
  check(true)
  if (!watchers.size) return
  frameAt = now()
  analyser.line(line.slice(1))
}

function withoutMpx(text) {
  let rest = ''
  const lines = (held + text).split('\n')
  const unfinished = lines.pop()
  held = ''
  for (const line of lines) {
    if (!passing && line[0] === 'U' && !line.includes('=')) { mpxLine(line.trim()); continue }
    if (!passing) { lineStarts(line); check(false) }
    passing = false
    rest += line + '\n'
  }
  if (!unfinished) return rest
  if (!passing && unfinished[0] === 'U' && !unfinished.includes('=') && unfinished.length <= MPX_LINE_MAX) { held = unfinished; return rest }
  if (!passing) lineStarts(unfinished)
  passing = true
  return rest + unfinished
}

// Other plugins replace helpers.resolveDataBuffer too, before or after this one. Whatever the order, the MPX lines
// have to be gone before any of them sees the data, so this one stays in front: it is what everybody reads, and what
// is written goes on the chain behind it. A plugin of the chain that calls the function it replaced arrives here
// again, one step further down.
function hook() {
  const chain = [helpers.resolveDataBuffer]
  let depth = 0, lastError = ''
  function resolveDataBuffer(data, ...args) {
    if (!depth) {
      try { data = withoutMpx(data.toString()) }
      catch (e) {
        if (e.message !== lastError) logError(`[MPX analyser] ${e.stack}`)         // once: there can be hundreds of lines a second
        lastError = e.message
        analyser.reset()
      }
      if (!data.length) return
    }
    const next = chain[chain.length - 1 - depth]
    depth++
    try { return next.call(this, data, ...args) } finally { depth-- }
  }
  Object.defineProperty(helpers, 'resolveDataBuffer', {
    configurable: true,
    enumerable: true,
    get: () => resolveDataBuffer,
    set: f => { if (f !== resolveDataBuffer) chain.push(f); else if (chain.length > 1) chain.pop() }
  })
}

// ---- the pages ----
const WATCH_MAX = 64        // bytes; other plugins send long messages here, which are not worth parsing
function listen(ws) {
  ws.on('message', raw => {
    if (raw.length > WATCH_MAX) return
    let msg
    try { msg = JSON.parse(raw) } catch { return }
    if (msg?.type === 'mpxWatch') watch(ws, msg.on === true)
  })
  ws.on('close', () => watch(ws, false))
}

const pluginsWss = api.getPluginsWss?.()
if (pluginsWss && typeof api.sendPrivilegedCommand === 'function' && typeof helpers.resolveDataBuffer === 'function') {
  hook()
  pluginsWss.clients.forEach(listen)      // plugins are started one by one: pages can be connected already
  pluginsWss.on('connection', listen)
  logInfo('[MPX analyser] Ready.')
} else {
  logError('[MPX analyser] Not started: this version of fm-dx-webserver has no plugins API with raw tuner data.')
}
