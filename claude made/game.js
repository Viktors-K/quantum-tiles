/* =====================  2-qubit simulator  =====================
   State: 4 complex amplitudes indexed by b = 2*q1 + q0, so index 0..3 = |00>,|01>,|10>,|11> in q1 q0 order
   (same labelling as IBM Quantum Composer / Qiskit). */
const Sim = (() => {
  const S = Math.SQRT1_2;
  // single-qubit gates as 2x2 real matrices (all our gates are real)
  const G = { X: [[0,1],[1,0]], H: [[S,S],[S,-S]] };

  function apply1(state, m, q, control = null) {
    const out = state.map(a => ({ re: a.re, im: a.im }));
    const bit = 1 << q;
    for (let i = 0; i < 4; i++) {
      if (i & bit) continue;                       // visit each pair once, i has q=0
      if (control !== null && !(i & (1 << control))) continue; // controlled: control bit must be 1
      const j = i | bit;
      const a = state[i], b = state[j];
      out[i] = { re: m[0][0]*a.re + m[0][1]*b.re, im: m[0][0]*a.im + m[0][1]*b.im };
      out[j] = { re: m[1][0]*a.re + m[1][1]*b.re, im: m[1][0]*a.im + m[1][1]*b.im };
    }
    return out;
  }

  // circuit: array of columns; column = {q0:'X'|'H'|null, q1:...} or {type:'CNOT'|'CH', target:0|1}
  function run(circuit) {
    let st = [{re:1,im:0},{re:0,im:0},{re:0,im:0},{re:0,im:0}];
    for (const col of circuit) {
      if (!col) continue;
      if (col.type) {
        const m = col.type === 'CNOT' ? G.X : G.H;
        st = apply1(st, m, col.target, 1 - col.target);
      } else {
        if (col.q0) st = apply1(st, G[col.q0], 0);
        if (col.q1) st = apply1(st, G[col.q1], 1);
      }
    }
    return st;
  }
  const probs = st => st.map(a => a.re*a.re + a.im*a.im);

  function sample(p, shots = 100) {
    const counts = [0,0,0,0];
    for (let s = 0; s < shots; s++) {
      let r = Math.random(), acc = 0, k = 3;
      for (let i = 0; i < 4; i++) { acc += p[i]; if (r < acc) { k = i; break; } }
      counts[k]++;
    }
    return counts;
  }
  return { run, probs, sample };
})();
const LABELS = ['00','01','10','11'];
const EPS = 1e-6;
const pct = v => (Math.round(v * 1000) / 10) + '%';

/* =====================  Levels  =====================
   chord = list of [laneIndex, requiredProbability] that fall together */
const L = (s) => LABELS.indexOf(s);
const LEVELS = [
  { name: 'Level 1: the X gate', gates: { X: 1 },
    hint: 'X flips a qubit from 0 to 1. Lanes are written q1 q0, so X on q0 moves you from 00 to 01, and X on q1 moves you to 10.',
    waves: [ [[L('01'),1]], [[L('10'),1]], [[L('00'),1]] ] },
  { name: 'Level 2: the H gate', gates: { H: 1 },
    hint: 'H puts a qubit into superposition: 50% 0 and 50% 1. Two notes of 50% at once can only be played with superposition.',
    waves: [ [[L('00'),.5],[L('01'),.5]], [[L('00'),.5],[L('10'),.5]], [[L('00'),1]] ] },
  { name: 'Level 3: H and X', gates: { H: 1, X: 1 },
    hint: 'Combine them. X on one qubit picks the side, H on the other splits it. Try H on q0 and X on q1.',
    waves: [ [[L('10'),.5],[L('11'),.5]], [[L('01'),.5],[L('11'),.5]], [[L('10'),1]], [[L('00'),.5],[L('01'),.5]] ] },
  { name: 'Level 4: CNOT and entanglement', gates: { H: 1, X: 1, CNOT: 1 },
    hint: 'CNOT flips the target qubit only when the control qubit is 1. H on q0 and then CNOT gives an entangled Bell state: only 00 and 11, never 01 or 10. Watch the measurement panel.',
    waves: [ [[L('11'),1]], [[L('00'),.5],[L('11'),.5]], [[L('01'),.5],[L('10'),.5]] ] },
  { name: 'Level 5: controlled-H', gates: { H: 1, X: 1, CH: 1 },
    hint: 'Controlled-H applies H to the target only when the control is 1. That lets you make uneven splits like 50 / 25 / 25.',
    waves: [ [[L('01'),.5],[L('11'),.5]], [[L('00'),.5],[L('01'),.25],[L('11'),.25]], [[L('00'),.5],[L('10'),.25],[L('11'),.25]] ] },
  { name: 'Infinite mode', infinite: true, gates: { X: 9, H: 9, CNOT: 9, CH: 9 },
    hint: 'Endless notes built from random circuits. Every note you play scores. Pauses get shorter as you go.', waves: [] },
];

/* =====================  Game state  ===================== */
const SLOTS = 5;
// Notes are judged when they touch the top of the accept zone
function hitY() { return $('board').clientHeight - $('zone').offsetHeight; }
function laneW() { return $('board').clientWidth / 4; }
let levelIdx = 0, circuit = Array(SLOTS).fill(null), selected = null;
let notes = [], waveQueue = [], score = 0, running = false, lastT = 0;
let fallTime = 7, gap = 1.2, nextSpawnIn = 0, playedInLevel = 0, waveNum = 0;
let fastDrop = false;

const $ = id => document.getElementById(id);
const board = $('board');

function level() { return LEVELS[levelIdx]; }

function startLevel(i) {
  levelIdx = i; circuit = Array(SLOTS).fill(null); selected = null;
  notes.forEach(n => n.el.remove()); notes = [];
  const lv = level();
  waveQueue = lv.infinite ? [] : lv.waves.map(w => w.slice());
  if (lv.infinite) score = 0;
  fallTime = lv.infinite ? 7 : 7; gap = 1.2; nextSpawnIn = 1.0; waveNum = 0; playedInLevel = 0;
    $('hint').textContent = lv.hint;
  renderMeasure(null);
  renderLevels(); renderPalette(); renderCircuit(); updateProbs();
  running = true; hideOverlay();
}

/* Infinite mode: build a random circuit, use its probabilities as the next chord */
function randomChord() {
  const types = ['X','H','CNOT','CH'];
  const ops = 1 + Math.floor(Math.random() * Math.min(3, 1 + waveNum / 3));
  const c = [];
  for (let k = 0; k < ops; k++) {
    const t = types[Math.floor(Math.random() * types.length)];
    if (t === 'CNOT' || t === 'CH') c.push({ type: t, target: Math.random() < .5 ? 0 : 1 });
    else c.push(Math.random() < .5 ? { q0: t, q1: null } : { q0: null, q1: t });
  }
  const p = Sim.probs(Sim.run(c));
  const chord = [];
  p.forEach((v, i) => { if (v > EPS) chord.push([i, v]); });
  // occasionally drop a note from the chord, so not every lane is filled
  if (chord.length > 1 && Math.random() < .35) chord.splice(Math.floor(Math.random() * chord.length), 1);
  return chord;
}

function spawnChord(chord) {
  waveNum++;
  for (const [lane, req] of chord) {
    const el = document.createElement('div');
    el.className = 'note ' + (req >= .99 ? 'note-full' : req >= .49 ? 'note-half' : 'note-low');
    const h = 40 + req * 70;
    el.style.height = h + 'px';
    el.style.left = (lane * laneW() + 10) + 'px';
    el.textContent = pct(req);
    board.appendChild(el);
    notes.push({ lane, req, y: -h, h, el, done: false, wave: waveNum });
  }
}

function tick(t) {
  const dt = Math.min(.05, (t - lastT) / 1000 || 0); lastT = t;
  if (running) step(dt);
  requestAnimationFrame(tick);
}

function step(dt) {
  const lv = level();
  const HIT_Y = hitY();
  const active = notes.filter(n => !n.done);
  // spawn the next chord only once the board is clear (pauses between notes)
  if (active.length === 0) {
    fastDrop = false;
    if (!lv.infinite && waveQueue.length === 0) { levelComplete(); return; }
    nextSpawnIn -= dt;
    $('countdown').textContent = nextSpawnIn > 0 ? `Next note in ${nextSpawnIn.toFixed(1)} s` : '';
    if (nextSpawnIn <= 0) {
      spawnChord(lv.infinite ? randomChord() : waveQueue.shift());
      nextSpawnIn = gap;
    }
  } else {
    const first = active[0];
    const secs = Math.max(0, (HIT_Y - (first.y + first.h)) / (HIT_Y / fallTime));
    $('countdown').textContent = fastDrop ? '' : `Line in ${secs.toFixed(1)} s · press Space to drop now`;
  }
  const speed = (HIT_Y / fallTime) * (fastDrop ? 6 : 1);
  const p = currentProbs();
  let crossedWave = null;
  for (const n of active) {
    n.y += speed * dt;
    n.el.style.top = n.y + 'px';
    const ok = p[n.lane] + EPS >= n.req;
    n.el.classList.toggle('ok', ok); n.el.classList.toggle('warn', !ok);
    if (n.y + n.h >= HIT_Y) crossedWave = n.wave;
  }
  if (crossedWave !== null) judgeWave(crossedWave, p, HIT_Y);
}

function judgeWave(w, p, HIT_Y) {
  const chord = notes.filter(n => n.wave === w && !n.done);
  const failed = chord.filter(n => p[n.lane] + EPS < n.req);
  chord.forEach(n => {
    n.done = true;
    n.el.style.top = (HIT_Y - n.h + 12) + 'px'; // settle the note into the zone
    flashZone(n.lane, !failed.includes(n));
  });
  if (failed.length) {
    failed.forEach(n => n.el.classList.add('miss'));
    chord.filter(n => !failed.includes(n)).forEach(n => n.el.classList.add('hit'));
    sfxFail();
    running = false;
    const f = failed[0];
    const msg = `The ${pct(f.req)} note in lane ${LABELS[f.lane]} needed at least ${pct(f.req)}, but your circuit gave that lane ${pct(p[f.lane])}.`;
    setTimeout(() => {
      if (level().infinite) showOverlay('Game over', `${msg}<br><br>Final score: <b>${score}</b>`, [['Play again', () => startLevel(levelIdx), true], ['Levels', hideOverlayMenu]]);
      else showOverlay('Round lost', msg, [['Retry level', () => startLevel(levelIdx), true]]);
    }, 650);
  } else {
    chord.forEach(n => n.el.classList.add('hit'));
    score += chord.length; playedInLevel += chord.length;
    $('score').textContent = score;
    chord.forEach((n, i) => setTimeout(() => playNote(n.lane), i * 90));
    showMeasurement(p);
    if (level().infinite) { fallTime = Math.max(3.5, fallTime - .15); gap = Math.max(.6, gap - .03); }
  }
  setTimeout(() => { chord.forEach(n => n.el.remove()); notes = notes.filter(n => !chord.includes(n)); }, 700);
}

function levelComplete() {
  running = false;
  const last = levelIdx >= LEVELS.length - 2;
  showOverlay(`${level().name} complete`, `You played ${playedInLevel} notes.`,
    last ? [['Infinite mode', () => startLevel(LEVELS.length - 1), true], ['Replay', () => startLevel(levelIdx)]]
         : [['Next level', () => startLevel(levelIdx + 1), true], ['Replay', () => startLevel(levelIdx)]]);
  sfxWin();
}

/* =====================  Probabilities and measurement  ===================== */
function currentProbs() { return Sim.probs(Sim.run(circuit)); }

function updateProbs() {
  const p = currentProbs();
  $('zone').innerHTML = p.map((v, i) => `<div class="zone-cell"><span class="fs-3 fw-bold">${pct(v)}</span><small class="text-secondary font-monospace">|${LABELS[i]}⟩</small></div>`).join('');
  document.querySelectorAll('.lane-fill').forEach((el, i) => el.style.height = (p[i] * 100) + '%');
}

function showMeasurement(p) {
  const counts = Sim.sample(p, 100);
  renderMeasure(counts, p);
  $('measure').classList.remove('stale');
}

function renderMeasure(counts, p) {
  const c = counts || [0, 0, 0, 0];
  $('measure').classList.toggle('stale', !counts);
  $('measure').innerHTML = c.map((v, i) => `
    <div class="mcell">
      ${p && p[i] > EPS ? `<div class="mtheory" style="bottom:${26 + p[i] * 50}px" title="theory ${pct(p[i])}"></div>` : ''}
      <div class="mbar" style="height:${v / 100 * 50}px"></div>
      <div class="small font-monospace">${counts ? v + '%' : '–'}</div>
    </div>`).join('');
  $('measureCaption').textContent = counts
    ? 'Measured: 100 shots of your circuit (white line = theory)'
    : 'Measurement: 100 shots of your circuit after each accepted note';
}

function flashZone(lane, ok) {
  const cell = $('zone').children[lane];
  if (!cell) return;
  cell.classList.remove('flash-ok', 'flash-bad'); void cell.offsetWidth;
  cell.classList.add(ok ? 'flash-ok' : 'flash-bad');
}
function circuitText() {
  const r0 = [], r1 = [];
  for (const col of circuit) {
    if (!col) continue;
    if (col.type) {
      const t = col.type === 'CNOT' ? '⊕' : 'H';
      r0.push(col.target === 0 ? t : '●'); r1.push(col.target === 1 ? t : '●');
    } else { r0.push(col.q0 || '─'); r1.push(col.q1 || '─'); }
  }
  if (!r0.length) return 'an empty circuit';
  return `q0 ─${r0.join('─')}─  q1 ─${r1.join('─')}─`;
}

/* =====================  Circuit editor  ===================== */
function used() {
  const u = { X: 0, H: 0, CNOT: 0, CH: 0 };
  for (const col of circuit) {
    if (!col) continue;
    if (col.type) u[col.type]++; else { if (col.q0) u[col.q0]++; if (col.q1) u[col.q1]++; }
  }
  return u;
}
function remaining(g) { return (level().gates[g] || 0) - used()[g]; }

function renderPalette() {
  const all = [['X','X','NOT'],['H','H','Hadamard'],['CNOT','⊕','CNOT'],['CH','cH','Controlled-H']];
  $('palette').innerHTML = '';
  for (const [g, sym, name] of all) {
    const allowed = level().gates[g];
    if (!allowed) continue;
    const left = remaining(g);
    const d = document.createElement('div');
    d.className = 'pal' + (selected === g ? ' sel' : '') + (left <= 0 ? ' off' : '');
    d.className += ' d-flex flex-column align-items-center';
    d.innerHTML = `${g === 'CNOT' ? '<div class="target-plus"></div>' : `<div class="gate g-${g}">${sym}</div>`}<small class="text-secondary">${name}</small><small class="text-secondary">${level().infinite ? '' : left + ' left'}</small>`;
    d.dataset.gate = g;
    // drag from the palette onto a slot; a plain click still selects (click-a-slot fallback)
    d.onpointerdown = e => { if (left > 0) startDrag(e, g, null); };
    $('palette').appendChild(d);
  }
}

function isControlled(g) { return g === 'CNOT' || g === 'CH'; }

// what gate sits at (col,row), if any
function gateAt(col, row) {
  const cur = circuit[col];
  if (!cur) return null;
  if (cur.type) return cur.type;
  return cur['q' + row] || null;
}

function removeAt(col, row) {
  const cur = circuit[col];
  if (!cur) return;
  if (cur.type) circuit[col] = null;
  else { cur['q' + row] = null; if (!cur.q0 && !cur.q1) circuit[col] = null; }
}

// place gate g at (col,row); returns true on success
function tryPlace(g, col, row) {
  if (remaining(g) <= 0) { flashHint(`No ${g} gates left in this level.`); return false; }
  const cur = circuit[col];
  if (isControlled(g)) {
    if (cur) { flashHint('Controlled gates need an empty column.'); return false; }
    circuit[col] = { type: g, target: row };
  } else {
    if (cur && cur.type) { flashHint('That column holds a controlled gate.'); return false; }
    if (cur && cur['q' + row]) { flashHint('That slot is taken.'); return false; }
    if (!circuit[col]) circuit[col] = { q0: null, q1: null };
    circuit[col]['q' + row] = g;
  }
  return true;
}

// click on a slot: remove what is there, or place the selected gate (keyboard / click fallback)
function placeAt(col, row) {
  if (gateAt(col, row)) { removeAt(col, row); return changed(); }
  if (!selected) return flashHint('Drag a gate from above onto the circuit.');
  if (tryPlace(selected, col, row)) { if (remaining(selected) <= 0) selected = null; changed(); }
}

/* ---------- drag & drop (pointer events: works with mouse and touch) ---------- */
let drag = null;

function startDrag(e, gate, from) {
  e.preventDefault();
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.innerHTML = gate === 'CNOT' ? '<div class="target-plus"></div>' : `<div class="gate g-${gate}">${gate === 'CH' ? 'cH' : gate}</div>`;
  document.body.appendChild(ghost);
  drag = { gate, from, ghost, x0: e.clientX, y0: e.clientY, moved: false, over: null };
  moveGhost(e);
  document.addEventListener('pointermove', onDragMove);
  document.addEventListener('pointerup', onDragEnd, { once: true });
}

function slotUnder(e) {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  return el ? el.closest('.slot') : null;
}

function moveGhost(e) {
  drag.ghost.style.left = e.clientX + 'px';
  drag.ghost.style.top = e.clientY + 'px';
}

function onDragMove(e) {
  if (!drag) return;
  if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 5) drag.moved = true;
  drag.ghost.classList.toggle('visible', drag.moved);
  moveGhost(e);
  const slot = slotUnder(e);
  if (drag.over && drag.over !== slot) drag.over.classList.remove('drop-target');
  if (slot) slot.classList.add('drop-target');
  drag.over = slot;
}

function onDragEnd(e) {
  document.removeEventListener('pointermove', onDragMove);
  if (!drag) return;
  const { gate, from, ghost, moved } = drag;
  ghost.remove();
  if (drag.over) drag.over.classList.remove('drop-target');
  drag = null;

  if (!moved) { // a plain click
    if (from) { removeAt(from.col, from.row); changed(); }
    else { selected = selected === gate ? null : gate; renderPalette(); }
    return;
  }
  const slot = slotUnder(e);
  if (from) {
    // moving a placed gate: lift it first, drop it elsewhere or off the circuit to delete
    const saved = JSON.parse(JSON.stringify(circuit));
    removeAt(from.col, from.row);
    if (slot && !tryPlace(gate, +slot.dataset.col, +slot.dataset.row)) circuit = saved;
    changed();
  } else if (slot) {
    if (tryPlace(gate, +slot.dataset.col, +slot.dataset.row)) changed();
  }
}

function changed() { renderCircuit(); renderPalette(); updateProbs(); sfxClick(); }

function renderCircuit() {
  for (const row of [0, 1]) {
    const r = $('row' + row); r.innerHTML = '';
    for (let c = 0; c < SLOTS; c++) {
      const s = document.createElement('div'); s.className = 'slot';
      const col = circuit[c];
      if (col && col.type) {
        if (col.target === row) {
          s.innerHTML = col.type === 'CNOT' ? '<div class="target-plus"></div>' : '<div class="gate g-CH">H</div>';
        } else {
          s.innerHTML = `<div class="ctrl-dot c-${col.type}"></div>`;
        }
        const v = document.createElement('div');
        v.className = `vline c-${col.type} ${row === 0 ? 'down' : 'up'}`;
        s.appendChild(v);
      } else if (col && col['q' + row]) {
        const g = col['q' + row];
        s.innerHTML = `<div class="gate g-${g}">${g}</div>`;
      }
      s.dataset.col = c; s.dataset.row = row;
      const g = gateAt(c, row);
      // placed gates can be dragged to another slot, or dragged off the circuit to delete them
      s.onpointerdown = e => { if (g) startDrag(e, g, { col: c, row }); };
      s.onclick = () => { if (!g) placeAt(c, row); };
      r.appendChild(s);
    }
  }
}

let hintTimer;
function flashHint(t) {
  const h = $('hint'); h.textContent = t; h.classList.replace('text-secondary', 'text-danger');
  clearTimeout(hintTimer); hintTimer = setTimeout(() => { h.textContent = level().hint; h.classList.replace('text-danger', 'text-secondary'); }, 1600);
}

function renderLevels() {
  const sel = $('levelSelect');
  sel.innerHTML = LEVELS.map((lv, i) => `<option value="${i}" ${i === levelIdx ? 'selected' : ''}>${lv.name}</option>`).join('');
  sel.onchange = () => { startLevel(+sel.value); sel.blur(); };
}
/* =====================  Overlay  ===================== */
function showOverlay(title, html, buttons) {
  $('ovTitle').textContent = title; $('ovText').innerHTML = html;
  $('ovBtns').innerHTML = '';
  for (const [label, fn, primary] of buttons) {
    const b = document.createElement('button'); b.textContent = label;
    b.className = primary ? 'btn btn-info fw-bold' : 'btn btn-outline-secondary';
    b.onclick = fn; $('ovBtns').appendChild(b);
  }
  $('overlay').classList.add('show');
}
function hideOverlay() { $('overlay').classList.remove('show'); }
function hideOverlayMenu() { hideOverlay(); }

/* =====================  Sound (Web Audio piano-ish tones)  ===================== */
let ac;
function audio() { if (!ac) ac = new (window.AudioContext || window.webkitAudioContext)(); return ac; }
const LANE_FREQ = [261.63, 329.63, 392.0, 523.25]; // C E G C
function tone(freq, dur = .6, vol = .25, type = 'triangle') {
  try {
    const a = audio(), o = a.createOscillator(), g = a.createGain(), o2 = a.createOscillator();
    o.type = type; o.frequency.value = freq; o2.type = 'sine'; o2.frequency.value = freq * 2;
    g.gain.setValueAtTime(0, a.currentTime);
    g.gain.linearRampToValueAtTime(vol, a.currentTime + .01);
    g.gain.exponentialRampToValueAtTime(.001, a.currentTime + dur);
    o.connect(g); o2.connect(g); g.connect(a.destination);
    o.start(); o2.start(); o.stop(a.currentTime + dur); o2.stop(a.currentTime + dur);
  } catch (e) {}
}
function playNote(lane) { tone(LANE_FREQ[lane]); }
function sfxClick() { tone(880, .06, .05, 'square'); }
function sfxFail() { tone(110, .5, .3, 'sawtooth'); tone(103, .5, .2, 'sawtooth'); }
function sfxWin() { [0,1,2,3].forEach(i => setTimeout(() => tone(LANE_FREQ[i] * 2, .4, .2), i * 110)); }

/* =====================  Input and boot  ===================== */
document.addEventListener('keydown', e => {
  if (e.code === 'Space') { e.preventDefault(); if (notes.some(n => !n.done)) fastDrop = true; }
  const map = { KeyX: 'X', KeyH: 'H', KeyC: 'CNOT', KeyV: 'CH' };
  if (map[e.code] && level().gates[map[e.code]] && remaining(map[e.code]) > 0) { selected = map[e.code]; renderPalette(); }
});
$('clearBtn').onclick = () => { circuit = Array(SLOTS).fill(null); changed(); };
$('dropBtn').onclick = () => { if (notes.some(n => !n.done)) fastDrop = true; };

startLevel(0);
running = false;
showOverlay('Quantum Piano Tiles',
  'The 4 lanes are the 4 states of two qubits, written q1 q0: 00, 01, 10, 11.<br>' +
  'Build a quantum circuit so each lane\'s probability is at least as high as the notes falling into it.<br>' +
  'After each note, the panel shows a real-style measurement of your circuit: 100 shots.',
  [['Start', () => { audio(); startLevel(0); }, true]]);
requestAnimationFrame(tick);

// expose for tests
window.__qpt = { Sim, LEVELS, LABELS };
