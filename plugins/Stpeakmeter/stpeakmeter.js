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

    meterStyle: 'led',     // default look, 'led' or 'bar'; visitors switch with a double click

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
  }

  function startRendering() {
    STATE.dom.ctx = STATE.dom.canvas.getContext('2d');
    const box = STATE.dom.container;
    box.style.userSelect = 'none';        // a double click must not select the text
    box.style.cursor = 'pointer';
    box.title = 'Double click to switch between LEDs and bars';
    box.addEventListener('dblclick', toggleStyle);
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

  // a double click on the meter switches between LEDs and solid bars; the choice is remembered in this browser
  let meterStyle = localStorage.getItem('stereoPeakmeterStyle') || CONFIG.meterStyle;
  function toggleStyle() {
    meterStyle = meterStyle === 'led' ? 'bar' : 'led';
    localStorage.setItem('stereoPeakmeterStyle', meterStyle);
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
})();
