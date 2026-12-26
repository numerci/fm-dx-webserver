// MPX analyser, ported from SI-webserver public/js/mpx.js (C) 2026 Mihai Popa, GPL-3.0

;(function () {
  const css = `
  #mpxOverlay { position:fixed; inset:0; background:rgba(0,0,0,.85); z-index:9999; display:none; align-items:center; justify-content:center; }
  #mpxBox { background:var(--color-1); border:1px solid var(--color-4); border-radius:8px; width:min(1100px,96vw); max-height:94vh; overflow:auto; padding:18px 20px; box-sizing:border-box; box-shadow:0 0 40px rgba(0,0,0,.5); }
  #mpxBox .mpx-head { display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:12px; }
  #mpxBox .mpx-head .panel-title { margin:0; }
  #mpxInfo { flex:1; font-family:var(--font-mono,monospace); font-size:12px; color:var(--color-text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  #mpxClose { background:transparent; border:1px solid var(--color-3); color:var(--color-text); border-radius:4px; cursor:pointer; padding:4px 10px; font-size:14px; }
  #mpxTop { display:flex; gap:16px; align-items:stretch; }
  #mpxLeft { flex:1; min-width:0; }
  #mpxRight { width:230px; flex:none; display:flex; flex-direction:column; gap:12px; font-size:12px; }
  #mpxLine, #mpxFall, #mpxHist { width:100%; display:block; border-radius:6px; background:#05080c; }
  #mpxLine { height:240px; cursor:crosshair; touch-action:pan-y; }
  #mpxFall { height:200px; margin-top:6px; }
  #mpxHist { height:90px; margin-top:4px; }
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
  @media (max-width: 760px) {
    #mpxBox { padding:12px; }
    #mpxTop { flex-direction:column; }
    #mpxRight { width:100%; }
    #mpxLine { height:190px; }
    #mpxFall { height:120px; }
  }`
  const st2 = `
  #mpxBox .mpx-head { position:relative; display:block; text-align:center; min-height:32px; }
  #mpxBox .mpx-head .panel-title { display:block; width:100%; margin:0; padding:0 40px; box-sizing:border-box; text-align:center; white-space:nowrap; line-height:32px; }
  #mpxBox #mpxClose { position:absolute; top:0; right:0; width:32px !important; min-width:0; height:32px; margin:0; padding:0; line-height:1; }
  #mpxBox #mpxInfo { display:block; min-height:16px; text-align:center; }
  #mpxBtn.active { background-color:var(--color-2) !important; filter:brightness(120%); }
  #mpxInline { position:absolute; inset:0; z-index:5; display:none; background:var(--color-main,#1d2a2d); }
  #mpxInline canvas { width:100%; height:100%; display:block; cursor:crosshair; }
  #mpxInline button { position:absolute; top:6px; right:40px; width:28px !important; min-width:0; height:28px; padding:0; border:0; border-radius:4px; background:var(--color-4); color:var(--color-main,#111); cursor:pointer; }`
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st); st.textContent += st2

  const STEP = 0.25           // kHz between two points of the spectrum; how far it goes is in its length
  const FMAX = 100            // kHz, the most that is shown (vtuner sends up to 128)
  const HIST = 240            // waterfall lines, 4 a second: 1 min
  const HOLD_MS = 10000
  const DEV_TOP = 150         // kHz, right end of the deviation bar and top of its graph

  let last = null, fall = [], devs = [], hover = null, lastFall = 0, watching = false
  const $ = id => document.getElementById(id)
  const TEXT = {"mpx_title": "MPX analyser", "mpx_dev": "Deviation", "mpx_dev_tip": "Highest deviation of the multiplex, followed all the time by the tuner. The limit is 75 kHz; noise on a weak signal adds to it.", "mpx_power": "MPX power (60 s)", "mpx_power_tip": "Power of the multiplex over the last minute (ITU-R BS.412): 0 dBr is a sine of 19 kHz deviation, and the limit. Estimated from samples; noise on a weak signal adds to it.", "mpx_limit": "limit 0 dBr", "mpx_pilot": "Pilot 19 kHz", "mpx_pilot_tip": "Stereo pilot: 6.75 kHz (9 %) is usual, 6 to 7.5 kHz allowed", "mpx_rds": "RDS 57 kHz", "mpx_rds_tip": "RDS subcarrier: usually 2 to 4 kHz", "mpx_hist": "Deviation, last 60 s", "mpx_mark_pilot": "pilot", "mpx_wait": "Waiting for the tuner…", "mpx_note": "0 dB = a sine of 75 kHz deviation · shaded: L+R 0–15 kHz, L−R 23–53 kHz · waterfall: the last minute, newest on top"}
  const tr = k => TEXT[k] || k
  const css1 = (name, d) => getComputedStyle(document.body).getPropertyValue(name).trim() || d
  const isOpen = () => $('mpxOverlay')?.style.display === 'flex'

  const pal = Array.from({ length: 256 }, (_, v) => {
    const x = v / 255
    return [Math.round(255 * Math.min(1, Math.max(0, 1.8 * x - 0.6))),
            Math.round(255 * Math.min(1, Math.max(0, x < 0.7 ? x * 1.4 : 2.2 - 1.8 * x))),
            Math.round(255 * Math.min(1, Math.max(0, 0.35 + x * 1.6 - (x > 0.5 ? (x - 0.5) * 3 : 0))))]
  })

  function decode(b64) {
    const bin = atob(b64), v = new Uint8Array(Math.min(bin.length, FMAX / STEP))
    for (let i = 0; i < v.length; i++) v[i] = bin.charCodeAt(i)
    return v
  }
  const fMax = () => (last ? last.v.length * STEP : 73)

  // ---- connection to the plugin's server part ----
  let sock = null
  function connect() {
    sock = new WebSocket(location.origin.replace(/^http/, 'ws') + location.pathname.replace(/\/?$/, '/') + 'data_plugins')
    sock.onopen = () => { watching = false; watch() }
    sock.onmessage = ev => {
      let m; try { m = JSON.parse(ev.data) } catch (e) { return }
      if (m.type === 'mpx') update(m)
      else if (m.type === 'mpxReset') reset()
    }
    sock.onclose = () => setTimeout(connect, 3000)
  }

  function update(msg) {
    if (!(isOpen() || inlineOpen()) || !msg.data) return
    const now = Date.now()
    last = { ...msg, v: decode(msg.data) }
    const newLine = now - lastFall >= 240
    if (newLine) { lastFall = now; fall.unshift(last.v); if (fall.length > HIST) fall.pop() }
    devs.push({ t: now, v: msg.p999 })
    while (devs.length && now - devs[0].t > 60000) devs.shift()
    if (inlineOpen()) drawInline()
    if (!isOpen()) return
    drawLine(); if (newLine) drawFall(true); drawMeters(); drawHist()
  }

  // another station: its own data
  function reset() {
    last = null; fall = []; devs = []; lastFall = 0
    if (isOpen()) draw()
    if (inlineOpen()) drawInline()
  }

  // ---- window ----
  window.openMpx = function () {
    if (!$('mpxOverlay')) build()
    texts()
    $('mpxOverlay').style.display = 'flex'
    if (inlineOpen()) draw(); else reset()
    watch()
  }
  function close() { $('mpxOverlay').style.display = 'none'; watch() }

  // the receiver measures only while somebody looks
  function watch() {
    const on = !!(isOpen() || inlineOpen()) && !document.hidden
    if (on === watching) return
    if (!sock || sock.readyState !== WebSocket.OPEN) return
    watching = on
    sock.send(JSON.stringify({ type: 'mpxWatch', on }))
  }
  document.addEventListener('visibilitychange', watch)
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && isOpen()) close() })
  window.addEventListener('resize', () => { if (isOpen()) draw() })
  connect()
  // plugins.js, which has addIconToPluginPanel, is loaded later than this file: wait for it
  ;(function addButton(tries) {
    if (typeof addIconToPluginPanel !== 'function' || !document.querySelector('.scrollable-container')) {
      if (tries < 100) setTimeout(() => addButton(tries + 1), 200)
      return
    }
    addIconToPluginPanel('mpxBtn', 'MPX', 'solid', 'wave-square', TEXT.mpx_title)
    document.getElementById('mpxBtn').onclick = toggleInline
  })(0)

  function build() {
    const ov = document.createElement('div'); ov.id = 'mpxOverlay'
    ov.onclick = ev => { if (ev.target === ov) close() }
    const meter = (key, id, right, bar) => `<div class="mpx-m" data-mpx-title="${key}_tip"><div class="t"><span data-mpx="${key}"></span>${right}</div>
      <div class="v" id="${id}">-</div>${bar || ''}</div>`
    ov.innerHTML = `<div id="mpxBox"><div class="mpx-head"><div class="panel-title" data-mpx="mpx_title"></div><div id="mpxInfo"></div>
        <button type="button" id="mpxClose">✕</button></div>
      <div id="mpxTop"><div id="mpxLeft"><canvas id="mpxLine"></canvas><canvas id="mpxFall"></canvas></div>
      <div id="mpxRight">
        ${meter('mpx_dev', 'mpxDev', '<span id="mpxDevHold"></span>', `<div class="mpx-bar"><i id="mpxDevBar"></i><i class="hold" id="mpxDevHoldBar"></i><b style="left:${75 / DEV_TOP * 100}%"></b></div>`)}
        ${meter('mpx_power', 'mpxPow', '<span data-mpx="mpx_limit"></span>', '<div class="mpx-bar"><i id="mpxPowBar"></i><b style="left:50%"></b></div>')}
        ${meter('mpx_pilot', 'mpxPilot', '<span id="mpxPilotPct"></span>')}
        ${meter('mpx_rds', 'mpxRds', '<span id="mpxRdsPct"></span>')}
        <div class="mpx-m"><div class="t"><span data-mpx="mpx_hist"></span></div><canvas id="mpxHist"></canvas></div>
      </div></div>
      <div class="mpx-note" data-mpx="mpx_note"></div></div>`
    document.body.appendChild(ov)
    const c = $('mpxLine')
    c.onpointermove = ev => { const r = c.getBoundingClientRect(); hover = (ev.clientX - r.left) / r.width * fMax(); drawLine() }
    c.onpointerleave = () => { hover = null; drawLine() }
    $('mpxClose').onclick = close
  }

  function texts() {
    const ov = $('mpxOverlay'); if (!ov) return
    ov.querySelectorAll('[data-mpx]').forEach(e => { e.textContent = tr(e.dataset.mpx) })
    ov.querySelectorAll('[data-mpx-title]').forEach(e => { e.title = tr(e.dataset.mpxTitle) })
    if (isOpen()) draw()
  }

  function draw() { drawLine(); drawFall(false); drawMeters(); drawHist() }

  // ---- graph in the place of Spectrum Graph ----
  const inlineOpen = () => $('mpxInline')?.style.display === 'block'
  const spectrumOpen = () => {
    if ($('spectrum-graph-button')?.classList.contains('active')) return true
    const c = $('sdr-graph')
    return !!c && !!c.offsetParent && getComputedStyle(c).visibility !== 'hidden'
  }
  function drawInline() { drawLine('mpxInCanvas') }

  function showInline(on) {
    let box = $('mpxInline')
    if (!box) {
      if (!on) return
      const host = $('signal-canvas')?.parentElement
      if (!host) return openMpx()
      host.style.position = 'relative'
      box = document.createElement('div'); box.id = 'mpxInline'
      box.innerHTML = '<canvas id="mpxInCanvas"></canvas><button type="button" title="Open the full MPX window"><i class="fa-solid fa-up-right-and-down-left-from-center"></i></button>'
      host.appendChild(box)
      box.querySelector('button').onclick = openMpx
      const c = box.querySelector('canvas')
      c.onpointermove = ev => { const r = c.getBoundingClientRect(); hover = (ev.clientX - r.left) / r.width * fMax(); drawInline() }
      c.onpointerleave = () => { hover = null; drawInline() }
    }
    box.style.display = on ? 'block' : 'none'
    $('mpxBtn')?.classList.toggle('active', on)
    if (on) drawInline()
    watch()
  }

  function toggleInline() {
    if (inlineOpen()) return showInline(false)
    if (spectrumOpen()) {
      if (typeof sendToast === 'function') sendToast('warning', 'MPX', 'Close Spectrum Graph first.', false, false)
      return
    }
    showInline(true)
  }
  // Spectrum Graph opened: make room for it
  setInterval(() => { if (inlineOpen() && spectrumOpen()) showInline(false) }, 200)
  window.addEventListener('resize', () => { if (inlineOpen()) drawInline() })

  // canvas in device pixels; the drawing is in CSS pixels
  function ctx(id) {
    const c = $(id), dpr = window.devicePixelRatio || 1
    const w = Math.max(50, c.clientWidth), h = Math.max(20, c.clientHeight)
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr) }
    const g = c.getContext('2d')
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h)
    g.font = '11px ' + css1('--font-mono', 'monospace'); g.textAlign = 'left'
    return { g, w, h }
  }

  function drawLine(id = 'mpxLine') {
    const { g, w: W, h } = ctx(id), H = h - 18, F = fMax(), accent = css1('--color-4', '#00d2ff')
    const lo = last ? last.lo : -80, hi = last ? last.hi : 0
    const X = khz => khz / F * W, Y = db => 3 + (hi - db) / (hi - lo) * (H - 6)
    g.fillStyle = accent; g.globalAlpha = 0.07
    g.fillRect(X(0), 0, X(15), H); g.fillRect(X(23), 0, X(53) - X(23), H); g.globalAlpha = 1
    g.lineWidth = 1
    for (let db = hi - 10; db > lo; db -= 10) {
      g.strokeStyle = 'rgba(255,255,255,.08)'; g.beginPath(); g.moveTo(0, Y(db)); g.lineTo(W, Y(db)); g.stroke()
      g.fillStyle = 'rgba(255,255,255,.45)'; g.textAlign = 'right'; g.fillText(db, W - 4, Y(db) - 3); g.textAlign = 'left'    // on the right: the sound, on the left, is the strongest
    }
    const marks = [[19, tr('mpx_mark_pilot')], [38, '38'], [57, 'RDS'], [67, '67'], [76, '76'], [92, '92']].filter(m => m[0] < F)
    for (const [f, name] of marks) {
      g.strokeStyle = 'rgba(255,255,255,.22)'; g.setLineDash(f >= 67 ? [4, 4] : [])
      g.beginPath(); g.moveTo(X(f), 0); g.lineTo(X(f), H); g.stroke(); g.setLineDash([])
      g.fillStyle = 'rgba(255,255,255,.6)'; g.fillText(name, X(f) + 4, 12)
    }
    g.fillStyle = 'rgba(255,255,255,.5)'
    const every = W < 420 ? 20 : 10
    for (let f = 0; X(f) < W - 40; f += every) g.fillText(`${f}`, X(f) + 2, h - 5)
    g.textAlign = 'right'; g.fillText('kHz', W - 3, h - 5); g.textAlign = 'left'
    const info = id === 'mpxLine' ? $('mpxInfo') : null
    if (!last) { if (info) info.textContent = tr('mpx_wait'); else g.fillText(tr('mpx_wait'), 8, H - 8); return }
    const v = last.v, dbAt = i => lo + v[i] / 255 * (hi - lo)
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
    else if (text) g.fillText(text, 8, 28)
  }

  function drawFall(one) {
    const f = $('mpxFall'), n = last ? last.v.length : 292, h = f.getContext('2d')
    if (f.width !== n || f.height !== HIST) { f.width = n; f.height = HIST; one = false }
    const row = line => { const img = h.createImageData(n, 1); for (let i = 0; i < n; i++) { const p = pal[line[i] || 0]; img.data.set([p[0], p[1], p[2], 255], i * 4) } return img }
    if (one && fall.length) {
      h.drawImage(f, 0, 0, n, HIST - 1, 0, 1, n, HIST - 1)
      h.putImageData(row(fall[0]), 0, 0)
    } else {
      h.fillStyle = '#05080c'; h.fillRect(0, 0, n, HIST)
      fall.forEach((line, y) => h.putImageData(row(line), 0, y))
    }
  }

  const pct = (v, a, b) => Math.max(0, Math.min(100, (v - a) / (b - a) * 100)) + '%'

  function drawMeters() {
    const set = (id, html) => { $(id).innerHTML = html }
    const val = (v, d, unit) => `${v}<small>${unit}</small>`
    if (!last) {
      for (const id of ['mpxDev', 'mpxPow', 'mpxPilot', 'mpxRds']) set(id, '-')
      for (const id of ['mpxDevHold', 'mpxPilotPct', 'mpxRdsPct']) set(id, '')
      for (const id of ['mpxDevBar', 'mpxDevHoldBar', 'mpxPowBar']) $(id).style.width = '0'
      return
    }
    const now = Date.now(), hold = Math.max(...devs.filter(p => now - p.t <= HOLD_MS).map(p => p.v))
    set('mpxDev', val(last.p999.toFixed(1), 1, 'kHz'))
    set('mpxDevHold', `max ${hold.toFixed(1)}`)
    $('mpxDevBar').style.width = pct(last.p999, 0, DEV_TOP); $('mpxDevBar').classList.toggle('over', last.p999 > 77)
    $('mpxDevHoldBar').style.width = pct(hold, 0, DEV_TOP)
    set('mpxPow', val((last.power > 0 ? '+' : '') + last.power.toFixed(1), 1, 'dBr'))
    $('mpxPowBar').style.width = pct(last.power, -9, 9); $('mpxPowBar').classList.toggle('over', last.power > 0.2)
    set('mpxPilot', val(last.pilot.toFixed(1), 1, 'kHz')); set('mpxPilotPct', `${(last.pilot / 75 * 100).toFixed(1)} %`)
    set('mpxRds', val(last.rds.toFixed(1), 1, 'kHz')); set('mpxRdsPct', `${(last.rds / 75 * 100).toFixed(1)} %`)
  }

  function drawHist() {
    const { g, w: W, h: H } = ctx('mpxHist'), now = Date.now()
    const Y = k => H - 3 - Math.min(k, DEV_TOP) / DEV_TOP * (H - 6), X = at => W - (now - at) / 60000 * W
    g.strokeStyle = 'rgba(255,91,91,.7)'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(0, Y(75)); g.lineTo(W, Y(75)); g.stroke(); g.setLineDash([])
    g.fillStyle = 'rgba(255,255,255,.5)'; g.fillText('75 kHz', 4, Y(75) - 3)
    g.beginPath(); g.strokeStyle = css1('--color-4', '#00d2ff'); g.lineWidth = 1.2
    devs.forEach((p, i) => i ? g.lineTo(X(p.t), Y(p.v)) : g.moveTo(X(p.t), Y(p.v)))
    g.stroke()
  }
})()
