// MPX analyser, ported from SI-webserver public/js/mpx.js (C) 2026 Mihai Popa, GPL-3.0

;(function () {
  const CSS = `
  #mpxOverlay { position:fixed; inset:0; background:rgba(0,0,0,.85); z-index:9999; display:none; align-items:center; justify-content:center; }
  #mpxBox { background:var(--color-1); border:1px solid var(--color-4); border-radius:8px; width:min(1100px,96vw); max-height:94vh; overflow:auto; padding:18px 20px; box-sizing:border-box; box-shadow:0 0 40px rgba(0,0,0,.5); }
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
  #mpxInline { position:absolute; inset:0; z-index:5; display:none; background:var(--color-main,#1d2a2d); }
  #mpxInline canvas { width:100%; height:100%; display:block; cursor:crosshair; }
  #mpxInline button { position:absolute; top:6px; right:40px; width:28px !important; min-width:0; height:28px; padding:0; border:0; border-radius:4px; background:var(--color-4); color:var(--color-main,#111); cursor:pointer; }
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
  const HOLD_MS = 10000
  const DEV_TOP = 150         // kHz, right end of the deviation bar and top of its graph
  const DB_TOP = 12, DB_BOTTOM = -72, DB_GRID = 12      // range and lines of the spectrum graph, dB
  const TICK_MS = 200
  const STALE_MS = 3000       // without data: what is shown is not the present any more
  const ASK_MS = 5000         // without data: ask again, the server part can have been started later than this page
  const RECONNECT_MS = 3000
  const GLIDE_MS = 30         // time constant of the spectrum drawn
  const GLIDE_END = 0.25      // of the 256 levels: near enough

  let last = null, fall = [], devs = [], hover = null, lastFall = 0
  let shown = null, frame = 0, drawnAt = 0      // the spectrum drawn, its next screen refresh, the time of the last one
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
    const now = Date.now()
    if (last && now - dataAt > STALE_MS) { last = shown = null; redraw() }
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
    $('mpxBtn').onclick = toggleInline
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
        ${meter('Deviation', 'Highest deviation of the multiplex, followed all the time by the tuner, with what the tuner loses of the pilot, L−R and RDS added; the small figure, tuner, is without it. The limit is 75 kHz; noise on a weak signal adds to it.',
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
  const occupiedBy = () => {
    const c = $('sdr-graph')
    if ($('spectrum-graph-button')?.classList.contains('active') || (c?.offsetParent && getComputedStyle(c).visibility !== 'hidden')) return 'Spectrum Graph'
    return $('mpx-signal-toggle-button')?.classList.contains('active') ? 'Metrics Monitor (MPX/Signal)' : ''
  }
  function drawInline() { drawLine('mpxInCanvas') }

  function showInline(on) {
    let box = $('mpxInline')
    if (!box) {
      if (!on) return
      box = document.createElement('div'); box.id = 'mpxInline'
      box.innerHTML = '<canvas id="mpxInCanvas"></canvas><button type="button" title="Open the full MPX window"><i class="fa-solid fa-up-right-and-down-left-from-center"></i></button>'
      $('signal-canvas').parentElement.appendChild(box)
      box.querySelector('button').onclick = window.openMpx
      hoverOn(box.querySelector('canvas'), drawInline)
    }
    box.style.display = on ? 'block' : 'none'
    $('mpxBtn')?.classList.toggle('active', on)
    if (on) drawInline()
    sync()
  }

  function toggleInline() {
    if (inlineOpen()) return showInline(false)
    const other = occupiedBy()
    if (other) {
      if (typeof sendToast === 'function') sendToast('warning', 'MPX', `Close ${other} first.`, false, false)
      return
    }
    // no place for it on this page or in this window
    if (!$('signal-canvas')?.parentElement.getClientRects().length) return window.openMpx()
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

  function drawLine(id = 'mpxLine') {
    const { g, w: W, h } = ctx(id), H = h - 18, F = fMax(), accent = cssVar('--color-4', '#00d2ff')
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
    const info = id === 'mpxLine' ? $('mpxInfo') : null
    if (!last) { if (info) info.textContent = WAIT; else g.fillText(WAIT, 8, H - 8); return }
    const { lo, hi } = last, v = shown, dbAt = i => lo + v[i] / 255 * (hi - lo)
    const path = () => { g.beginPath(); for (let i = 0; i < v.length; i++) { const x = X((i + 0.5) * STEP), y = Y(dbAt(i)); i ? g.lineTo(x, y) : g.moveTo(x, y) } }
    path(); g.lineTo(W, H); g.lineTo(0, H); g.closePath(); g.globalAlpha = 0.16; g.fillStyle = accent; g.fill(); g.globalAlpha = 1
    path(); g.strokeStyle = accent; g.lineWidth = 1.4; g.stroke()
    let text = ''
    if (hover !== null) {
      const db = dbAt(Math.max(0, Math.min(v.length - 1, Math.floor(hover / STEP))))
      g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(hover), 0); g.lineTo(X(hover), H); g.stroke()
      text = `${hover.toFixed(1)} kHz: ${db.toFixed(1)} dB (${(75 * Math.pow(10, db / 20)).toFixed(2)} kHz)`
    }
    if (info) info.textContent = text
    else if (text) { g.fillStyle = 'rgba(255,255,255,.8)'; g.fillText(text, 8, 28) }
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
    const now = Date.now(), hold = Math.max(last.dev, ...devs.filter(p => now - p.t <= HOLD_MS).map(p => p.v))
    const percent = v => `${(v / 75 * 100).toFixed(1)} %`
    value('mpxDev', last.dev.toFixed(1), 'kHz'); text('mpxDevHold', `tuner ${last.tuner.toFixed(1)} · max ${hold.toFixed(1)}`)
    bar('mpxDevBar', last.dev, 0, DEV_TOP, last.dev > 77); bar('mpxDevHoldBar', hold, 0, DEV_TOP)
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
