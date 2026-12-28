// Stereo vu meter and spectrum. The levels are measured by stpeakmeter_server.js on the audio captured
// by the webserver, so they do not depend on the player or its volume and move without pressing Play.

(() => {
  // the setup pages load the plugins too
  const path = location.pathname;
  if (path.endsWith('setup') || path.endsWith('wizard')) return;

  const CONFIG = {
    audio: {
      reference: -7.3,     // L / R: sample peak in dBFS shown as 0 dB, matched to the reference analyser
      bandReference: -12.5, // spectrum: RMS of a band in dBFS shown as 0 dB; lower value = longer bars
      attack: 15,          // ms, rise
      release: 120,        // ms, fall
      peakHold: 1500,      // ms
      peakFall: 20         // dB per second after the hold
    },

    meterStyle: 'led',     // default look, 'led' or 'bar'; visitors switch with the buttons in the window
    openSpectrumGraph: true, // open the Spectrum Graph plugin, if it is installed, when the page loads

    // dB -> position on the bar; more room between -10 and +3
    scale: [[-40, 0], [-30, 0.10], [-20, 0.23], [-10, 0.41], [-5, 0.56], [-3, 0.66], [-1, 0.77], [0, 0.84], [1, 0.90], [3, 0.98], [4, 1]],

    colors: { low: 'hsl(120, 100%, 50%)', mid: 'hsl(60, 100%, 50%)', high: 'hsl(0, 100%, 50%)' },

    title: 'AUDIO LEVELS',
    width: '50%',          // of the row; the rest is in px
    height: 123,
    barHeight: 15,
    spacing: 10,           // between L and R
    contentTop: 60,
    labelLeft: 5,
    canvasLeft: 25,
    canvasRight: 5
  };

  // The button is created late and works only once its plugin is ready, so it is pressed until it shows as active.
  // Not on a phone held upright: Spectrum Graph has no room there and answers every press with a message
  function openSpectrumGraph() {
    let attempts = 0;
    const interval = setInterval(() => {
      const button = document.getElementById('spectrum-graph-button');
      const active = button?.classList.contains('active') || button?.classList.contains('bg-color-4');
      if (active || ++attempts > 60) return clearInterval(interval);
      if (button && !(innerWidth < 480 && innerHeight > innerWidth)) button.click();
    }, 500);
  }
  if (CONFIG.openSpectrumGraph) openSpectrumGraph();

  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)) return;

  const SILENT = -100;     // dB, no signal
  const newLevel = () => ({ current: SILENT, peak: SILENT, since: 0 });
  const left = newLevel(), right = newLevel();
  let container, canvas, ctx, caption;
  let textColor = '#fff';

  // ---- panel ----
  function build() {
    const { contentTop, barHeight, spacing, canvasLeft, canvasRight } = CONFIG;

    container = document.createElement('div');
    container.id = 'stereo-container';
    container.className = 'panel-33';
    container.title = 'Click to open the audio levels window';
    container.style.cssText = `width:${CONFIG.width}; height:${CONFIG.height}px; position:relative; border-radius:18px;
      margin-top:19px; overflow:hidden; user-select:none; cursor:pointer;`;
    container.addEventListener('click', openWindow);

    caption = document.createElement('h2');
    caption.textContent = CONFIG.title;

    canvas = document.createElement('canvas');      // display is set because the webserver hides all canvases in a narrow window
    canvas.id = 'stereo-audiometer-canvas';
    canvas.style.cssText = `display:block; position:absolute; width:calc(100% - ${canvasLeft + canvasRight}px); height:${barHeight * 2 + spacing}px;
      top:${contentTop}px; left:${canvasLeft}px; background:transparent !important;`;
    ctx = canvas.getContext('2d');

    container.append(caption, canvas,
      createLabel('L', contentTop), createLabel('R', contentTop + barHeight + spacing),
      createScale(contentTop - 15), createScale(contentTop + barHeight * 2 + spacing + 3));

    const signal = document.getElementById('freq-container')?.nextElementSibling;
    if (signal) signal.after(container); else document.body.append(container);
  }

  function createLabel(text, top) {
    const label = document.createElement('div');
    label.textContent = text;
    label.style.cssText = `position:absolute; left:${CONFIG.labelLeft}px; top:${top + CONFIG.barHeight / 2 - 6}px;
      font:bold 9px Arial; z-index:2; text-shadow:1px 1px 2px black;`;
    return label;
  }

  // dB value -> 0..1 along the bar
  function position(db) {
    const t = CONFIG.scale;
    if (db <= t[0][0]) return 0;
    for (let i = 1; i < t.length; i++) {
      const [d1, p1] = t[i - 1], [d2, p2] = t[i];
      if (db <= d2) return p1 + (db - d1) / (d2 - d1) * (p2 - p1);
    }
    return 1;
  }

  const signed = db => (db > 0 ? '+' : '') + db;
  const scaleMarks = CONFIG.scale.slice(0, -1);      // the last point is only the end of the bar

  // the numbers stand exactly where the bar reaches that level
  function createScale(top) {
    const scale = document.createElement('div');
    scale.style.cssText = `position:absolute; left:${CONFIG.canvasLeft}px; top:${top}px;
      width:calc(100% - ${CONFIG.canvasLeft + CONFIG.canvasRight}px); height:14px; font:10px Arial, sans-serif;`;
    scaleMarks.forEach(([db, at], i) => {
      const n = document.createElement('span');
      n.textContent = signed(db);
      n.style.cssText = `position:absolute; left:${at * 100}%; transform:translateX(${i ? '-50%' : '0'});`;
      scale.append(n);
    });
    return scale;
  }

  // the text drawn on the canvases follows the theme, which is set on the root element
  function followTheme() {
    const read = () => { textColor = getComputedStyle(document.body).color; };
    const observer = new MutationObserver(read);
    for (const element of [document.documentElement, document.body]) observer.observe(element, { attributes: true, attributeFilter: ['class', 'style'] });
    read();
  }

  // ---- levels from the server, in dB relative to the reference ----
  // the capture arrives in bursts: the readings wait in a queue and are shown at the pace they were measured
  const PERIOD = 20;       // ms of audio in one reading, as in stpeakmeter_server.js
  const ASK_MS = 5000;     // without data: ask again, the server part can have been started later than this page connected
  const queue = [];
  let socket = null, dataAt = 0;
  let feed = { l: SILENT, r: SILENT, b: [] }, received = -Infinity, due = 0;
  let bands = [], bandLevels = [];
  let highest = [SILENT, SILENT];    // highest L / R peak since the last reset, dB

  // the spectrum is measured and sent only while the window is open
  function watch() {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'stpeakWatch', on: !document.hidden, bands: !!win }));
  }

  function connect() {
    socket = new WebSocket(location.origin.replace(/^http/, 'ws') + path.replace(/\/?$/, '/') + 'data_plugins');
    socket.binaryType = 'arraybuffer';
    socket.onopen = watch;
    socket.onmessage = ({ data }) => {
      if (typeof data === 'string') return;    // of other plugins or other pages: the server part sends binary
      const m = JSON.parse(new TextDecoder().decode(data));
      if (m.type === 'stpeakBands') {
        bands = m.f;
        bandLevels = bands.map(newLevel);
      } else if (m.type === 'stpeak') {
        dataAt = performance.now();
        const l = m.l - CONFIG.audio.reference, r = m.r - CONFIG.audio.reference;
        highest = [Math.max(highest[0], l), Math.max(highest[1], r)];
        queue.push({ l, r, b: (m.b ?? []).map(db => db - CONFIG.audio.bandReference) });
        if (queue.length > 25) queue.shift();    // never more than half a second behind
      }
    };
    socket.onclose = () => setTimeout(connect, 3000);
  }

  function askAgain() {
    if (!document.hidden && performance.now() - dataAt > ASK_MS) watch();
  }

  let lastFrame = 0;

  function update(ch, db, now, dt, attack = CONFIG.audio.attack) {
    ch.current += (db - ch.current) * (1 - Math.exp(-dt / (db > ch.current ? attack : CONFIG.audio.release)));
    if (db >= ch.peak) { ch.peak = db; ch.since = now; }
    else if (now - ch.since > CONFIG.audio.peakHold) ch.peak = Math.max(ch.current, ch.peak - CONFIG.audio.peakFall * dt / 1000);
  }

  // takes the readings that are due; a growing queue is emptied a little faster
  function advance(time, elapsed) {
    due = Math.max(due, time - Math.max(PERIOD, elapsed));
    let l = SILENT, r = SILENT;                  // a frame can take several readings: none of their peaks is lost
    while (queue.length && due <= time) {
      feed = queue.shift();
      feed.l = l = Math.max(l, feed.l);
      feed.r = r = Math.max(r, feed.r);
      received = time;
      due += queue.length > 12 ? PERIOD * 0.75 : PERIOD;
    }
  }

  function updateMeters(time) {
    const elapsed = time - lastFrame;
    lastFrame = time;
    advance(time, elapsed);
    const dt = Math.min(100, elapsed);
    const live = time - received < 500;    // the bars fall when the audio stops arriving
    update(left, live ? feed.l : SILENT, time, dt, 0);    // peaks are reached at once
    update(right, live ? feed.r : SILENT, time, dt, 0);
    bandLevels.forEach((ch, i) => update(ch, live ? feed.b[i] ?? SILENT : SILENT, time, dt));
    renderMeters();
    if (win) renderWindow();
    requestAnimationFrame(updateMeters);
  }

  // ---- drawing ----
  // follow the element when its size changes
  function fit(c) {
    const { offsetWidth: w, offsetHeight: h } = c;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  }

  function renderMeters() {
    fit(canvas);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    renderChannel(left, 0, canvas.width, CONFIG.barHeight);
    renderChannel(right, CONFIG.barHeight + CONFIG.spacing, canvas.width, CONFIG.barHeight);
  }

  const YELLOW = position(-5), ZERO = position(0), RED = position(1);
  const shownPeak = ch => ch.peak > CONFIG.scale[0][0];

  // rectangular LEDs: green, yellow from -5 dB, red above 0 dB
  const LED = { width: 7, gap: 2, on: ['#19e63c', '#ffd800', '#ff2a1a'], off: ['rgba(25,230,60,.14)', 'rgba(255,216,0,.14)', 'rgba(255,42,26,.16)'] };

  // draw(i) paints LED i of count, counted from the lowest level
  function renderLeds(ctx, ch, count, draw) {
    const level = position(ch.current);
    const peak = shownPeak(ch) ? Math.min(count - 1, Math.floor(position(ch.peak) * count)) : -1;
    for (let i = 0; i < count; i++) {
      const from = i / count, zone = from >= ZERO ? 2 : from >= YELLOW ? 1 : 0;
      ctx.fillStyle = ((i + 0.5) / count <= level || i === peak ? LED.on : LED.off)[zone];
      draw(i);
    }
  }

  function barGradient(ctx, x, y) {              // x and y: [lowest level, highest level]
    const gradient = ctx.createLinearGradient(x[0], y[0], x[1], y[1]);
    gradient.addColorStop(0, CONFIG.colors.low);
    gradient.addColorStop(YELLOW, CONFIG.colors.mid);
    gradient.addColorStop(RED, CONFIG.colors.high);
    return gradient;
  }

  // chosen with the LED / BARS buttons in the window, remembered in this browser if it allows it
  const STYLE_KEY = 'stereoPeakmeterStyle';
  const STYLES = { led: 'LED', bar: 'BARS' };
  let meterStyle = CONFIG.meterStyle;
  try {
    const saved = localStorage.getItem(STYLE_KEY);
    if (Object.hasOwn(STYLES, saved)) meterStyle = saved;
  } catch { /* storage blocked: the default look */ }

  function setStyle(style) {
    meterStyle = style;
    try { localStorage.setItem(STYLE_KEY, style); } catch { /* storage blocked: kept until the page is closed */ }
    showStyle();
  }
  function showStyle() {
    win.buttons.forEach(b => {
      const on = b.dataset.style === meterStyle;
      b.style.background = on ? 'var(--color-4,#5bd3c6)' : 'var(--color-2,#2c5a54)';
      b.style.color = on ? 'var(--color-main,#10191b)' : 'inherit';
    });
  }

  function renderChannel(ch, y, width, height) {
    if (meterStyle === 'led') {
      const count = Math.max(1, Math.floor((width + LED.gap) / (LED.width + LED.gap))), step = (width + LED.gap) / count;
      renderLeds(ctx, ch, count, i => ctx.fillRect(i * step, y, step - LED.gap, height));
      return;
    }
    ctx.fillStyle = barGradient(ctx, [0, width], [0, 0]);
    ctx.fillRect(0, y, position(ch.current) * width, height);
    if (shownPeak(ch)) {
      ctx.fillStyle = textColor;
      ctx.fillRect(Math.min(position(ch.peak) * width, width - 2), y, 2, height);
    }
  }

  // ---- window with vertical L / R and spectrum bars ----
  let win = null;

  function openWindow() {
    if (win) return;
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed; inset:0; z-index:10000; background:rgba(0,0,0,.6); display:flex; align-items:center; justify-content:center;';
    wrap.innerHTML = `<div role="dialog" aria-modal="true" aria-label="${CONFIG.title}" style="width:min(620px,96vw); background:var(--color-1,#1d2a2d); border:1px solid var(--color-3,#37766d); border-radius:14px; padding:12px; box-sizing:border-box;">
      <div style="position:relative; text-align:center; min-height:30px; margin-bottom:8px;">
        <div style="position:absolute; top:0; left:0; display:flex; gap:4px;">
          ${Object.entries(STYLES).map(([style, name]) => `<button type="button" data-style="${style}" style="width:auto; min-width:52px; height:30px; margin:0; padding:0 10px; border:1px solid var(--color-3,#37766d); border-radius:8px; cursor:pointer;">${name}</button>`).join('')}
        </div>
        <span data-title></span>
        <button type="button" data-close aria-label="Close" style="position:absolute; top:0; right:0; width:30px; height:30px; min-width:0; margin:0; padding:0; cursor:pointer;">&#10005;</button></div>
      <canvas style="display:block; width:100%; height:300px;"></canvas>
      <div data-peak title="Click to reset" style="text-align:center; font-size:12px; margin-top:6px; cursor:pointer;"></div></div>`;
    document.body.append(wrap);
    const canvas = wrap.querySelector('canvas');
    win = {
      wrap, canvas, ctx: canvas.getContext('2d'),
      peak: wrap.querySelector('[data-peak]'),
      buttons: [...wrap.querySelectorAll('[data-style]')],
      key: e => { if (e.key === 'Escape') closeWindow(); }
    };
    const resetPeak = () => { highest = [SILENT, SILENT]; };
    resetPeak();
    win.peak.onclick = resetPeak;
    win.buttons.forEach(b => { b.onclick = () => setStyle(b.dataset.style); });
    showStyle();
    // same font and colour as the caption of the panel
    const title = wrap.querySelector('[data-title]'), look = getComputedStyle(caption);
    title.textContent = CONFIG.title;
    for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'color', 'letterSpacing', 'textTransform']) title.style[p] = look[p];
    title.style.lineHeight = '30px';
    wrap.querySelector('[data-close]').onclick = closeWindow;
    wrap.addEventListener('click', e => { if (e.target === wrap) closeWindow(); });
    document.addEventListener('keydown', win.key);
    watch();
  }

  function closeWindow() {
    document.removeEventListener('keydown', win.key);
    win.wrap.remove();
    win = null;
    watch();
  }

  function renderColumn(ctx, ch, x, top, width, height) {
    const bottom = top + height;
    if (meterStyle === 'led') {
      const count = 32, step = height / count;
      renderLeds(ctx, ch, count, i => ctx.fillRect(x, bottom - (i + 1) * step, width, step - 2));
      return;
    }
    const level = position(ch.current) * height;
    ctx.fillStyle = barGradient(ctx, [0, 0], [bottom, top]);
    ctx.fillRect(x, bottom - level, width, level);
    if (shownPeak(ch)) {
      ctx.fillStyle = textColor;
      ctx.fillRect(x, bottom - position(ch.peak) * height, width, 2);
    }
  }

  const hertz = f => f < 1000 ? String(f) : `${f / 1000}k`;

  function renderWindow() {
    const { canvas, ctx } = win;
    const text = `PEAK MAX   L ${highest[0].toFixed(1)}   R ${highest[1].toFixed(1)} dB`;
    if (win.peak.textContent !== text) win.peak.textContent = text;
    fit(canvas);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const columns = [['L', left], ['R', right], ...bands.map((f, i) => [hertz(f), bandLevels[i]])];
    const gap = 3, group = 12, scale = 26, pad = 6;    // room for the numbers, and above the bars for '+3'
    const width = (canvas.width - scale - gap * (columns.length - 1) - group) / columns.length, height = canvas.height - 16 - pad;
    ctx.fillStyle = textColor;
    ctx.font = '10px Arial';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const [db, at] of scaleMarks) ctx.fillText(signed(db), scale - 5, pad + height - Math.max(5, at * height));
    ctx.font = `${width < 20 ? 8 : 10}px Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    columns.forEach(([label, ch], i) => {
      const x = scale + i * (width + gap) + (i >= 2 ? group : 0);
      renderColumn(ctx, ch, x, pad, width, height);
      ctx.fillStyle = textColor;
      ctx.fillText(label, x + width / 2, canvas.height - 4);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    build();
    followTheme();
    connect();
    setInterval(askAgain, ASK_MS);
    document.addEventListener('visibilitychange', watch);
    requestAnimationFrame(updateMeters);
  });
})();
