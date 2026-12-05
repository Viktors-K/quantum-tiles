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
let SLOTS = 10;          // recalculated by fitSlots() so the slots fill the whole wire
const remPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize);
// Notes are judged when they touch the top of the accept zone
function hitY() { return $('zone').offsetTop; }
function laneW() { return $('board').clientWidth / 4; }
let levelIdx = 0, circuit = Array(SLOTS).fill(null), selected = null;
let notes = [], waveQueue = [], score = 0, running = false, lastT = 0;
let fallTime = 7, gap = 1.2, nextSpawnIn = 0, playedInLevel = 0, waveNum = 0;
let fastDrop = false;
let autoStart = false, startRequested = false;   // manual round start unless auto-start is on
const failCount = {};                            // fails per level, for the help button
let lastFailedChord = null, resetTimer = null;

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
  startRequested = false; clearTimeout(resetTimer);
  renderMeasure(null);
  renderLevels(); renderPalette(); renderCircuit(); updateProbs(); renderHelp(); renderGateInfo();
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
    el.style.height = (2.5 + req * 4.4) + 'rem';         // rem, so notes scale with the page
    el.style.left = `calc(${lane} * var(--lane-w) + 0.625rem)`;
    el.textContent = pct(req);
    board.appendChild(el);
    const h = el.offsetHeight;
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
    if (!autoStart) {
      // manual mode: wait for the Start round button
      $('startBtn').disabled = false;
      $('countdown').textContent = '';
      if (!startRequested) return;
      startRequested = false; nextSpawnIn = 0;
    }
    nextSpawnIn -= dt;
    if (autoStart) $('countdown').textContent = nextSpawnIn > 0 ? `Next note in ${nextSpawnIn.toFixed(1)} s` : '';
    if (nextSpawnIn <= 0) {
      spawnChord(lv.infinite ? randomChord() : waveQueue.shift());
      nextSpawnIn = gap;
      $('startBtn').disabled = true;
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
    failCount[levelIdx] = (failCount[levelIdx] || 0) + 1;
    lastFailedChord = chord.map(n => [n.lane, n.req]);
    const msg = `Lane ${LABELS[f.lane]} needed ${pct(f.req)}, your circuit gave ${pct(p[f.lane])}`;
    // no popup: flash the screen, then reset the level and the composer automatically
    flashScreen(level().infinite ? `Game over · score ${score}` : 'Try again', msg);
    resetTimer = setTimeout(() => startLevel(levelIdx), 900);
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
  $('zone').innerHTML = p.map((v, i) => `<div class="zone-cell"><span class="fs-2xl fw-bold">${pct(v)}</span><small class="fg-3 font-monospace">|${LABELS[i]}⟩</small></div>`).join('');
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
      ${p && p[i] > EPS ? `<div class="mtheory" style="bottom:${1.625 + p[i] * 3.125}rem" title="theory ${pct(p[i])}"></div>` : ''}
      <div class="mbar" style="height:${v / 100 * 3.125}rem"></div>
      <div class="small font-monospace">${counts ? v + '%' : '–'}</div>
    </div>`).join('');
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
function used() { return usedIn(circuit); }
function remaining(g) { return (level().gates[g] || 0) - used()[g]; }

// IBM Composer style icon for a gate (palette and drag ghost)
function iconHTML(g) {
  switch (g) {
    case 'X': return '<div class="g-plus"></div>';
    case 'H': return '<div class="g-sq">H</div>';
    case 'CNOT': return '<div class="g-ctrl-icon"><span class="g-dot c-CNOT"></span><span class="g-stem c-CNOT"></span><div class="g-plus sm"></div></div>';
    case 'CH': return '<div class="g-ctrl-icon"><span class="g-dot c-CH"></span><span class="g-stem c-CH"></span><div class="g-sq sm">H</div></div>';
  }
}

// info cards under the composer: each example is drawn as a mini circuit plus
// the lane probabilities before → after the gate (states written q1 q0, like the lanes)
const GATE_INFO = {
  X: { name: 'X (NOT)', text: 'Flips the qubit: 0 ↔ 1.',
       ex: [ { pre: [], op: { q0: 'X', q1: null } }, { pre: [], op: { q0: null, q1: 'X' } } ] },
  H: { name: 'H (Hadamard)', text: 'Superposition: 50% 0, 50% 1.',
       ex: [ { pre: [], op: { q0: 'H', q1: null } }, { pre: [], op: { q0: null, q1: 'H' } } ] },
  CNOT: { name: 'CNOT', text: 'Flips the target only if the control is 1. After H: entangled.',
          ex: [ { pre: [{ q0: 'X', q1: null }], op: { type: 'CNOT', target: 1 } }, { pre: [{ q0: 'H', q1: null }], op: { type: 'CNOT', target: 1 } } ] },
  MEAS: { name: 'Measurement and classical bits c', always: true },
  CH: { name: 'Controlled-H', text: 'H on the target only if the control is 1.',
        ex: [ { pre: [{ q0: 'X', q1: null }], op: { type: 'CH', target: 1 } }, { pre: [{ q0: 'H', q1: null }], op: { type: 'CH', target: 1 } } ] },
};

function miniGate(col, row) {
  if (col.type) {
    if (col.target === row) return col.type === 'CNOT' ? '<div class="g-plus xs"></div>' : '<div class="g-sq xs">H</div>';
    return `<span class="g-dot xs c-${col.type}"></span>`;
  }
  const g = col['q' + row];
  if (!g) return '';
  return g === 'X' ? '<div class="g-plus xs"></div>' : '<div class="g-sq xs">H</div>';
}

function miniCircuit(cols) {
  const last = cols.length - 1;
  const row = r => `<div class="mini-wire"><span class="mini-label">q${r}</span>${cols.map((c, i) =>
    `<div class="mini-cell ${i === last ? 'new' : 'old'}">${miniGate(c, r)}${c.type ? `<span class="mini-vline c-${c.type} ${r === 0 ? 'down' : 'up'}"></span>` : ''}</div>`).join('')}</div>`;
  return `<div class="mini-circ">${row(0)}${row(1)}</div>`;
}

function miniBars(p) {
  return `<div class="mini-bars">${p.map((v, i) => `
    <div class="mb">
      <span class="mb-pct">${v > EPS ? Math.round(v * 100) : ''}</span>
      <div class="mb-bar ${v > EPS ? '' : 'zero'}" style="height:${Math.max(.15, v * 3.3)}rem"></div>
      <span class="mb-lbl">${LABELS[i]}</span>
    </div>`).join('')}</div>`;
}

const METER_SVG = '<svg viewBox="0 0 32 32" width="30" height="30" class="meter-svg"><path d="M5 23 A11 11 0 0 1 27 23" fill="none" stroke="currentColor" stroke-width="2.2"/><line x1="16" y1="23" x2="23" y2="11" stroke="currentColor" stroke-width="2.2"/><text x="24" y="9" font-size="8" font-style="italic" fill="currentColor">z</text></svg>';

// the info card about measuring into the classical register c
function measurementCard() {
  const p = Sim.probs(Sim.run([{ q0: 'H', q1: null }]));
  const shots = Sim.sample(p, 100).map(v => v / 100);
  return `<div class="card bg-body info-card">
      <div class="card-body py-2 d-flex flex-row align-items-center gap-3">
        <div class="gate-info-icon"><div class="meas-icon">${METER_SVG}</div></div>
        <div>
          <div class="fw-semibold">Measurement → classical bits c</div>
          <div class="info-text fg-3 mb-1">At the end of the chain every qubit is measured. The superposition collapses to a plain 0 or 1, picked at random with the lane's probability, and written to a classical bit: <b>q0 → c[0]</b>, <b>q1 → c[1]</b>. Read c1 c0 together and you get the lane.</div>
          <div class="info-text fg-3 mb-2">One measurement gives one answer, so the game measures <b>100 times</b> (shots). That's why a 50 / 50 circuit shows something like 56 / 44.</div>
          <div class="info-ex d-flex flex-row align-items-end gap-2">
            ${miniCircuit([{ q0: 'H', q1: null }])}
            <div class="text-center"><div class="mb-lbl">theory</div>${miniBars(p)}</div>
            <span class="info-arrow">→</span>
            <div class="text-center"><div class="mb-lbl">100 shots</div>${miniBars(shots)}</div>
          </div>
        </div>
      </div>
  </div>`;
}

function renderGateInfo() {
  $('gateInfo').innerHTML = Object.keys(GATE_INFO).filter(g => g !== 'MEAS' && level().gates[g]).map(g => {
    const i = GATE_INFO[g];
    const examples = i.ex.map(x => {
      const before = Sim.probs(Sim.run(x.pre)), after = Sim.probs(Sim.run([...x.pre, x.op]));
      return `<div class="info-ex d-flex flex-row align-items-end gap-2">
        ${miniCircuit([...x.pre, x.op])}
        ${miniBars(before)}<span class="info-arrow">→</span>${miniBars(after)}
      </div>`;
    }).join('');
    return `<div class="card bg-body info-card">
        <div class="card-body py-2 d-flex flex-row align-items-center gap-3">
          <div class="gate-info-icon">${iconHTML(g)}</div>
          <div>
            <div class="fw-semibold">${i.name}</div>
            <div class="info-text fg-3 mb-2">${i.text}</div>
            <div class="d-flex flex-column gap-2">${examples}</div>
          </div>
        </div>
    </div>`;
  }).join('') + measurementCard();
}

function renderPalette() {
  const all = [['X', 'NOT'], ['H', 'Hadamard'], ['CNOT', 'CNOT'], ['CH', 'Controlled-H']];
  $('palette').innerHTML = '';
  for (const [g, name] of all) {
    if (!level().gates[g]) continue;
    const inf = level().infinite;
    const left = inf ? Infinity : remaining(g);
    // stack: one card per gate left (max 3 drawn), top card is the one you drag
    const behind = Math.min(left, 3) - 1;
    let layers = '';
    for (let k = behind; k >= 1; k--) layers += `<div class="stack-layer layer-${k}">${iconHTML(g)}</div>`;
    const d = document.createElement('div');
    d.className = 'pal d-flex flex-column align-items-center gap-1' + (selected === g ? ' sel' : '') + (left <= 0 ? ' off' : '');
    d.dataset.gate = g;
    d.innerHTML = `
      <div class="stack position-relative">
        ${layers}
        <div class="stack-top ${left <= 0 ? 'empty' : ''}">${iconHTML(g)}</div>
        <span class="count badge rounded-pill position-absolute top-0 start-100 translate-middle ${left > 0 ? 'theme-info' : 'theme-secondary'}">${inf ? '∞' : left}</span>
      </div>
      <small class="fg-3">${name}</small>`;
    d.title = inf ? name : `${name}: ${left} left`;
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

// the chain is always packed to the left: no empty columns in the middle
function compact(c = circuit) {
  const cols = c.filter(col => col && (col.type || col.q0 || col.q1));
  while (cols.length < SLOTS) cols.push(null);
  return cols;
}
function chainLength() { return circuit.filter(Boolean).length; }
function clone(c) { return JSON.parse(JSON.stringify(c)); }
function newColumn(g, row, targetRow = row) { return isControlled(g) ? { type: g, target: targetRow } : { q0: row === 0 ? g : null, q1: row === 1 ? g : null }; }

function usedIn(c) {
  const u = { X: 0, H: 0, CNOT: 0, CH: 0 };
  for (const col of c) {
    if (!col) continue;
    if (col.type) u[col.type]++; else { if (col.q0) u[col.q0]++; if (col.q1) u[col.q1]++; }
  }
  return u;
}

function removeAt(col, row) {
  const cur = circuit[col];
  if (!cur) return;
  if (cur.type) circuit[col] = null;
  else cur['q' + row] = null;
  circuit = compact();
}

/* Where would a drop land?  { kind: 'insert' | 'replace' | 'fill' | 'append', col, row }
   - near the edge between two gates  -> insert there, gates on the right shift one slot right
   - on top of a gate                 -> replace it
   - on an empty spot inside the chain -> fill it (parallel gate in that column)
   - anywhere else on the wire        -> append at the end of the chain */
function dropTarget(e) {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  if (!el || !el.closest('#circuit')) return null;
  const r0 = $('row0').getBoundingClientRect(), r1 = $('row1').getBoundingClientRect();
  const mid = y => (y.top + y.bottom) / 2;
  const row = Math.abs(e.clientY - mid(r0)) <= Math.abs(e.clientY - mid(r1)) ? 0 : 1;
  const slots = [...$('row' + row).children];
  const n = chainLength();
  const x = e.clientX;
  if (n === 0) return { kind: 'append', col: 0, row };
  for (let c = 0; c < n; c++) {
    const rc = slots[c].getBoundingClientRect();
    if (x < rc.left) return { kind: 'insert', col: c, row };           // in the gap left of slot c
    if (x <= rc.right) {
      const rel = (x - rc.left) / rc.width;
      if (rel < .22) return { kind: 'insert', col: c, row };
      if (rel > .78 && c + 1 < n) return { kind: 'insert', col: c + 1, row };
      if (rel > .78) return { kind: 'append', col: n, row };
      if (gateAt(c, row)) return { kind: 'replace', col: c, row };
      return { kind: 'fill', col: c, row };
    }
  }
  return { kind: 'append', col: n, row };
}

// build the circuit that results from dropping gate g at target t; returns null + hint if not allowed
function applyDrop(base, g, t) {
  let c = clone(base);
  const n = c.filter(Boolean).length;
  if (t.kind === 'fill' && (isControlled(g) || (c[t.col] && c[t.col].type))) t = { ...t, kind: 'insert' };
  if (t.kind === 'insert' || t.kind === 'append') {
    if (n >= SLOTS) { flashHint('The circuit is full. Remove a gate first.'); return null; }
    c.splice(t.kind === 'append' ? n : t.col, 0, newColumn(g, t.row, t.targetRow ?? t.row));
    c = c.slice(0, SLOTS);
  } else if (t.kind === 'replace') {
    const cur = c[t.col];
    if (isControlled(g) || cur.type) c[t.col] = newColumn(g, t.row, t.targetRow ?? t.row);
    else cur['q' + t.row] = g;
  } else { // fill
    if (!c[t.col]) c[t.col] = { q0: null, q1: null };
    c[t.col]['q' + t.row] = g;
  }
  c = compact(c);
  const u = usedIn(c), budget = level().gates;
  if (Object.keys(u).some(k => u[k] > (budget[k] || 0))) { flashHint(`No ${g} gates left in this level.`); return null; }
  return c;
}

// click on a slot: remove what is there, or put the selected gate there (keyboard / click fallback)
function placeAt(col, row) {
  if (gateAt(col, row)) { removeAt(col, row); return changed(); }
  if (!selected) return flashHint('Drag a gate from above onto the circuit.');
  const t = col < chainLength() ? { kind: 'fill', col, row } : { kind: 'append', col, row };
  const c = applyDrop(circuit, selected, t);
  if (c) { circuit = c; if (remaining(selected) <= 0) selected = null; changed(); }
}

/* ---------- drag & drop (pointer events: works with mouse and touch) ---------- */
let drag = null;

function startDrag(e, gate, from) {
  e.preventDefault();
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.innerHTML = iconHTML(gate);
  document.body.appendChild(ghost);
  drag = { gate, from, ghost, x0: e.clientX, y0: e.clientY, moved: false, lifted: false, saved: null };
  moveGhost(e);
  document.addEventListener('pointermove', onDragMove);
  document.addEventListener('pointerup', onDragEnd, { once: true });
}

function moveGhost(e) {
  drag.ghost.style.left = e.clientX + 'px';
  drag.ghost.style.top = e.clientY + 'px';
}

function clearDropMarks() {
  document.querySelectorAll('.slot.drop-target, .slot.drop-replace').forEach(s => s.classList.remove('drop-target', 'drop-replace'));
  document.querySelectorAll('.insert-marker').forEach(m => m.remove());
}

function showDropMark(t) {
  clearDropMarks();
  if (!t) return;
  const slots = [...$('row' + t.row).children];
  if (t.kind === 'insert') {
    const m = document.createElement('div');
    m.className = 'insert-marker';
    const slot = slots[t.col];
    m.style.left = (slot.offsetLeft - 4) + 'px';
    $('row' + t.row).appendChild(m);
  } else if (slots[t.col]) {
    slots[t.col].classList.add(t.kind === 'replace' ? 'drop-replace' : 'drop-target');
  }
}

function onDragMove(e) {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 5) {
    drag.moved = true;
    if (drag.from) {
      // lift the placed gate out of the chain, so the drop targets reflect the circuit without it
      drag.saved = clone(circuit);
      const col = circuit[drag.from.col];
      // for CNOT / controlled-H remember whether the target or the control dot was grabbed
      drag.grabbedControl = !!(col && col.type && col.target !== drag.from.row);
      removeAt(drag.from.col, drag.from.row);
      renderCircuit(); renderPalette(); updateProbs();
      drag.lifted = true;
    }
  }
  drag.ghost.classList.toggle('visible', drag.moved);
  moveGhost(e);
  if (drag.moved) showDropMark(dropTarget(e));
}

function onDragEnd(e) {
  document.removeEventListener('pointermove', onDragMove);
  if (!drag) return;
  const { gate, from, ghost, moved, saved, grabbedControl } = drag;
  ghost.remove();
  clearDropMarks();
  drag = null;

  if (!moved) { // a plain click
    if (from) { removeAt(from.col, from.row); changed(); }
    else { selected = selected === gate ? null : gate; renderPalette(); }
    return;
  }
  const t = dropTarget(e);
  if (!t) { changed(); return; }              // dropped outside the circuit: a lifted gate is deleted
  // the part of a controlled gate you hold lands on the wire you drop it on
  const c = applyDrop(circuit, gate, grabbedControl ? { ...t, targetRow: 1 - t.row } : t);
  if (c) circuit = c;
  else if (saved) circuit = saved;            // not allowed: put the moved gate back
  changed();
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
          s.innerHTML = col.type === 'CNOT' ? '<div class="g-plus"></div>' : '<div class="g-sq">H</div>';
        } else {
          s.innerHTML = `<span class="g-dot c-${col.type}"></span>`;
        }
        const v = document.createElement('div');
        v.className = `vline c-${col.type} ${row === 0 ? 'down' : 'up'}`;
        s.appendChild(v);
      } else if (col && col['q' + row]) {
        const g = col['q' + row];
        s.innerHTML = g === 'X' ? '<div class="g-plus"></div>' : '<div class="g-sq">H</div>';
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
  const h = $('hint'); h.textContent = t; h.classList.replace('fg-3', 'fg-danger');
  clearTimeout(hintTimer); hintTimer = setTimeout(() => { h.textContent = level().hint; h.classList.replace('fg-danger', 'fg-3'); }, 1600);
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
    b.className = primary ? 'btn btn-solid theme-info fw-bold' : 'btn btn-outline theme-secondary';
    b.onclick = fn; $('ovBtns').appendChild(b);
  }
  $('overlay').classList.add('show');
}
function hideOverlay() { $('overlay').classList.remove('show'); }

function flashScreen(title, sub) {
  $('flashText').innerHTML = `<div class="flash-title">${title}</div><div class="flash-sub">${sub}</div>`;
  const f = $('flash');
  f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
}

/* =====================  Help after 3 fails  ===================== */
const OPS = [
  { g: 'X', c: { q0: 'X', q1: null }, d: 'X on q0' }, { g: 'X', c: { q0: null, q1: 'X' }, d: 'X on q1' },
  { g: 'H', c: { q0: 'H', q1: null }, d: 'H on q0' }, { g: 'H', c: { q0: null, q1: 'H' }, d: 'H on q1' },
  { g: 'CNOT', c: { type: 'CNOT', target: 1 }, d: 'CNOT with control q0 and target q1' },
  { g: 'CNOT', c: { type: 'CNOT', target: 0 }, d: 'CNOT with control q1 and target q0' },
  { g: 'CH', c: { type: 'CH', target: 1 }, d: 'controlled-H with control q0 and target q1' },
  { g: 'CH', c: { type: 'CH', target: 0 }, d: 'controlled-H with control q1 and target q0' },
];

// shortest gate sequence (within the level's budget) that satisfies every note of the chord
function solve(chord, budget) {
  let frontier = [{ seq: [], used: {} }];
  for (let depth = 0; depth <= 4; depth++) {
    for (const { seq } of frontier) {
      const p = Sim.probs(Sim.run(seq.map(o => o.c)));
      if (chord.every(([l, r]) => p[l] + EPS >= r)) return seq;
    }
    const next = [];
    for (const { seq, used } of frontier) for (const o of OPS) {
      if ((used[o.g] || 0) >= (budget[o.g] || 0)) continue;
      next.push({ seq: [...seq, o], used: { ...used, [o.g]: (used[o.g] || 0) + 1 } });
    }
    frontier = next;
  }
  return null;
}

let helpStage = 0;
function renderHelp() {
  const show = !level().infinite && (failCount[levelIdx] || 0) >= 3 && lastFailedChord;
  $('helpArea').classList.toggle('d-none', !show);
  $('helpCard').classList.add('d-none'); $('answerBtn').classList.add('d-none');
  helpStage = 0;
}

function showHelp(full) {
  const seq = solve(lastFailedChord, level().gates);
  const notesTxt = lastFailedChord.map(([l, r]) => `${LABELS[l]} at ${pct(r)}`).join(', ');
  let html = `<div class="fg-3 mb-1">For the notes ${notesTxt}:</div>`;
  if (!seq) html += 'No solution found within this level\'s gates.';
  else if (seq.length === 0) html += 'You need <b>no gates at all</b>: clear the circuit, everything starts in 00.';
  else if (full || levelIdx < 3) {
    // easy levels get the answer straight away
    html += 'Place, from left to right:<ol class="mb-0">' + seq.map(o => `<li>${o.d}</li>`).join('') + '</ol>';
    $('answerBtn').classList.add('d-none');
  } else {
    // harder levels: first say which gates go on which qubits, the order is up to the player
    const parts = seq.map(o => o.d).sort();
    html += `You need ${seq.length} gates: <b>${parts.join('</b>, <b>')}</b>. The order matters, try a few.`;
    $('answerBtn').classList.remove('d-none');
  }
  $('helpText').innerHTML = html;
  $('helpCard').classList.remove('d-none');
}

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
  if (tourOpen() || e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
  if (e.code === 'Space') { e.preventDefault(); if (notes.some(n => !n.done)) fastDrop = true; }
  if (e.code === 'Enter') { e.preventDefault(); requestStart(); }
  const map = { KeyX: 'X', KeyH: 'H', KeyC: 'CNOT', KeyV: 'CH' };
  if (map[e.code] && level().gates[map[e.code]] && remaining(map[e.code]) > 0) { selected = map[e.code]; renderPalette(); }
});
$('clearBtn').onclick = () => { circuit = Array(SLOTS).fill(null); changed(); };
function requestStart() { if (running && !notes.some(n => !n.done)) { startRequested = true; audio(); } }
$('startBtn').onclick = requestStart;
$('autoStart').onchange = e => { autoStart = e.target.checked; $('startBtn').classList.toggle('d-none', autoStart); if (autoStart) $('countdown').textContent = ''; };
$('infoBtn').onclick = () => {
  const open = $('gateInfo').classList.toggle('d-none') === false;
  $('infoBtn').setAttribute('aria-pressed', open);
  $('infoBtn').classList.toggle('btn-solid', open); $('infoBtn').classList.toggle('btn-outline', !open);
};
$('helpBtn').onclick = () => showHelp(false);
$('answerBtn').onclick = () => showHelp(true);
$('dropBtn').onclick = () => { if (notes.some(n => !n.done)) fastDrop = true; };

// let the game column fill exactly the window height below the navbar
function fitBoard() { document.documentElement.style.setProperty('--nav-h', document.querySelector('nav').offsetHeight + 'px'); }
fitBoard(); window.addEventListener('resize', fitBoard);

// as many square slots as fit on the composer's wire (never fewer than the gates already placed)
function fitSlots() {
  const w = $('row0').clientWidth;
  const slotW = 3.25 * remPx(), gap = .5 * remPx();   // .slot width and Bootstrap gap-2
  const fit = Math.max(4, Math.floor((w + gap) / (slotW + gap)));
  const n = circuit.filter(Boolean).length;
  SLOTS = Math.max(fit, n);
  circuit = circuit.filter(Boolean);
  while (circuit.length < SLOTS) circuit.push(null);
}
fitSlots();
window.addEventListener('resize', () => { fitSlots(); renderCircuit(); notes.forEach(n => { n.h = n.el.offsetHeight; }); });

startLevel(0);
/* =====================  Walkthrough  ===================== */
const TOUR = [
  { title: 'Welcome to Quantum Piano Tiles',
    text: 'Notes fall down, and you catch them with a real quantum circuit. This short tour shows what is where. Use the buttons or the ← → keys.' },
  { sel: '#board', title: 'The game',
    text: 'Notes fall down four lanes. Each lane is one state of two qubits, written q1 q0: 00, 01, 10, 11. The % on a note is how likely its lane has to be.' },
  { sel: '#zone', title: 'Theoretical %',
    text: 'The exact probability of each lane for the circuit you built. When a note touches this band it passes if the lane\'s % is at least the note\'s %. If not, the screen flashes and the level restarts.' },
  { sel: '#measure', title: 'Measurement window',
    text: 'After every accepted note your circuit is measured 100 times, like on real quantum hardware. The bars are the real results, the white line is the theory, so 50% can come out as 56 / 44.' },
  { sel: '#palette', title: 'Gates',
    text: 'The gates you can use in this level. The bubble shows how many of each are left.' },
  { sel: '#circuit', title: 'Composer',
    text: 'Drag gates onto q[0] and q[1]. Drop between two gates to squeeze in, on a gate to replace it, drag a gate off to remove it. The grey blocks at the end measure the qubits into the classical bits c.' },
  { sel: '#controls', title: 'Controls',
    text: 'Start round releases the next notes (Enter). Drop now makes falling notes come down fast (Space). Switch on auto-start for a continuous game.' },
  { sel: '#infoBtn', title: 'Gate info',
    text: 'Open this any time for picture explanations of every gate and of measurement.' },
  { sel: '#hintCard', title: 'Level tip',
    text: 'A tip for the current level. Fail a level three times and a hint button with the answer appears.' },
  { sel: '#navRight', title: 'Score and levels',
    text: 'Your score, and the level picker with infinite mode. "How to play" replays this tour.' },
];
let tourIdx = -1;

function startTour() { tourIdx = 0; $('tour').classList.remove('d-none'); showTourStep(); }
function endTour() { tourIdx = -1; $('tour').classList.add('d-none'); audio(); }
function tourOpen() { return tourIdx >= 0; }

function showTourStep() {
  const st = TOUR[tourIdx];
  $('tourStep').textContent = `${tourIdx + 1} / ${TOUR.length}`;
  $('tourTitle').textContent = st.title;
  $('tourText').textContent = st.text;
  $('tourBack').disabled = tourIdx === 0;
  $('tourNext').textContent = tourIdx === TOUR.length - 1 ? "Let's play" : 'Next';
  positionTour();
}

function positionTour() {
  if (!tourOpen()) return;
  const st = TOUR[tourIdx], spot = $('tourSpot'), card = $('tourCard');
  const W = innerWidth, Hh = innerHeight, pad = 6, gap = 14;
  const cw = card.offsetWidth, ch = card.offsetHeight;
  const el = st.sel && document.querySelector(st.sel);
  if (!el) { // centred welcome card, no highlight
    Object.assign(spot.style, { left: W / 2 + 'px', top: Hh / 2 + 'px', width: '0px', height: '0px' });
    Object.assign(card.style, { left: (W - cw) / 2 + 'px', top: (Hh - ch) / 2 + 'px' });
    return;
  }
  const r = el.getBoundingClientRect();
  const box = { left: r.left - pad, top: r.top - pad, width: r.width + pad * 2, height: r.height + pad * 2 };
  Object.assign(spot.style, { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' });
  // put the card on the side with the most room: right, left, below, above
  let x, y;
  if (W - (box.left + box.width) >= cw + gap) { x = box.left + box.width + gap; y = box.top; }
  else if (box.left >= cw + gap) { x = box.left - cw - gap; y = box.top; }
  else if (Hh - (box.top + box.height) >= ch + gap) { x = box.left; y = box.top + box.height + gap; }
  else { x = box.left; y = box.top - ch - gap; }
  x = Math.min(Math.max(8, x), W - cw - 8); y = Math.min(Math.max(8, y), Hh - ch - 8);
  Object.assign(card.style, { left: x + 'px', top: y + 'px' });
}

$('tourNext').onclick = () => { if (tourIdx >= TOUR.length - 1) endTour(); else { tourIdx++; showTourStep(); } };
$('tourBack').onclick = () => { if (tourIdx > 0) { tourIdx--; showTourStep(); } };
$('tourSkip').onclick = endTour;
$('tourBtn').onclick = startTour;
document.addEventListener('keydown', e => {
  if (!tourOpen()) return;
  if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); $('tourNext').click(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); $('tourBack').click(); }
  else if (e.key === 'Escape') endTour();
}, true);
window.addEventListener('resize', positionTour);
startTour();   // the walkthrough opens on load
requestAnimationFrame(tick);

// expose for tests
window.__qpt = { Sim, LEVELS, LABELS };
