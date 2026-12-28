// This is a modified version of the stereo peak meter script

// with improved handling when audio restarts or becomes inactive.

// Reinitializes only when needed, without force-disconnecting shared nodes.
// Level: RMS of the waveform on a dB scale, so narrow audio (AM, telephone) moves the bars too.



(() => {

  const CONFIG = {

    audio: {
      reference: -13,      // dBFS (RMS) shown as 0 dB; lower value = longer bars
      highPassCutoff: 40,  // Hz, only removes rumble
      attack: 15,          // ms, rise
      release: 120,        // ms, fall
      peakHold: 1500,      // ms
      peakFall: 20         // dB per second after the hold
    },

    meterStyle: 'led',     // default look, 'led' or 'bar'; visitors switch with the buttons in the window

    // spectrum window: band centres in Hz (FM audio ends at 15 kHz) and extra gain so single bands are visible
    bands: [31, 44, 63, 88, 125, 175, 250, 350, 500, 700, 1000, 1400, 2000, 2800, 4000, 5600, 8000, 10000, 12500, 15000],
    bandGain: 6,           // dB

    // dB -> position on the bar; more room between -10 and +3
    scale: [[-40, 0], [-30, 0.10], [-20, 0.23], [-10, 0.41], [-5, 0.56], [-3, 0.66], [-1, 0.77], [0, 0.84], [1, 0.90], [3, 0.98], [4, 1]],

    display: {

      colors: {

        low: 'hsl(120, 100%, 50%)',

        mid: 'hsl(60, 100%, 50%)',

        high: 'hsl(0, 100%, 50%)',

        peak: '#ffffff',

        text: 'inherit',

        bg: 'inherit',

        title: 'inherit',

        scale: 'rgba(255,255,255,0.6)'

      },

      dimensions: {

        containerWidth: '50%',

        containerHeight: 123,

        barHeight: 15,

        spacing: 10,

        headerHeight: 0,

        contentTop: 60,

        labelLeft: 5,

        canvasLeft: 25,

        borderRadius: '18px',

        scaleFontSize: '12px'

      },

      defaultTitle: 'AUDIO LEVELS'

    }

  };



  const currentUrl = window.location.href;

  const EnableSpectrumOnLoad = true;

  const path = new URL(currentUrl).pathname;


// Check if the path ends with "setup" or "wizard" and return if true
if (path.endsWith('setup') || path.endsWith('wizard')) {
    return;  // or any other logic you want to execute
}


  // FIXED: Correct function structure + placed inside IIFE + no logging

  function autoEnableSpectrumWhenReady() {

    if (!EnableSpectrumOnLoad) return;


    let attempts = 0;

    const MAX_ATTEMPTS = 60;



    const interval = setInterval(() => {

      attempts++;

      const btn = document.getElementById("spectrum-graph-button");



      if (btn) {

        const isActive =

          btn.classList.contains("active") ||

          btn.classList.contains("bg-color-4");



        if (isActive) {

          clearInterval(interval);

          return;

        } else {

          btn.click();

        }

      }



      if (attempts >= MAX_ATTEMPTS) {

        clearInterval(interval);

      }

    }, 500);

  }



  // FIXED: Function is now actually called

  autoEnableSpectrumWhenReady();



  function getStoredColor() {

    return localStorage.getItem('stereoPeakmeterColor') || CONFIG.display.colors.title;

  }

  function storeColor(color) {

    localStorage.setItem('stereoPeakmeterColor', color);

  }

  function getStoredBgColor() {

    return localStorage.getItem('stereoPeakmeterBgColor') || CONFIG.display.colors.bg;

  }

  function storeBgColor(color) {

    localStorage.setItem('stereoPeakmeterBgColor', color);

  }



  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

  if (isMobile) return;



  const STATE = {

    audio: {

      context: null,

      splitter: null,

      analyserLeft: null,

      analyserRight: null,

      bassFilter: null,

      highPassFilter: null,

      source: null

    },

    levels: {

      left: { current: -100, peak: -100 },

      right: { current: -100, peak: -100 }

    },

    lastPeakUpdate: {

      left: Date.now(),

      right: Date.now()

    },

    dom: {

      container: null,

      canvas: null,

      ctx: null,

      labels: { left: null, right: null },

      scales: { left: null, right: null }

    }

  };



  document.addEventListener("DOMContentLoaded", function () {

    CONFIG.display.colors.bg = getStoredBgColor();

    CONFIG.display.colors.title = getStoredColor();



    STATE.dom.container = document.createElement('div');

    STATE.dom.container.className = 'panel-33';

    STATE.dom.container.id = 'stereo-peakmeter-container';

    STATE.dom.container.style.cssText = `

      width: ${CONFIG.display.dimensions.containerWidth};

      height: ${CONFIG.display.dimensions.containerHeight}px;

      position: relative;

      border-radius: ${CONFIG.display.dimensions.borderRadius};

      margin-top: 19px;

      overflow: hidden;

    `;



    STATE.dom.canvas = document.createElement('canvas');

    STATE.dom.canvas.id = 'stereo-audiometer-canvas';

    STATE.dom.canvas.style.background = 'transparent';

    STATE.dom.container.id = 'stereo-container';

    STATE.dom.canvas.style.cssText = `

      position: absolute;

      width: calc(100% - ${CONFIG.display.dimensions.canvasLeft + 5}px);

      height: ${CONFIG.display.dimensions.barHeight * 2 + CONFIG.display.dimensions.spacing}px;

      top: ${CONFIG.display.dimensions.contentTop}px;

      left: ${CONFIG.display.dimensions.canvasLeft}px;

    `;



    STATE.dom.title = document.createElement("h2");

    STATE.dom.title.textContent = CONFIG.display.defaultTitle;

    STATE.dom.title.style.userSelect = "none";

    STATE.dom.container.appendChild(STATE.dom.title);



    const ph = document.createElement("div");

    ph.className = "text-small text-gray hide-phone";

    STATE.dom.container.appendChild(ph);



    STATE.dom.container.appendChild(STATE.dom.canvas);



    STATE.dom.labels.left = createLabel('L', CONFIG.display.dimensions.contentTop);

    STATE.dom.labels.right = createLabel(

      'R',

      CONFIG.display.dimensions.contentTop +

      CONFIG.display.dimensions.barHeight +

      CONFIG.display.dimensions.spacing

    );



    const scaleValues = "-40 -30 -20 -10 -5 -3 -1 0 +1 +3";

    STATE.dom.scales.left = createScale(scaleValues, CONFIG.display.dimensions.contentTop - 15);

    STATE.dom.scales.right = createScale(

      scaleValues,

      CONFIG.display.dimensions.contentTop +

      CONFIG.display.dimensions.barHeight * 2 +

      CONFIG.display.dimensions.spacing +

      3

    );



    const targetDiv = document.getElementById('freq-container')?.nextElementSibling;

    if (targetDiv) {

      targetDiv.parentNode.insertBefore(STATE.dom.container, targetDiv.nextSibling);

    } else {

      document.body.appendChild(STATE.dom.container);

    }



    new MutationObserver(() => applySkinColors()).observe(document.body, {

      attributes: true,

      attributeFilter: ['class', 'style'],

      subtree: true

    });



    applySkinColors();

    initAudioSystem();

  });



  function createLabel(text, top) {

    const label = document.createElement('div');

    label.textContent = text;

    label.style.cssText = `

      position: absolute;

      left: ${CONFIG.display.dimensions.labelLeft}px;

      top: ${top + (CONFIG.display.dimensions.barHeight / 2) - 6}px;

      color: ${CONFIG.display.colors.text};

      font: bold 9px Arial;

      z-index: 2;

      text-shadow: 1px 1px 2px black;

    `;

    STATE.dom.container.appendChild(label);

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

  // the numbers stand exactly where the bar reaches that level
  function createScale(text, top) {
    const scale = document.createElement('div');
    scale.style.cssText = `position:absolute; left:${CONFIG.display.dimensions.canvasLeft}px; top:${top}px;
      width:calc(100% - ${CONFIG.display.dimensions.canvasLeft + 5}px); height:14px;
      color:#fff; font:10px Arial, sans-serif; user-select:none;`;
    for (const label of text.split(' ')) {
      const n = document.createElement('span');
      n.textContent = label;
      n.style.cssText = `position:absolute; left:${position(Number(label)) * 100}%; transform:translateX(${label === '-40' ? '0' : '-50%'});`;
      scale.appendChild(n);
    }
    STATE.dom.container.appendChild(scale);
    return scale;
  }

  function applySkinColors() {

    const root = document.querySelector('#main-container') || document.body;

    const styles = getComputedStyle(root);

    CONFIG.display.colors.bg = styles.backgroundColor || getStoredBgColor();

    CONFIG.display.colors.text = styles.color || CONFIG.display.colors.text;

    CONFIG.display.colors.title =

      styles.getPropertyValue('--accent-color')?.trim() || getStoredColor();

    CONFIG.display.colors.scale = `${CONFIG.display.colors.text}80`;

    CONFIG.display.colors.peak = CONFIG.display.colors.text;



    if (STATE.dom.container) {

      STATE.dom.container.style.removeProperty('background');

    }



    if (STATE.dom.canvas) {

      STATE.dom.canvas.style.setProperty('background', 'transparent', 'important');

    }

  }



  function initAudioSystem() {
    connectSource();
    setInterval(connectSource, 1000);   // the player is created again when audio restarts
    startRendering();
  }

  function connectSource() {
    if (typeof Stream === 'undefined' || !Stream?.Fallback?.Player || !Stream?.Fallback?.Audio) return;
    const a = STATE.audio, source = Stream.Fallback.Player.Amplification;
    if (!source || a.source === source) return;

    // remove only our own connection, never the player's
    if (a.source && a.input) { try { a.source.disconnect(a.input); } catch (e) {} }

    const ctx = Stream.Fallback.Audio;
    a.context = ctx;
    a.source = source;
    a.input = ctx.createBiquadFilter();
    a.input.type = 'highpass';
    a.input.frequency.value = CONFIG.audio.highPassCutoff;
    a.input.channelCount = 2;              // mono reaches both bars
    a.input.channelCountMode = 'explicit';
    a.splitter = ctx.createChannelSplitter(2);
    a.analyserLeft = ctx.createAnalyser();
    a.analyserRight = ctx.createAnalyser();
    a.analyserLeft.fftSize = a.analyserRight.fftSize = 1024;

    source.connect(a.input).connect(a.splitter);
    a.splitter.connect(a.analyserLeft, 0);
    a.splitter.connect(a.analyserRight, 1);
    a.spectrum = ctx.createAnalyser();
    a.spectrum.fftSize = 8192;
    a.spectrum.smoothingTimeConstant = 0;
    a.input.connect(a.spectrum);
  }

  function startRendering() {
    STATE.dom.ctx = STATE.dom.canvas.getContext('2d');
    const box = STATE.dom.container;
    box.style.userSelect = 'none';        // a double click must not select the text
    box.style.cursor = 'pointer';
    box.title = 'Click to open the audio levels window';
    box.addEventListener('click', openWindow);
    requestAnimationFrame(updateMeters);
  }

  let samples = new Float32Array(1024), lastFrame = 0;

  // RMS level in dB relative to the reference
  function measure(analyser) {
    if (!analyser) return -100;
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    return 10 * Math.log10(sum / samples.length + 1e-10) - CONFIG.audio.reference;
  }

  function updateChannel(name, db, now, dt) {
    const ch = STATE.levels[name];
    const time = db > ch.current ? CONFIG.audio.attack : CONFIG.audio.release;
    ch.current += (db - ch.current) * (1 - Math.exp(-dt / time));
    if (db >= ch.peak) { ch.peak = db; STATE.lastPeakUpdate[name] = now; }
    else if (now - STATE.lastPeakUpdate[name] > CONFIG.audio.peakHold) {
      ch.peak = Math.max(ch.current, ch.peak - CONFIG.audio.peakFall * dt / 1000);
    }
  }

  function updateMeters(time) {
    const dt = Math.min(100, time - lastFrame || 16);
    lastFrame = time;
    const now = Date.now();
    updateChannel('left', measure(STATE.audio.analyserLeft), now, dt);
    updateChannel('right', measure(STATE.audio.analyserRight), now, dt);
    renderMeters();
    if (win) renderWindow(now, dt);
    requestAnimationFrame(updateMeters);
  }

  function renderMeters() {
    const canvas = STATE.dom.canvas;
    // follow the panel when its size changes
    if (canvas.width !== canvas.offsetWidth || canvas.height !== canvas.offsetHeight) {
      canvas.width = canvas.offsetWidth;
      canvas.height = canvas.offsetHeight;
    }
    const ctx = STATE.dom.ctx, height = CONFIG.display.dimensions.barHeight;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    renderChannel(STATE.levels.left, 0, canvas.width, height);
    renderChannel(STATE.levels.right, height + CONFIG.display.dimensions.spacing, canvas.width, height);
  }

  // rectangular LEDs: green, yellow from -5 dB, red above 0 dB
  const LED = { width: 7, gap: 2, on: ['#19e63c', '#ffd800', '#ff2a1a'], off: ['rgba(25,230,60,.14)', 'rgba(255,216,0,.14)', 'rgba(255,42,26,.16)'] };

  // chosen with the LED / BARS buttons in the window, remembered in this browser
  let meterStyle = localStorage.getItem('stereoPeakmeterStyle') || CONFIG.meterStyle;
  function setStyle(style) {
    meterStyle = style;
    localStorage.setItem('stereoPeakmeterStyle', style);
    win?.buttons.forEach(b => {
      const on = b.dataset.style === style;
      b.style.background = on ? 'var(--color-4,#5bd3c6)' : 'var(--color-2,#2c5a54)';
      b.style.color = on ? 'var(--color-main,#10191b)' : 'inherit';
    });
  }

  function renderBar(ch, y, width, height) {
    const ctx = STATE.dom.ctx;
    const gradient = ctx.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, CONFIG.display.colors.low);
    gradient.addColorStop(position(-5), CONFIG.display.colors.mid);
    gradient.addColorStop(position(1), CONFIG.display.colors.high);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, y, position(ch.current) * width, height);
    if (ch.peak > CONFIG.scale[0][0]) {
      ctx.fillStyle = CONFIG.display.colors.peak;
      ctx.fillRect(Math.min(position(ch.peak) * width, width - 2), y, 2, height);
    }
  }

  function renderChannel(ch, y, width, height) {
    if (meterStyle === 'bar') return renderBar(ch, y, width, height);
    const ctx = STATE.dom.ctx;
    const count = Math.max(1, Math.floor((width + LED.gap) / (LED.width + LED.gap)));
    const step = (width + LED.gap) / count, zero = position(0), yellow = position(-5);
    const level = position(ch.current);
    const peak = ch.peak > CONFIG.scale[0][0] ? Math.min(count - 1, Math.floor(position(ch.peak) * count)) : -1;
    for (let i = 0; i < count; i++) {
      const from = i / count, zone = from >= zero ? 2 : from >= yellow ? 1 : 0;
      const lit = (i + 0.5) / count <= level || i === peak;
      ctx.fillStyle = (lit ? LED.on : LED.off)[zone];
      ctx.fillRect(i * step, y, step - LED.gap, height);
    }
  }

  // ---- window with vertical L / R and spectrum bars ----
  let win = null, bins = null;
  const bandLevels = CONFIG.bands.map(() => ({ current: -100, peak: -100, since: 0 }));

  function openWindow() {
    if (win) return;
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed; inset:0; z-index:10000; background:rgba(0,0,0,.6); display:flex; align-items:center; justify-content:center;';
    wrap.innerHTML = `<div style="width:min(620px,96vw); background:var(--color-1,#1d2a2d); border:1px solid var(--color-3,#37766d); border-radius:14px; padding:12px; box-sizing:border-box;">
      <div style="position:relative; text-align:center; min-height:30px; margin-bottom:8px;">
        <div style="position:absolute; top:0; left:0; display:flex; gap:4px;">
          ${['led', 'bar'].map(v => `<button type="button" data-style="${v}" style="width:auto; min-width:52px; height:30px; margin:0; padding:0 10px; border:1px solid var(--color-3,#37766d); border-radius:8px; cursor:pointer;">${v === 'led' ? 'LED' : 'BARS'}</button>`).join('')}
        </div>
        <span data-title></span>
        <button type="button" data-close style="position:absolute; top:0; right:0; width:30px; height:30px; min-width:0; margin:0; padding:0; cursor:pointer;">&#10005;</button></div>
      <canvas style="display:block; width:100%; height:300px;"></canvas></div>`;
    document.body.appendChild(wrap);
    win = { wrap, canvas: wrap.querySelector('canvas'), key: e => { if (e.key === 'Escape') closeWindow(); } };
    wrap.querySelector('[data-close]').onclick = closeWindow;
    win.buttons = [...wrap.querySelectorAll('[data-style]')];
    win.buttons.forEach(b => { b.onclick = () => setStyle(b.dataset.style); });
    setStyle(meterStyle);
    // same font and colour as the caption of the small plugin
    const title = wrap.querySelector('[data-title]'), caption = getComputedStyle(STATE.dom.title);
    title.textContent = STATE.dom.title.textContent;
    for (const p of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'color', 'letterSpacing', 'textTransform']) title.style[p] = caption[p];
    title.style.lineHeight = '30px';
    wrap.addEventListener('click', e => { if (e.target === wrap) closeWindow(); });
    document.addEventListener('keydown', win.key);
  }

  function closeWindow() {
    if (!win) return;
    document.removeEventListener('keydown', win.key);
    win.wrap.remove();
    win = null;
  }

  function measureBands(now, dt) {
    const an = STATE.audio.spectrum;
    if (an) {
      if (!bins) bins = new Float32Array(an.frequencyBinCount);
      an.getFloatFrequencyData(bins);
    }
    const f = CONFIG.bands, hz = an ? STATE.audio.context.sampleRate / an.fftSize : 1;
    f.forEach((centre, b) => {
      let db = -100;
      if (an) {
        // edges half way (geometrically) to the neighbouring bands
        const lo = b ? Math.sqrt(f[b - 1] * centre) : centre / 1.2;
        const hi = b < f.length - 1 ? Math.sqrt(centre * f[b + 1]) : centre * 1.05;
        const first = Math.max(1, Math.round(lo / hz)), end = Math.max(first + 1, Math.round(hi / hz));
        let power = 0;
        for (let i = first; i < end && i < bins.length; i++) power += Math.pow(10, bins[i] / 10);
        // 8.2 dB makes up for the analyser's window, so the sum is an RMS level like L and R
        db = 10 * Math.log10(power + 1e-12) + 8.2 + CONFIG.bandGain - CONFIG.audio.reference;
      }
      const ch = bandLevels[b];
      ch.current += (db - ch.current) * (1 - Math.exp(-dt / (db > ch.current ? CONFIG.audio.attack : CONFIG.audio.release)));
      if (db >= ch.peak) { ch.peak = db; ch.since = now; }
      else if (now - ch.since > CONFIG.audio.peakHold) ch.peak = Math.max(ch.current, ch.peak - CONFIG.audio.peakFall * dt / 1000);
    });
  }

  function renderColumn(ctx, ch, x, width, height) {
    const level = position(ch.current), peak = position(ch.peak);
    if (meterStyle === 'led') {
      const count = 32, step = height / count, zero = position(0), yellow = position(-5);
      const top = ch.peak > CONFIG.scale[0][0] ? Math.min(count - 1, Math.floor(peak * count)) : -1;
      for (let i = 0; i < count; i++) {
        const from = i / count, zone = from >= zero ? 2 : from >= yellow ? 1 : 0;
        ctx.fillStyle = ((i + 0.5) / count <= level || i === top ? LED.on : LED.off)[zone];
        ctx.fillRect(x, height - (i + 1) * step, width, step - 2);
      }
    } else {
      const gradient = ctx.createLinearGradient(0, height, 0, 0);
      gradient.addColorStop(0, CONFIG.display.colors.low);
      gradient.addColorStop(position(-5), CONFIG.display.colors.mid);
      gradient.addColorStop(position(1), CONFIG.display.colors.high);
      ctx.fillStyle = gradient;
      ctx.fillRect(x, height - level * height, width, level * height);
      if (ch.peak > CONFIG.scale[0][0]) {
        ctx.fillStyle = CONFIG.display.colors.peak;
        ctx.fillRect(x, Math.max(0, height - peak * height), width, 2);
      }
    }
  }

  function renderWindow(now, dt) {
    measureBands(now, dt);
    const canvas = win.canvas;
    if (canvas.width !== canvas.offsetWidth || canvas.height !== canvas.offsetHeight) {
      canvas.width = canvas.offsetWidth;
      canvas.height = canvas.offsetHeight;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const gap = 3, group = 12, n = CONFIG.bands.length + 2;
    const scale = 26, pad = 6;    // room for the numbers, and above the bars for '+3'
    const width = (canvas.width - scale - gap * (n - 1) - group) / n, height = canvas.height - 16 - pad;
    ctx.font = '10px Arial';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = CONFIG.display.colors.text;
    for (const [db, p] of CONFIG.scale.slice(0, -1)) ctx.fillText((db > 0 ? '+' : '') + db, scale - 5, pad + height - Math.max(5, p * height));
    ctx.textBaseline = 'alphabetic';
    const columns = [['L', STATE.levels.left], ['R', STATE.levels.right],
      ...CONFIG.bands.map((f, i) => [f < 1000 ? String(f) : (f / 1000 | 0) + (f % 1000 >= 100 ? '.' + (f % 1000 / 100 | 0) : '') + 'k', bandLevels[i]])];
    ctx.font = `${width < 20 ? 8 : 10}px Arial`;
    ctx.textAlign = 'center';
    columns.forEach(([label, ch], i) => {
      const x = scale + i * (width + gap) + (i >= 2 ? group : 0);
      ctx.save();
      ctx.translate(0, pad);
      renderColumn(ctx, ch, x, width, height);
      ctx.restore();
      ctx.fillStyle = CONFIG.display.colors.text;
      ctx.fillText(label, x + width / 2, canvas.height - 4);
    });
  }
})();
