// MPX analyser, ported from SI-webserver public/js/mpx.js (C) 2026 Mihai Popa, GPL-3.0

;(function () {
  const CSS = `
  #mpxOverlay { position:fixed; inset:0; background:rgba(0,0,0,.6); z-index:9999; display:none; align-items:center; justify-content:center; }
  #mpxBox { background:var(--color-1,#1d2a2d); border:1px solid var(--color-3,#37766d); border-radius:14px; width:min(1100px,96vw); max-height:94vh; overflow:auto; padding:18px 20px; box-sizing:border-box; box-shadow:0 0 40px rgba(0,0,0,.5); }
  #mpxBox .mpx-head { position:relative; text-align:center; min-height:32px; margin-bottom:12px; }
  #mpxBox .mpx-head .panel-title { display:block; width:100%; margin:0; padding:0 40px; box-sizing:border-box; text-align:center; white-space:nowrap; line-height:32px; }
  #mpxInfo { min-height:16px; font-family:var(--font-mono,monospace); font-size:12px; color:var(--color-text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  #mpxBox #mpxClose { position:absolute; top:0; right:0; width:32px !important; min-width:0; height:32px; margin:0; padding:0; line-height:1; font-size:14px; background:transparent; border:1px solid var(--color-3); color:var(--color-text); border-radius:4px; cursor:pointer; }
  #mpxTop { display:flex; gap:16px; align-items:stretch; }
  #mpxLeft { flex:1; min-width:0; }
  #mpxRight { width:230px; flex:none; display:flex; flex-direction:column; gap:12px; font-size:12px; }
  #mpxLine, #mpxFall, #mpxHist { width:100%; display:block; border-radius:6px; background:#05080c; }
  #mpxLine { height:240px; cursor:crosshair; touch-action:pan-y; }
  #mpxFall { height:200px; margin-top:6px; }
  #mpxHist { height:70px; margin-top:4px; }
  #mpxBox .mpx-m .t { display:flex; justify-content:space-between; gap:8px; color:var(--color-text); }
  #mpxBox .mpx-m .t span:last-child { white-space:nowrap; }
  #mpxBox .mpx-m .v { font-size:20px; font-weight:700; font-variant-numeric:tabular-nums; }
  #mpxBox .mpx-m .v small { font-size:12px; font-weight:400; color:var(--color-text); margin-left:4px; }
  #mpxBox .mpx-bar { position:relative; height:8px; border-radius:4px; background:rgba(255,255,255,.08); overflow:hidden; margin-top:3px; }
  #mpxBox .mpx-bar i { position:absolute; left:0; top:0; bottom:0; width:0; background:var(--color-4); border-radius:4px; }
  #mpxBox .mpx-bar i.over { background:#ff5b5b; }
  #mpxBox .mpx-bar i.hold { background:none; border-right:2px solid #fff; border-radius:0; box-sizing:border-box; }
  #mpxBox .mpx-bar b { position:absolute; top:0; bottom:0; width:2px; background:rgba(255,255,255,.6); }
  #mpxBox .mpx-note { font-size:11px; color:var(--color-text); margin-top:10px; line-height:1.45; }
  #mpxBtn.active { background-color:var(--color-2) !important; filter:brightness(120%); }
  #mpxInline { position:absolute; inset:0; z-index:5; display:none; background:var(--color-1-transparent,rgba(29,42,45,.8)); border-radius:15px; backdrop-filter:blur(5px); }
  body.mpx-strip #signal-canvas { opacity:0 !important; }
  body.mpx-strip :is(#sdr-graph, #sdr-graph-button-container, #spectrum-scan-button, #hold-button, #smoothing-on-off-button, #fixed-dynamic-on-off-button, #auto-baseline-on-off-button, #draw-above-canvas, #spectrum-graph-admin-btn) { opacity:0 !important; pointer-events:none !important; }
  #mpxInline canvas { width:100%; height:100%; display:block; cursor:crosshair; }
  #mpxInline canvas + button { opacity:.45; }
  #mpxInline canvas + button:hover { opacity:1; }
  #mpxInline button { position:absolute; top:2px; right:112px; width:22px !important; min-width:0; height:22px; padding:0; border:0; border-radius:4px; background:var(--color-4); color:var(--color-main,#111); cursor:pointer; }
  @media (max-width: 760px) {
    #mpxBox { padding:12px; }
    #mpxTop { flex-direction:column; }
    #mpxRight { width:100%; }
    #mpxLine { height:190px; }
    #mpxFall { height:120px; }
  }`
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style)

  const TITLE = 'MPX analyser'
  const WAIT = 'Waiting for the tuner…'
  const STEP = 0.25           // kHz between two points of the spectrum; how far it goes is in its length
  const POINTS = 292          // the points sent: 0..73 kHz
  const HIST = 240            // waterfall lines, 4 a second: 1 min
  const HOLD_MS = 10000       // 'max' of the deviation
  const PEAK_MS = 1000        // the deviation shown: the highest of the last second, as bench analysers show it
  const DEV_TOP = 150         // kHz, right end of the deviation bar and top of its graph
  const DB_TOP = 12, DB_BOTTOM = -72, DB_GRID = 12      // range and lines of the spectrum graph, dB
  const TICK_MS = 200
  const STALE_MS = 3000       // without data: what is shown is not the present any more
  const ASK_MS = 5000         // without data: ask again, the server part can have been started later than this page
  const RECONNECT_MS = 3000
  const GLIDE_MS = 30         // time constant of the spectrum drawn
  const GLIDE_END = 0.25      // of the 256 levels: near enough
  const PREF = 'mpxStrip'     // browser storage: '0' when the viewer closed the graph in the page
  const AUTO_MS = 500         // how often its place is checked
  const LR_REFERENCE = -7.6  // as in Audio Levels: sample peak in dBFS shown as 0 dB
  const LR_MS = 50            // one pair of levels
  const LR_FALL = 0.34        // part of a drop shown after one pair (120 ms time constant)
  const LR_HOLD_MS = 1500     // peak hold, then it falls by LR_PEAK_FALL dB a second (as in Audio Levels)
  const LR_PEAK_FALL = 20
  const LR_SCALE = [[-40, 0], [-30, 0.10], [-20, 0.23], [-10, 0.41], [-5, 0.56], [-3, 0.66], [-1, 0.77], [0, 0.84], [1, 0.90], [3, 0.98], [4, 1]]
  const LR_QUEUE = 8          // pairs waiting; older ones are dropped
  const LR_DELAY_MS = 480     // L and R wait this long until the delay of the sound has been measured
  const MIN_SIGNAL_DBF = 40   // below this the values are doubtful
  const MIN_BW_KHZ = 200      // with a narrower filter too
  const WARN_HOLD_MS = 2000   // a warning stays at least this long

  let last = null, fall = [], devs = [], hover = null, lastFall = 0
  let shown = null, frame = 0, drawnAt = 0      // the spectrum drawn, its next screen refresh, the time of the last one
  const lrPeak = []           // { v: dB, since }
  let lr = null, lrQueue = [], lrTimer = null, spectrum = { x0: 0, x1: 1 }, interference = {}, tunerSock = null
  const $ = id => document.getElementById(id)
  const cssVar = (name, d) => getComputedStyle(document.body).getPropertyValue(name).trim() || d
  const isOpen = () => $('mpxOverlay')?.style.display === 'flex'
  const inlineOpen = () => $('mpxInline')?.style.display === 'block'

  const pal = Array.from({ length: 256 }, (_, v) => {
    const x = v / 255
    return [Math.round(255 * Math.min(1, Math.max(0, 1.8 * x - 0.6))),
            Math.round(255 * Math.min(1, Math.max(0, x < 0.7 ? x * 1.4 : 2.2 - 1.8 * x))),
            Math.round(255 * Math.min(1, Math.max(0, 0.35 + x * 1.6 - (x > 0.5 ? (x - 0.5) * 3 : 0))))]
  })

  const decode = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0))
  const fMax = () => (last ? last.v.length : POINTS) * STEP

  // ---- connection to the plugin's server part, only while the analyser can be seen: the tuner measures only then ----
  let sock = null, retryAt = 0, askedAt = 0, dataAt = 0, timer = null

  // a small window hides the panel that the inline graph is in
  const visible = () => !document.hidden && (isOpen() || (inlineOpen() && $('mpxInline').offsetParent !== null))

  function ask() { askedAt = Date.now(); sock.send(JSON.stringify({ type: 'mpxWatch', on: true })) }

  function connect() {
    sock = new WebSocket(location.origin.replace(/^http/, 'ws') + location.pathname.replace(/\/?$/, '/') + 'data_plugins')
    sock.binaryType = 'arraybuffer'
    sock.onopen = ask
    sock.onmessage = ev => {
      if (typeof ev.data === 'string') return       // of other plugins or other pages: the server part sends binary
      const m = JSON.parse(new TextDecoder().decode(ev.data))
      if (m.type === 'mpx') update(m)
      else if (m.type === 'mpxReset') reset()
      else if (m.type === 'lr' && inlineOpen()) lrQueue.push([m.l, m.r, m.s, m.d])
    }
    sock.onclose = () => { sock = null; retryAt = Date.now() + RECONNECT_MS }
  }
  function disconnect() {
    sock.onopen = sock.onmessage = sock.onclose = null
    sock.close()
    sock = null
  }

  function sync() {
    const open = isOpen() || inlineOpen()
    if (open && !timer) timer = setInterval(tick, TICK_MS)
    if (!open && timer) { clearInterval(timer); timer = null }
    if (!visible()) { if (sock) disconnect() }
    else if (!sock && Date.now() >= retryAt) connect()
  }

  function tick() {
    if (inlineOpen() && occupiedBy()) showInline(false)       // another graph opened: make room for it
    sync()
    followTuner()
    const now = Date.now()
    if (last && now - dataAt > STALE_MS) { last = shown = lr = null; redraw() }
    if (sock?.readyState === WebSocket.OPEN && now - Math.max(askedAt, dataAt) > ASK_MS) ask()
  }

  // the tuner measures up to 20 times a second; the spectrum drawn glides between two measurements on every screen refresh
  function glide(time) {
    frame = 0
    if (!last || !visible()) return
    const k = 1 - Math.exp(-Math.max(0, time - drawnAt) / GLIDE_MS)
    drawnAt = time
    let moving = false
    for (let i = 0; i < shown.length; i++) {
      shown[i] += (last.v[i] - shown[i]) * k
      if (Math.abs(last.v[i] - shown[i]) > GLIDE_END) moving = true
    }
    if (isOpen()) drawLine(); else drawInline()       // the window covers the graph in the page
    if (moving) frame = requestAnimationFrame(glide)
  }

  function update(msg) {
    const now = dataAt = Date.now()
    last = { ...msg, v: decode(msg.data) }
    const newLine = now - lastFall >= 240
    if (newLine) { lastFall = now; fall.unshift(last.v); if (fall.length > HIST) fall.pop() }
    devs.push({ t: now, v: msg.dev })
    while (now - devs[0].t > 60000) devs.shift()
    shown ??= Float32Array.from(last.v)
    if (!frame) { drawnAt = performance.now(); frame = requestAnimationFrame(glide) }
    if (!isOpen()) return
    if (newLine) drawFall(true)
    drawMeters(); drawHist()
  }

  // the highest deviation of the last `ms`: what every view shows, so that they agree
  function devPeak(ms) {
    const from = Date.now() - ms
    return Math.max(last.dev, ...devs.filter(p => p.t >= from).map(p => p.v))
  }

  // another station: its own data
  function reset() {
    last = shown = null; fall = []; devs = []; lastFall = 0
    redraw()
  }

  function redraw() {
    if (isOpen()) draw()
    if (inlineOpen()) drawInline()
  }

  // ---- window ----
  window.openMpx = function () {
    if (!$('mpxOverlay')) build()
    $('mpxOverlay').style.display = 'flex'
    if (inlineOpen()) draw(); else reset()
    sync()
  }
  function close() { $('mpxOverlay').style.display = 'none'; sync() }

  document.addEventListener('visibilitychange', sync)
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && isOpen()) close() })
  window.addEventListener('resize', redraw)
  // plugins.js, which has addIconToPluginPanel, is loaded later than this file: wait for it
  ;(function addButton(tries) {
    if (typeof addIconToPluginPanel !== 'function' || !document.querySelector('.scrollable-container')) {
      if (tries < 100) setTimeout(() => addButton(tries + 1), 200)
      return
    }
    addIconToPluginPanel('mpxBtn', 'MPX', 'solid', 'wave-square', TITLE)
    setInterval(() => syncTick(), 25)
    setInterval(() => { showWarning(); if (inlineOpen()) drawInline() }, 250)
    $('mpxBtn').onclick = toggleInline
    // the graph opens only from the MPX button, never by itself
  })(0)

  function hoverOn(canvas, drawIt) {
    canvas.onpointermove = ev => { const r = canvas.getBoundingClientRect(); hover = (ev.clientX - r.left) / r.width * fMax(); drawIt() }
    canvas.onpointerleave = () => { hover = null; drawIt() }
  }

  function build() {
    const ov = document.createElement('div'); ov.id = 'mpxOverlay'
    ov.onclick = ev => { if (ev.target === ov) close() }
    const meter = (name, tip, id, right, bar = '') => `<div class="mpx-m" title="${tip}"><div class="t"><span>${name}</span>${right}</div>
      <div class="v" id="${id}">-</div>${bar}</div>`
    ov.innerHTML = `<div id="mpxBox" role="dialog" aria-modal="true" aria-label="${TITLE}"><div class="mpx-head"><div class="panel-title">${TITLE}</div><div id="mpxInfo"></div>
        <button type="button" id="mpxClose" aria-label="Close">✕</button></div>
      <div id="mpxTop"><div id="mpxLeft"><canvas id="mpxLine"></canvas><canvas id="mpxFall"></canvas></div>
      <div id="mpxRight">
        ${meter('Deviation', 'Highest deviation of the multiplex, followed all the time by the tuner, with what the tuner loses of the pilot, L−R and RDS added. Big figure: the highest of the last second; max: of the last 10 s; tuner: the value of the tuner now, without the addition. The limit is 75 kHz; noise on a weak signal adds to it.',
          'mpxDev', '<span id="mpxDevHold"></span>', `<div class="mpx-bar"><i id="mpxDevBar"></i><i class="hold" id="mpxDevHoldBar"></i><b style="left:${75 / DEV_TOP * 100}%"></b></div>`)}
        ${meter('MPX power (60 s)', 'Power of the multiplex over the last minute (ITU-R BS.412): 0 dBr is a sine of 19 kHz deviation, and the limit. Estimated from samples; noise on a weak signal adds to it.',
          'mpxPow', '<span>limit 0 dBr</span>', '<div class="mpx-bar"><i id="mpxPowBar"></i><b style="left:50%"></b></div>')}
        ${meter('Pilot 19 kHz', 'Stereo pilot: 6.75 kHz (9 %) is usual, 6 to 7.5 kHz allowed', 'mpxPilot', '<span id="mpxPilotPct"></span>')}
        ${meter('RDS 57 kHz', 'RDS subcarrier: usually 2 to 4 kHz', 'mpxRds', '<span id="mpxRdsPct"></span>')}
        ${meter('Loudness (estimate)', 'Loudness of the received audio after 50 µs de-emphasis, estimated from the multiplex (BS.1770 weighting, 0 dBFS = 75 kHz). Big figure: momentary; S: short-term, 3 s; L: long-term, the last 10 s.',
          'mpxLoud', '<span id="mpxLoudMore"></span>', '<div class="mpx-bar"><i id="mpxLoudBar"></i></div>')}
        <div class="mpx-m"><div class="t"><span>Deviation, last 60 s</span></div><canvas id="mpxHist"></canvas></div>
      </div></div>
      <div class="mpx-note">0 dB = a sine of 75 kHz deviation · shaded: L+R 0–15 kHz, L−R 23–53 kHz · waterfall: the last minute, newest on top</div></div>`
    document.body.appendChild(ov)
    hoverOn($('mpxLine'), () => drawLine())
    $('mpxClose').onclick = close
  }

  function draw() { drawLine(); drawFall(false); drawMeters(); drawHist() }

  // ---- graph in the page, in the place that Spectrum Graph and Metrics Monitor use too ----
  // Spectrum Graph marks its button while its graph is open (which class depends on its version)
  const graphOn = () => ['active', 'bg-color-4'].some(c => $('spectrum-graph-button')?.classList.contains(c))
  // Spectrum Graph is only in the way when the viewer asked for it: opened by itself it stays hidden under this graph.
  // Its button is never pressed from here, that made the two take turns without end
  let graphAsked = false
  const occupiedBy = () => {
    if (graphAsked && graphOn()) return 'Spectrum Graph'
    return $('mpx-signal-toggle-button')?.classList.contains('active') ? 'Metrics Monitor (MPX/Signal)' : ''
  }
  document.addEventListener('click', ev => {
    if (!ev.isTrusted || !ev.target.closest?.('#spectrum-graph-button')) return
    if (!inlineOpen()) { graphAsked = !graphOn(); return }
    graphAsked = true
    showInline(false)
    if (graphOn()) ev.stopPropagation()       // open underneath already: uncovering it is enough
  }, true)

  // shown unless the viewer closed it; a browser without storage just forgets that
  function remember(on) { try { localStorage.setItem(PREF, on ? '1' : '0') } catch (e) { /* no storage */ } }
  function remembered() { try { return localStorage.getItem(PREF) !== '0' } catch (e) { return true } }
  function autoShow() {
    if (!graphAsked && !inlineOpen() && remembered() && hasPlace() && !occupiedBy()) showInline(true)
  }

  // ---- Audio Levels has its own L and R: then they are left out here ----
  const peakMeterOn = () => { const e = $('stereo-container') || $('stereo-peakmeter-container'); return !!e && e.getClientRects().length > 0 }

  // ---- warning for a weak signal or a narrow filter ----
  const warnUntil = {}
  const warnings = () => Object.keys(warnUntil).filter(k => Date.now() < warnUntil[k])
  function checkReception(raw) {
    const part = String(raw).split(','), signal = parseFloat(part[0].replace(/^S?[a-zA-Z]*/, '')), bw = parseInt(part[3], 10)
    if (signal < MIN_SIGNAL_DBF) warnUntil.Signal = Date.now() + WARN_HOLD_MS
    if (bw > 0 && bw < MIN_BW_KHZ) warnUntil.BW = Date.now() + WARN_HOLD_MS
  }
  function showWarning() {
    const box = $('mpxOverlay'), list = warnings()
    if (!box || !isOpen()) return
    let note = $('mpxWarn')
    if (!note) {
      note = document.createElement('div'); note.id = 'mpxWarn'
      note.style.cssText = 'position:absolute; top:6px; right:44px; color:#ffb300; font-size:13px; font-weight:700;'
      box.querySelector('.mpx-head').appendChild(note)
    }
    note.textContent = list.length ? '\u26A0 ' + list.join(', ') : ''
    $('mpxTop').style.opacity = list.length ? '.5' : ''
  }

  // ---- delay of the sound: the levels from the server are compared with what this browser plays ----
  const SYNC_KEY = 'mpxLrDelay', SYNC_MAX = 1500, SYNC_STEP = 25, SYNC_SPAN = 10000
  let lrDelay = LR_DELAY_MS, lrTarget = LR_DELAY_MS, found = [], sent = [], heard = [], held = [], tap = null, estimatedAt = 0
  try { const v = parseInt(localStorage.getItem(SYNC_KEY), 10); if (v >= 0 && v <= SYNC_MAX) lrDelay = lrTarget = v } catch (e) { /* no storage */ }

  function listen() {
    const player = typeof Stream !== 'undefined' && Stream?.Fallback?.Player
    const source = player?.Amplification, context = player && Stream.Fallback.Audio
    if (!source || !context) return
    if (tap?.source !== source) {
      if (tap) { try { tap.source.disconnect(tap.node) } catch (e) { /* gone with the player */ } }
      const node = context.createAnalyser(); node.fftSize = 2048
      source.connect(node)
      tap = { source, node, context, data: new Float32Array(2048) }
    }
    tap.node.getFloatTimeDomainData(tap.data)
    let sum = 0
    for (const v of tap.data) sum += v * v
    if (sum > 0) heard.push({ t: performance.now() + (context.outputLatency || 0) * 1000, v: 10 * Math.log10(sum / tap.data.length) })
  }

  // the shift at which the two level curves are most alike
  function estimate(now) {
    const sample = (list, from, count) => {
      const out = []
      for (let i = 0, k = 0; i < count; i++) {
        const t = from + i * SYNC_STEP
        while (k + 1 < list.length && list[k + 1].t <= t) k++
        out.push(list[k].v)
      }
      return out
    }
    const count = (SYNC_SPAN - SYNC_MAX) / SYNC_STEP, from = now - SYNC_SPAN + SYNC_MAX
    if (sent.length < 100 || heard.length < 100 || sent[0].t > from - SYNC_MAX || heard[0].t > from) return
    const a = sample(heard, from, count)
    const stats = x => { const m = x.reduce((p, q) => p + q, 0) / x.length; return [m, Math.sqrt(x.reduce((p, q) => p + (q - m) ** 2, 0) / x.length)] }
    const [am, ad] = stats(a)
    let best = 0.5, lag = null
    for (let shift = 0; shift <= SYNC_MAX; shift += SYNC_STEP) {
      const d = sample(sent, from - shift, count), [dm, dd] = stats(d)
      if (ad < 1 || dd < 1) continue             // too even to compare
      let r = 0
      for (let i = 0; i < count; i++) r += (a[i] - am) * (d[i] - dm)
      r /= count * ad * dd
      if (r > best) { best = r; lag = shift }
    }
    if (lag === null) return
    found = [...found, lag].slice(-3)
    lrTarget = [...found].sort((x, y) => x - y)[found.length >> 1]
    try { localStorage.setItem(SYNC_KEY, lrTarget) } catch (e) { /* no storage */ }
  }

  function syncTick() {
    if (!inlineOpen() || peakMeterOn()) return
    const now = performance.now()
    listen()
    while (sent.length && sent[0].t < now - SYNC_SPAN - SYNC_MAX) sent.shift()
    while (heard.length && heard[0].t < now - SYNC_SPAN) heard.shift()
    if (now - estimatedAt > 3000) { estimatedAt = now; estimate(now) }
  }

  // left and right arrive in bunches, as the sound card delivers them: they are played out one every 50 ms
  function playLevels() {
    if (lrQueue.length > LR_QUEUE) lrQueue.splice(0, lrQueue.length - LR_QUEUE)
    const now = performance.now(), arrived = lrQueue.shift()
    if (arrived) { held.push({ t: now, v: arrived }); sent.push({ t: now, v: Math.max(arrived[0], arrived[1]) }) }
    lrDelay += Math.max(-5, Math.min(5, lrTarget - lrDelay))      // without jumps
    let next = null
    while (held.length && held[0].t <= now - lrDelay) next = held.shift().v
    if (!next) return
    lr = next.map((v, i) => !lr || v >= lr[i] ? v : lr[i] + (v - lr[i]) * LR_FALL)
    next.forEach((v, i) => {
      const p = lrPeak[i] ??= { v: -100, since: 0 }
      if (v >= p.v) { p.v = v; p.since = now }
      else if (now - p.since > LR_HOLD_MS) p.v = Math.max(lr[i], p.v - LR_PEAK_FALL * LR_MS / 1000)
    })
    if (!frame && last) { drawnAt = performance.now(); frame = requestAnimationFrame(glide) }
  }

  // adjacent and co-channel interference, from the webserver's own data: S<mode><signal>,<cci>,<aci>,<bandwidth>
  function onTunerData(ev) {
    if (!inlineOpen()) return
    let raw
    try { raw = JSON.parse(ev.data).sigRaw } catch (e) { return }
    if (raw) checkReception(raw)
    if (typeof raw !== 'string') return
    const [cci, aci] = raw.split(',').slice(1, 3).map(v => parseInt(v, 10))
    interference = { aci, cci }
  }

  // the page opens its socket again after a lost connection
  function followTuner() {
    if (window.socket === tunerSock) return
    tunerSock?.removeEventListener('message', onTunerData)
    tunerSock = window.socket
    tunerSock?.addEventListener('message', onTunerData)
  }

  // pilot, deviation and RDS bars · loudness · left and right · spectrum with power and deviation · interference
  function drawInline() {
    const { g, w, h } = ctx('mpxInCanvas'), accent = cssVar('--color-4', '#00d2ff')
    const top = 20, bottom = h - 18, red = '#ff5b5b', dim = 'rgba(255,255,255,.5)'
    const text = (s, x, y, color = dim, align = 'center') => { g.fillStyle = color; g.textAlign = align; g.fillText(s, x, y) }
    const bar = (x, name, value, label, from, to, marks, redFrom = Infinity) => {
      const Y = v => bottom - Math.max(0, Math.min(1, (v - from) / (to - from))) * (bottom - top)
      for (const m of marks) text(m, x - 8, Y(m) + 4, dim, 'right')
      g.fillStyle = 'rgba(255,255,255,.1)'; g.fillRect(x - 4, top, 8, bottom - top)
      if (Number.isFinite(value)) {
        g.fillStyle = accent; g.fillRect(x - 4, Y(value), 8, bottom - Y(value))
        if (value > redFrom) { g.fillStyle = red; g.fillRect(x - 4, Y(value), 8, Y(redFrom) - Y(value)) }
      }
      text(label, x, 13, accent); text(name, x, h - 5, accent)
      return Y
    }
    const warned = warnings(), own = !peakMeterOn()
    g.globalAlpha = warned.length ? 0.5 : 1
    const dev = last ? devPeak(PEAK_MS) : undefined, hold = last ? devPeak(HOLD_MS) : 0
    const one = v => Number.isFinite(v) ? v.toFixed(1) : '-'
    bar(28, 'PILOT', last?.pilot, one(last?.pilot), 0, 10, [0, 2, 4, 6, 8, 10])
    const devY = bar(82, 'MPX', dev, one(dev), 0, 100, [0, 25, 50, 75, 100], 77)
    if (last) { g.fillStyle = red; g.fillRect(78, devY(hold) - 1, 8, 2) }
    bar(130, 'RDS', last?.rds, one(last?.rds), 0, 8, [0, 2, 4, 6, 8])
    bar(182, 'LKFS', last?.lm, one(last?.lm), -36, 0, [0, -9, -18, -27, -36])
    // L, R, SUM, DIFF on the dB scale of Audio Levels, red above 0
    const position = db => {
      if (db <= LR_SCALE[0][0]) return 0
      for (let i = 1; i < LR_SCALE.length; i++) {
        const [d1, p1] = LR_SCALE[i - 1], [d2, p2] = LR_SCALE[i]
        if (db <= d2) return p1 + (db - d1) / (d2 - d1) * (p2 - p1)
      }
      return 1
    }
    const Yl = db => bottom - position(db) * (bottom - top)
    const meter = (x, name, index) => {
      const value = lr?.[index] === undefined ? NaN : lr[index] - LR_REFERENCE
      const peak = lrPeak[index] ? lrPeak[index].v - LR_REFERENCE : NaN
      g.fillStyle = 'rgba(255,255,255,.1)'; g.fillRect(x - 4, top, 8, bottom - top)
      if (Number.isFinite(value)) {
        g.fillStyle = accent; g.fillRect(x - 4, Yl(value), 8, bottom - Yl(value))
        if (value > 0) { g.fillStyle = red; g.fillRect(x - 4, Yl(value), 8, Yl(0) - Yl(value)) }
      }
      if (peak > LR_SCALE[0][0]) { g.fillStyle = peak > 0 ? red : '#fff'; g.fillRect(x - 4, Yl(peak) - 1, 8, 2) }
      text(one(value > -60 ? value : NaN), x, 13, accent); text(name, x, h - 5, accent)
    }
    if (own) {
      const alpha = g.globalAlpha
      g.globalAlpha = 1
      for (const [x, name, index] of [[w - 166, 'L', 0], [w - 122, 'R', 1], [w - 70, 'SUM', 2], [w - 24, 'DIFF', 3]]) {
        meter(x, name, index)
        for (const db of [0, -5, -10, -20, -40]) text(db, x - 7, Yl(db) + 4, dim, 'right')   // left of the bar
      }
      g.globalAlpha = alpha
    }

    const F = fMax(), x0 = 236, x1 = own ? w - 202 : w - 8
    const X = khz => x0 + khz / F * (x1 - x0), Y = db => top + Math.max(0, Math.min(1, (DB_TOP - db) / (DB_TOP - DB_BOTTOM))) * (bottom - top)
    g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,.08)'
    for (let db = 0; db > DB_BOTTOM; db -= DB_GRID) {     // the same scale as in the window
      g.beginPath(); g.moveTo(x0, Y(db)); g.lineTo(x1, Y(db)); g.stroke()
      text(db, x0 - 6, Y(db) + 4, dim, 'right')
    }
    g.setLineDash([3, 4]); g.strokeStyle = 'rgba(255,255,255,.25)'
    for (const [f, name] of [[19, '19 kHz (Pilot)'], [38, '38 kHz'], [57, '57 kHz (RDS)']]) {
      g.beginPath(); g.moveTo(X(f), top); g.lineTo(X(f), bottom); g.stroke()
      text(name, X(f), h - 5, accent)
    }
    g.setLineDash([])
    // the expand button stays at the right end of the spectrum, wherever that is
    const expand = $('mpxInline')?.querySelector('button'); if (expand) expand.style.right = `${w - x1 + 2}px`
    spectrum = { x0, x1 }
    if (last) {
      const db = dbAt()
      trace(g, shown, X, i => Y(db(i)), bottom, accent)
      text(`Deviation ${one(dev)} kHz · max ${one(hold)}    Power ${last.power > 0 ? '+' : ''}${one(last.power)} dBr`, x0, 13, accent, 'left')
      if (hover !== null) {
        const at = Math.max(0, Math.min(shown.length - 1, Math.floor(hover / STEP)))
        text(`${hover.toFixed(1)} kHz: ${db(at).toFixed(1)} dB`, x1 - 30, 13, '#fff', 'right')       // left of the button
      }
    } else text(WAIT, (x0 + x1) / 2, (top + bottom) / 2)

    g.globalAlpha = 1
    if (own) text(`sync ${Math.round(lrDelay)} ms`, x0 + 4, bottom - 4, dim, 'left')
    if (warned.length) {
      const label = warned.join(', '), x = x0 + 8
      g.fillStyle = '#ffb300'; g.beginPath(); g.moveTo(x + 7, 18); g.lineTo(x + 14, 30); g.lineTo(x, 30); g.closePath(); g.fill()
      text('!', x + 7, 29, '#000')
      text(label, x + 20, 29, '#ffb300', 'left')
    }
  }

  function showInline(on) {
    let box = $('mpxInline')
    if (!box) {
      if (!on) return
      box = document.createElement('div'); box.id = 'mpxInline'
      box.innerHTML = '<canvas id="mpxInCanvas"></canvas><button type="button" title="Open the full MPX window"><i class="fa-solid fa-up-right-and-down-left-from-center"></i></button>'
      $('signal-canvas').parentElement.appendChild(box)
      box.querySelector('button').onclick = window.openMpx
      const canvas = box.querySelector('canvas')
      canvas.onpointermove = ev => {
        const x = ev.clientX - canvas.getBoundingClientRect().left, { x0, x1 } = spectrum
        hover = x >= x0 && x <= x1 ? (x - x0) / (x1 - x0) * fMax() : null
        drawInline()
      }
      canvas.onpointerleave = () => { hover = null; drawInline() }
    }
    box.style.display = on ? 'block' : 'none'
    document.body.classList.toggle('mpx-strip', on)
    $('mpxBtn')?.classList.toggle('active', on)
    clearInterval(lrTimer)
    lrTimer = on ? setInterval(playLevels, LR_MS) : null
    lrQueue = []; lr = null; held = []; sent = []; heard = []
    if (on) { followTuner(); drawInline() }
    sync()
  }

  // a page without that place (a small window) cannot show the graph in the page
  const hasPlace = () => !!$('signal-canvas')?.parentElement.getClientRects().length

  function toggleInline() {
    if (inlineOpen()) { remember(false); return showInline(false) }
    const other = occupiedBy()
    if (other) {
      if (typeof sendToast === 'function') sendToast('warning', 'MPX', `Close ${other} first.`, false, false)
      return
    }
    if (!hasPlace()) return window.openMpx()
    graphAsked = false
    remember(true)
    showInline(true)
  }

  // canvas in device pixels; the drawing is in CSS pixels
  function ctx(id) {
    const c = $(id), dpr = window.devicePixelRatio || 1
    const w = Math.max(50, c.clientWidth), h = Math.max(20, c.clientHeight)
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr) }
    const g = c.getContext('2d')
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h)
    g.font = '11px ' + cssVar('--font-mono', 'monospace'); g.textAlign = 'left'
    return { g, w, h }
  }

  // dB of a point of the spectrum drawn
  const dbAt = () => { const { lo, hi } = last; return i => lo + shown[i] / 255 * (hi - lo) }

  // the spectrum as a line, filled down to the base
  function trace(g, v, X, y, base, color) {
    const path = () => { g.beginPath(); for (let i = 0; i < v.length; i++) { const x = X((i + 0.5) * STEP); i ? g.lineTo(x, y(i)) : g.moveTo(x, y(i)) } }
    path(); g.lineTo(X(v.length * STEP), base); g.lineTo(X(0), base); g.closePath(); g.globalAlpha = 0.16; g.fillStyle = color; g.fill(); g.globalAlpha = 1
    path(); g.strokeStyle = color; g.lineWidth = 1.4; g.stroke()
  }

  function drawLine() {
    const { g, w: W, h } = ctx('mpxLine'), H = h - 18, F = fMax(), accent = cssVar('--color-4', '#00d2ff')
    const X = khz => khz / F * W, Y = db => 3 + (DB_TOP - Math.max(db, DB_BOTTOM)) / (DB_TOP - DB_BOTTOM) * (H - 6)
    g.fillStyle = accent; g.globalAlpha = 0.07
    g.fillRect(X(0), 0, X(15), H); g.fillRect(X(23), 0, X(53) - X(23), H); g.globalAlpha = 1
    g.lineWidth = 1
    for (let db = 0; db > DB_BOTTOM; db -= DB_GRID) {
      g.strokeStyle = 'rgba(255,255,255,.08)'; g.beginPath(); g.moveTo(0, Y(db)); g.lineTo(W, Y(db)); g.stroke()
      g.fillStyle = 'rgba(255,255,255,.45)'; g.textAlign = 'right'; g.fillText(db, W - 4, Y(db) - 3); g.textAlign = 'left'    // on the right: the sound, on the left, is the strongest
    }
    for (const [f, name] of [[19, 'pilot'], [38, '38'], [57, 'RDS'], [67, '67']]) {
      g.strokeStyle = 'rgba(255,255,255,.22)'; g.setLineDash(f >= 67 ? [4, 4] : [])
      g.beginPath(); g.moveTo(X(f), 0); g.lineTo(X(f), H); g.stroke(); g.setLineDash([])
      g.fillStyle = 'rgba(255,255,255,.6)'; g.fillText(name, X(f) + 4, 12)
    }
    g.fillStyle = 'rgba(255,255,255,.5)'
    const every = W < 420 ? 20 : 10
    for (let f = 0; X(f) < W - 40; f += every) g.fillText(`${f}`, X(f) + 2, h - 5)
    g.textAlign = 'right'; g.fillText('kHz', W - 3, h - 5); g.textAlign = 'left'
    const info = $('mpxInfo')
    if (!last) { info.textContent = WAIT; return }
    const v = shown, at = dbAt()
    trace(g, v, X, i => Y(at(i)), H, accent)
    let text = ''
    if (hover !== null) {
      const db = at(Math.max(0, Math.min(v.length - 1, Math.floor(hover / STEP))))
      g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(hover), 0); g.lineTo(X(hover), H); g.stroke()
      text = `${hover.toFixed(1)} kHz: ${db.toFixed(1)} dB (${(75 * Math.pow(10, db / 20)).toFixed(2)} kHz)`
    }
    info.textContent = text
  }

  function drawFall(one) {
    const f = $('mpxFall'), h = f.getContext('2d')
    if (f.width !== POINTS || f.height !== HIST) { f.width = POINTS; f.height = HIST; one = false }
    const row = line => { const img = h.createImageData(POINTS, 1); for (let i = 0; i < POINTS; i++) img.data.set([...pal[line[i] || 0], 255], i * 4); return img }
    if (one && fall.length) {
      h.drawImage(f, 0, 0, POINTS, HIST - 1, 0, 1, POINTS, HIST - 1)
      h.putImageData(row(fall[0]), 0, 0)
    } else {
      h.fillStyle = '#05080c'; h.fillRect(0, 0, POINTS, HIST)
      fall.forEach((line, y) => h.putImageData(row(line), 0, y))
    }
  }

  function drawMeters() {
    const text = (id, s) => { $(id).textContent = s }
    const value = (id, v, unit) => { const small = document.createElement('small'); small.textContent = unit; $(id).replaceChildren(v, small) }
    const bar = (id, v, from, to, over = false) => {
      $(id).style.width = Math.max(0, Math.min(100, (v - from) / (to - from) * 100)) + '%'
      $(id).classList.toggle('over', over)
    }
    if (!last) {
      for (const id of ['mpxDev', 'mpxPow', 'mpxPilot', 'mpxRds', 'mpxLoud']) text(id, '-')
      for (const id of ['mpxDevHold', 'mpxPilotPct', 'mpxRdsPct', 'mpxLoudMore']) text(id, '')
      for (const id of ['mpxDevBar', 'mpxDevHoldBar', 'mpxPowBar', 'mpxLoudBar']) $(id).style.width = '0'
      return
    }
    const dev = devPeak(PEAK_MS), hold = devPeak(HOLD_MS)
    const percent = v => `${(v / 75 * 100).toFixed(1)} %`
    value('mpxDev', dev.toFixed(1), 'kHz'); text('mpxDevHold', `tuner ${last.tuner.toFixed(1)} · max ${hold.toFixed(1)}`)
    bar('mpxDevBar', dev, 0, DEV_TOP, dev > 77); bar('mpxDevHoldBar', hold, 0, DEV_TOP)
    value('mpxPow', (last.power > 0 ? '+' : '') + last.power.toFixed(1), 'dBr'); bar('mpxPowBar', last.power, -9, 9, last.power > 0.2)
    value('mpxPilot', last.pilot.toFixed(1), 'kHz'); text('mpxPilotPct', percent(last.pilot))
    value('mpxRds', last.rds.toFixed(1), 'kHz'); text('mpxRdsPct', percent(last.rds))
    value('mpxLoud', last.lm.toFixed(1), 'LKFS'); text('mpxLoudMore', `S ${last.ls.toFixed(1)} · L ${last.ll.toFixed(1)}`)
    bar('mpxLoudBar', last.lm, -36, 0)
  }

  function drawHist() {
    const { g, w: W, h: H } = ctx('mpxHist'), now = Date.now()
    const Y = k => H - 3 - Math.min(k, DEV_TOP) / DEV_TOP * (H - 6), X = at => W - (now - at) / 60000 * W
    g.strokeStyle = 'rgba(255,91,91,.7)'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(0, Y(75)); g.lineTo(W, Y(75)); g.stroke(); g.setLineDash([])
    g.fillStyle = 'rgba(255,255,255,.5)'; g.fillText('75 kHz', 4, Y(75) - 3)
    g.beginPath(); g.strokeStyle = cssVar('--color-4', '#00d2ff'); g.lineWidth = 1.2
    devs.forEach((p, i) => i ? g.lineTo(X(p.t), Y(p.v)) : g.moveTo(X(p.t), Y(p.v)))
    g.stroke()
  }
})()
