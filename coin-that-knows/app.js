/* ============================================================
   The Coin That Knows — app
   Consumes window.READINGS (readings.js). Never duplicates copy.
   The read is procedural: per-field keystroke timing + loaded words.
   ============================================================ */
(function () {
  'use strict';

  var R = window.READINGS;
  if (!R) {
    // Fatal only if readings.js failed to load; keep the page inert but quiet.
    console.error('The Coin That Knows: window.READINGS is missing. Load readings.js before app.js.');
    return;
  }

  /* ---- tuning ---- */
  var EVEN_THRESHOLD = 70;   // ms of average inter-key gap within which we call it a tie
  var FULL_SPINS = 5;        // full rotations in the slow-motion flip
  var DUR = {
    spin: 2800,              // normal slow-motion flip
    edge: 650,               // extra settle for the "torn" edge landing
    egg42: 900,              // pre-wobble spin for the 42 egg
    glitch: 900              // xyzzy glitch length
  };
  var EASE_SPIN = 'cubic-bezier(0.16, 0.6, 0.16, 1)';
  var EASE_EDGE = 'cubic-bezier(0.34, 1.3, 0.4, 1)';

  var reducedMotion = false;
  try {
    reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) { /* ignore */ }
  if (reducedMotion) {
    DUR.spin = 300;
    DUR.edge = 1;
    DUR.egg42 = 1;
    DUR.glitch = 300;
  }

  /* ---- dom ---- */
  var inputA = document.getElementById('inputA');
  var inputB = document.getElementById('inputB');
  var form = document.getElementById('form');
  var flipBtn = document.getElementById('flip');
  var coin = document.getElementById('coin');
  var reveal = document.getElementById('reveal');
  var note = document.getElementById('note');
  var hint = document.getElementById('hint');
  var pop = document.getElementById('pop');
  var popClose = document.getElementById('popClose');
  var flash = document.getElementById('flash');

  /* ---- coin side wall (thickness) ---- */
  (function buildRim() {
    var rim = document.querySelector('.coin__rim');
    if (!rim) return;
    var N = 16;
    var step = 360 / N;
    for (var i = 0; i < N; i++) {
      var s = document.createElement('div');
      s.className = 'coin__slice';
      s.style.transform = 'rotateY(' + (i * step) + 'deg) translateZ(var(--coin-r))';
      rim.appendChild(s);
    }
  })();

  /* ---- state ---- */
  var state = {
    busy: false,
    coinDeg: 0,          // current resting rotateY (deg)
    last: { hA: 0, hB: 0 } // remembered hesitations, reused if the user flips without retyping
  };

  /* ---- keystroke timing capture ---- */

  function makeTracker() {
    return { keyTimes: [], firstEvent: 0, lastEvent: 0 };
  }

  var trackA = makeTracker();
  var trackB = makeTracker();

  function attachTracker(input, tracker) {
    input.addEventListener('keydown', function (e) {
      // Only printable keys count toward inter-key gaps.
      if (e.key && e.key.length === 1) {
        var t = performance.now();
        if (tracker.firstEvent === 0) tracker.firstEvent = t;
        tracker.lastEvent = t;
        tracker.keyTimes.push(t);
      }
    });
    input.addEventListener('input', function () {
      var t = performance.now();
      if (tracker.firstEvent === 0) tracker.firstEvent = t;
      tracker.lastEvent = t;
      updateFlipState();
    });
  }

  attachTracker(inputA, trackA);
  attachTracker(inputB, trackB);

  /* ---- read: timing + loaded words ---- */

  function hesitation(tracker, value) {
    var chars = value.trim().length;
    var k = tracker.keyTimes;
    var gaps = [];
    for (var i = 1; i < k.length; i++) gaps.push(k[i] - k[i - 1]);

    // Prefer the mean inter-key gap when we have enough samples (>= 2 gaps).
    if (gaps.length >= 2) {
      var sum = 0;
      for (var g = 0; g < gaps.length; g++) sum += gaps[g];
      return sum / gaps.length;
    }

    // Fall back to ms-per-character of total typing time.
    var total = Math.max(0, tracker.lastEvent - tracker.firstEvent);
    if (chars > 0 && total > 0) return total / chars;
    return 0;
  }

  function readHesitation(tracker, value, last) {
    // If nothing was typed since the last flip, reuse the remembered read.
    if (tracker.keyTimes.length === 0 && tracker.firstEvent === 0) return last;
    return hesitation(tracker, value);
  }

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function loadedWeight(text) {
    var t = text.toLowerCase();
    var total = 0;
    for (var i = 0; i < R.loadedWords.length; i++) {
      var w = R.loadedWords[i].word.toLowerCase();
      // Word-boundary so "stay" doesn't fire inside "staycation".
      if (new RegExp('\\b' + escapeRe(w) + '\\b').test(t)) {
        total += R.loadedWords[i].weight;
      }
    }
    return total;
  }

  function decide(a, b, hA, hB, loadA, loadB) {
    // Easter eggs first — exact triggers, never during normal "stay / leave" use.
    if (a === '42' || b === '42') return { egg: 'fortyTwo' };
    if (a.toLowerCase() === 'xyzzy' || b.toLowerCase() === 'xyzzy') return { egg: 'xyzzy' };

    // A loaded word on exactly one side is a strong tell.
    if (loadA > 0 && loadB === 0) return { key: 'loadedA', option: a };
    if (loadB > 0 && loadA === 0) return { key: 'loadedB', option: b };

    // Otherwise the typing rhythm decides. Slower = the one they're afraid to name.
    var diff = hB - hA; // positive => second option typed slower
    if (Math.abs(diff) <= EVEN_THRESHOLD) return { key: 'even' };
    if (diff > 0) return { key: 'b', option: b };
    return { key: 'a', option: a };
  }

  /* ---- deterministic line pick (FNV-1a over the two options) ---- */

  function pickIndex(pool, a, b) {
    var s = a + '\u0000' + b;
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h = ((h ^ s.charCodeAt(i)) * 16777619) >>> 0;
    }
    return h % pool.length;
  }

  function renderVerdict(v) {
    var pool = R.verdicts[v.key];
    var line = pool[pickIndex(pool, inputA.value, inputB.value)];
    if (v.key !== 'even') line = line.replace(/\{option\}/g, v.option);
    return line;
  }

  /* ---- audio: one optional soft ping on landing ---- */

  var audioCtx = null;
  function ping() {
    if (reducedMotion) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      var now = audioCtx.currentTime;
      var osc = audioCtx.createOscillator();
      var gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.2);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.14, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.42);
    } catch (e) { /* silent */ }
  }

  /* ---- ui helpers ---- */

  var spinTimer = null;

  function updateFlipState() {
    flipBtn.disabled = state.busy || !inputA.value.trim() || !inputB.value.trim();
  }

  function setBusy(b) {
    state.busy = b;
    updateFlipState();
  }

  function clearEggState() {
    document.body.classList.remove('is-glitching');
    coin.classList.remove('is-stuck');
    flash.classList.remove('is-on');
  }

  function stopSpinLines() {
    if (spinTimer) { clearInterval(spinTimer); spinTimer = null; }
  }

  function showSpinLines() {
    stopSpinLines();
    var start = pickIndex(R.spins, inputA.value, inputB.value + '|spin');
    var i = 0;
    reveal.classList.remove('is-shown');
    reveal.classList.add('is-spin');
    reveal.textContent = R.spins[(start + i) % R.spins.length];
    var step = Math.max(1, Math.floor(DUR.spin / Math.max(1, R.spins.length)));
    spinTimer = setInterval(function () {
      i++;
      if (i >= R.spins.length) { stopSpinLines(); return; }
      reveal.textContent = R.spins[(start + i) % R.spins.length];
    }, step);
  }

  function showVerdict(verdict) {
    stopSpinLines();
    reveal.classList.remove('is-spin', 'is-shown');
    void reveal.offsetWidth; // restart the entrance animation
    reveal.textContent = renderVerdict(verdict);
    reveal.classList.add('is-shown');
    note.hidden = false;
    note.classList.add('is-shown');
  }

  function showEggLine(text) {
    stopSpinLines();
    reveal.classList.remove('is-spin', 'is-shown');
    void reveal.offsetWidth;
    reveal.textContent = text;
    reveal.classList.add('is-shown');
    note.hidden = true;
    note.classList.remove('is-shown');
  }

  /* ---- coin transforms ---- */

  function spinCoin(faceOffset) {
    coin.classList.remove('is-stuck');
    var next = Math.ceil((state.coinDeg + 1) / 360) * 360;
    var target = next + FULL_SPINS * 360 + faceOffset;
    state.coinDeg = target;
    coin.style.transition = 'transform ' + DUR.spin + 'ms ' + EASE_SPIN;
    coin.style.transform = 'rotateY(' + target + 'deg)';
  }

  function resetTrackers() {
    trackA.keyTimes.length = 0;
    trackA.firstEvent = 0;
    trackA.lastEvent = 0;
    trackB.keyTimes.length = 0;
    trackB.firstEvent = 0;
    trackB.lastEvent = 0;
  }

  /* ---- flip ---- */

  function flip() {
    if (state.busy) return;
    var a = inputA.value.trim();
    var b = inputB.value.trim();
    if (!a || !b) return;

    setBusy(true);
    clearEggState();
    stopSpinLines();
    note.classList.remove('is-shown');

    var hA = readHesitation(trackA, a, state.last.hA);
    var hB = readHesitation(trackB, b, state.last.hB);
    var loadA = loadedWeight(a);
    var loadB = loadedWeight(b);
    var verdict = decide(a, b, hA, hB, loadA, loadB);

    // Remember this read for a flip without new typing.
    state.last.hA = hA;
    state.last.hB = hB;
    resetTrackers();

    if (verdict.egg === 'fortyTwo') return flipFortyTwo();
    if (verdict.egg === 'xyzzy') return flipXyzzy();

    showSpinLines();

    var face = (verdict.key === 'a' || verdict.key === 'loadedA') ? 0 : 180;
    spinCoin(face);

    setTimeout(function () { land(verdict); }, DUR.spin);
  }

  function land(verdict) {
    ping();
    if (verdict.key === 'even') {
      // Tip onto its edge: no side up.
      coin.style.transition = 'transform ' + DUR.edge + 'ms ' + EASE_EDGE;
      coin.style.transform = 'rotateX(83deg) rotateY(' + state.coinDeg + 'deg)';
      setTimeout(function () {
        showVerdict(verdict);
        setBusy(false);
      }, DUR.edge);
    } else {
      showVerdict(verdict);
      setBusy(false);
    }
  }

  function flipFortyTwo() {
    // The coin spins once, then refuses to settle.
    reveal.classList.remove('is-shown');
    reveal.classList.add('is-spin');
    reveal.textContent = R.spins[pickIndex(R.spins, inputA.value, inputB.value + '|42') % R.spins.length];

    var next = Math.ceil((state.coinDeg + 1) / 360) * 360;
    var target = next + 3 * 360;
    state.coinDeg = target;
    coin.style.transition = 'transform ' + DUR.egg42 + 'ms ' + EASE_SPIN;
    coin.style.transform = 'rotateY(' + target + 'deg)';

    setTimeout(function () {
      coin.classList.add('is-stuck');
      showEggLine(R.eggs.fortyTwo);
      setBusy(false);
    }, DUR.egg42);
  }

  function flipXyzzy() {
    stopSpinLines();
    reveal.classList.remove('is-spin', 'is-shown');
    reveal.textContent = '';
    note.classList.remove('is-shown');

    document.body.classList.add('is-glitching');
    flash.classList.add('is-on');

    setTimeout(function () {
      document.body.classList.remove('is-glitching');
      flash.classList.remove('is-on');
      coin.classList.remove('is-stuck');
      coin.style.transition = 'none';
      coin.style.transform = 'rotateY(' + state.coinDeg + 'deg)';
      showEggLine(R.eggs.xyzzy);
      setBusy(false);
    }, DUR.glitch);
  }

  /* ---- popover ---- */

  function openPop() {
    pop.hidden = false;
    hint.setAttribute('aria-expanded', 'true');
  }
  function closePop() {
    pop.hidden = true;
    hint.setAttribute('aria-expanded', 'false');
  }

  hint.addEventListener('click', openPop);
  note.addEventListener('click', openPop);
  popClose.addEventListener('click', closePop);
  pop.addEventListener('click', function (e) { if (e.target === pop) closePop(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closePop();
  });

  /* ---- wire up ---- */

  flipBtn.addEventListener('click', flip);
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    flip();
  });

  updateFlipState();
})();
