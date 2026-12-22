/*
 * The Graveyard of Your Tabs — lead-builder logic
 * ------------------------------------------------
 * Owns: the confession input, the generative graveyard, click-to-expand
 * obituaries, and the three easter-egg triggers. Consumes window.OBITUARIES
 * (obituaries.js) blind — it writes no obituary copy itself. The visual
 * language is the feel-designer's (style.css); this file only generates DOM
 * with the pinned class contract and toggles the pinned state classes.
 */
(function () {
  'use strict';

  var OB = window.OBITUARIES;
  if (!OB) {
    console.error('[graveyard-of-tabs] window.OBITUARIES is missing — obituaries.js must load before app.js.');
    return;
  }

  var MAX_TABS = 2000;

  /* Structural (non-obituary) chrome copy — owned by the lead-builder. */
  var REFUSALS = {
    empty: 'confess a number first.',
    invalid: 'whole tabs only — a tab is open or it isn\u2019t.',
    negative: 'tabs are never a negative number. that\u2019s just denial.',
    cap: 'two thousand tabs isn\u2019t a habit, it\u2019s a monument. keep it under 2,000.'
  };

  /* ---- DOM refs ---- */
  var confessEl = document.querySelector('.confess');
  var graveyardEl = document.querySelector('.graveyard');
  var fieldEl = document.querySelector('.field');
  var formEl = document.getElementById('confess-form');
  var refusalEl = document.getElementById('refusal');
  var restLineEl = document.getElementById('rest-line');

  /* ---- deterministic PRNG (mulberry32 + FNV-1a seed) ---- */
  function mulberry32(seed) {
    return function () {
      seed |= 0;
      seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashSeed(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  /* A per-visitor salt in localStorage, so a given count is stable for the
     same person (their graveyard) while differing across people. Falls back
     to a fixed salt if storage is unavailable. */
  function getSalt() {
    try {
      var s = localStorage.getItem('got:tab-salt');
      if (!s) {
        s = String(Math.floor(Math.random() * 0x7fffffff));
        localStorage.setItem('got:tab-salt', s);
      }
      return s;
    } catch (err) {
      return '0';
    }
  }

  function seededShuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  /* A never-empty deck: draws from a shuffled copy, reshuffling (without an
     immediate repeat at the seam) once exhausted. Keeps 200-tab fields from
     clumping the same subject/template next to itself. */
  function deckOf(items, rng) {
    var pile = [];
    var idx = 0;
    var prev = null;
    function reshuffle() {
      pile = seededShuffle(items, rng);
      if (prev !== null && pile.length > 1 && pile[0] === prev) {
        var j = 1 + Math.floor(rng() * (pile.length - 1));
        var t = pile[0];
        pile[0] = pile[j];
        pile[j] = t;
      }
      idx = 0;
    }
    reshuffle();
    return function draw() {
      if (idx >= pile.length) reshuffle();
      var item = pile[idx++];
      prev = item;
      return item;
    };
  }

  /* ---- copy helpers ---- */
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* `.eulogy` preview = first sentence (or a clipped word-boundary slice). */
  function previewOf(text) {
    var m = text.match(/(.+?[.!?])(\s|$)/);
    var p = m ? m[1] : text;
    if (p.length > 140) {
      p = p.slice(0, 140);
      var sp = p.lastIndexOf(' ');
      if (sp > 50) p = p.slice(0, sp);
      p = p.replace(/[\s.,;:!?\u2014\u2013-]+$/, '') + '\u2026';
    }
    return p;
  }

  function datesOf(grave) {
    return 'opened ' + grave.opened + ' \u00b7 ' + grave.died;
  }

  /* ---- generation ---- */
  function recombine(count, rng) {
    var p = OB.parts;
    var drawSubject = deckOf(p.subjects, rng);
    var drawYear = deckOf(p.years, rng);
    var drawDeath = deckOf(p.deaths, rng);
    var drawTemplate = deckOf(p.templates, rng);
    var graves = [];
    for (var i = 0; i < count; i++) {
      var subject = drawSubject();
      var year = drawYear();
      var death = drawDeath();
      var eulogy = drawTemplate()
        .split('{subject}').join(subject)
        .split('{year}').join(year)
        .split('{death}').join(death);
      graves.push({ name: subject, opened: year, died: death, eulogy: eulogy });
    }
    return graves;
  }

  function buildGraves(n, rng) {
    var fixed = seededShuffle(OB.fixed, rng);
    var graves = fixed.slice(0, Math.min(n, OB.fixed.length));
    if (n > OB.fixed.length) {
      graves = graves.concat(recombine(n - OB.fixed.length, rng));
    }
    return graves;
  }

  /* ---- DOM building ---- */
  function setVisible(el, visible) {
    if (!el) return;
    el.hidden = !visible;
  }

  function tombstoneHtml(grave, extraClass) {
    var cls = 'tombstone' + (extraClass ? ' ' + extraClass : '');
    return (
      '<article class="' + cls + '" role="button" tabindex="0" aria-expanded="false">' +
        '<h2 class="name">' + escapeHtml(grave.name) + '</h2>' +
        '<p class="dates">' + escapeHtml(datesOf(grave)) + '</p>' +
        '<p class="eulogy">' + escapeHtml(previewOf(grave.eulogy)) + '</p>' +
        '<p class="epitaph">' + escapeHtml(grave.eulogy) + '</p>' +
      '</article>'
    );
  }

  var reservedEl = null;
  var freshEl = null;
  var restTimer = null;

  /* Egg state is in-memory (and in the DOM we rebuild next render), so a
     normal re-confess fully resets it. */
  function resetEggs() {
    reservedEl = null;
    if (freshEl && freshEl.parentNode) freshEl.parentNode.removeChild(freshEl);
    freshEl = null;
    if (restTimer) clearTimeout(restTimer);
    restTimer = null;
    if (restLineEl) restLineEl.style.opacity = '0';
  }

  function render(n) {
    resetEggs();
    clearBuffer();

    var rng = mulberry32(hashSeed(String(n) + ':' + getSalt()));
    var graves = buildGraves(n, rng);

    var html = '';
    for (var i = 0; i < graves.length; i++) {
      html += tombstoneHtml(graves[i]);
    }
    html += tombstoneHtml(OB.reserved, 'half-sunk');

    graveyardEl.innerHTML = html;
    reservedEl = graveyardEl.querySelector('.tombstone.half-sunk');

    setVisible(confessEl, false);
    setVisible(graveyardEl, true);
    window.scrollTo(0, 0);
  }

  /* ---- expand / collapse ---- */
  function openTombstone(el) {
    el.classList.add('expanded');
    el.setAttribute('aria-expanded', 'true');
  }

  function closeTombstone(el) {
    el.classList.remove('expanded');
    el.setAttribute('aria-expanded', 'false');
  }

  function closeAll() {
    var open = graveyardEl.querySelectorAll('.tombstone.expanded');
    for (var i = 0; i < open.length; i++) closeTombstone(open[i]);
  }

  function toggleTombstone(el) {
    if (el.classList.contains('expanded')) {
      closeTombstone(el);
    } else {
      closeAll();
      openTombstone(el);
    }
  }

  /* ---- easter eggs ---- */
  var KEY_BUF = [];

  function clearBuffer() {
    KEY_BUF.length = 0;
  }

  function fireXyzzy() {
    if (!reservedEl) reservedEl = graveyardEl.querySelector('.tombstone.half-sunk');
    if (!reservedEl) return;
    reservedEl.classList.add('raised', 'expanded');
    reservedEl.setAttribute('aria-expanded', 'true');
    var ep = reservedEl.querySelector('.epitaph');
    if (ep) ep.textContent = OB.eggs.xyzzy;
    reservedEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function fire42() {
    if (freshEl && freshEl.parentNode) return;
    var tmp = document.createElement('div');
    tmp.innerHTML = tombstoneHtml(OB.eggs.fortyTwo, 'fresh');
    freshEl = tmp.firstElementChild;
    graveyardEl.insertBefore(freshEl, graveyardEl.firstChild);
    freshEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function fireRest() {
    var stones = graveyardEl.querySelectorAll('.tombstone');
    for (var i = 0; i < stones.length; i++) stones[i].classList.add('settled');
    if (restLineEl) {
      restLineEl.textContent = OB.eggs.rest;
      restLineEl.style.opacity = '1';
      if (restTimer) clearTimeout(restTimer);
      restTimer = setTimeout(function () {
        restLineEl.style.opacity = '0';
      }, 3200);
    }
  }

  /* Global key buffer — detects the literal sequence anywhere (not the field),
     only while the graveyard is up. Alphanumerics only; never fires during the
     confession loop. */
  document.addEventListener('keydown', function (e) {
    if (graveyardEl.hidden) return;
    if (!/^[a-z0-9]$/i.test(e.key)) return;
    KEY_BUF.push(e.key.toLowerCase());
    if (KEY_BUF.length > 32) KEY_BUF.shift();
    var buf = KEY_BUF.join('');
    if (buf.slice(-5) === 'xyzzy') { clearBuffer(); fireXyzzy(); }
    else if (buf.slice(-4) === 'rest') { clearBuffer(); fireRest(); }
    else if (buf.slice(-2) === '42') { clearBuffer(); fire42(); }
  });

  /* ---- interactions ---- */
  document.addEventListener('click', function (e) {
    if (graveyardEl.hidden) return;
    var t = e.target && e.target.closest ? e.target.closest('.tombstone') : null;
    if (t) toggleTombstone(t);
    else closeAll();
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (graveyardEl.hidden) return;
    var t = e.target && e.target.closest ? e.target.closest('.tombstone') : null;
    if (!t) return;
    var tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'button' || tag === 'select') return;
    e.preventDefault();
    toggleTombstone(t);
  });

  if (formEl) {
    formEl.addEventListener('submit', function (e) {
      e.preventDefault();
      var raw = (fieldEl.value || '').trim().replace(/,/g, '');
      if (raw === '') { showRefusal(REFUSALS.empty); return; }
      var n = Number(raw);
      if (!Number.isFinite(n) || !Number.isInteger(n)) { showRefusal(REFUSALS.invalid); return; }
      if (n < 0) { showRefusal(REFUSALS.negative); return; }
      if (n > MAX_TABS) { showRefusal(REFUSALS.cap); return; }
      hideRefusal();
      render(n);
    });
  }

  function showRefusal(msg) {
    if (!refusalEl) return;
    refusalEl.textContent = msg;
    refusalEl.hidden = false;
  }

  function hideRefusal() {
    if (!refusalEl) return;
    refusalEl.textContent = '';
    refusalEl.hidden = true;
  }

  /* ---- boot ---- */
  setVisible(graveyardEl, false);
  setVisible(confessEl, true);
})();
