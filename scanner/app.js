/* Escáner de cartas de Magic — Morador3/mtg-data
 * Reconoce la carta por la huella (pHash) de su ilustración y, si hace falta,
 * lee la línea inferior (código de edición y número) con OCR. Todo corre en el móvil.
 * La huella debe calcularse igual que en scripts/scanner_common.py.
 */
{
const $ = id => document.getElementById(id);
const CARD_RATIO = 63 / 88;
const STORE = 'escaner.lista.v1';
const PREFS = 'escaner.prefs.v1';

// ---------- datos ----------
let DB = null;          // {sets, cards}
let HASH = null;        // Uint32Array [lo,hi,...]
let byHash = new Map(); // índice de huella -> [índices de carta]
let bySetCn = new Map();// "set|cn" -> índice de carta
let byName = new Map(); // nombre normalizado -> [índices de carta]

const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const eur = v => v == null ? '—' : v.toLocaleString('es-ES', {style: 'currency', currency: 'EUR'});
const img = (id, size = 'small') => `https://cards.scryfall.io/${size}/front/${id[0]}/${id[1]}/${id}.jpg`;

async function fetchProgress(url, part, parts) {
  const r = await fetch(url, {cache: 'no-cache'});
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const total = +r.headers.get('Content-Length') || 0;
  const reader = r.body.getReader();
  const chunks = []; let got = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length;
    $('loadTxt').textContent = `Cargando la base de cartas… ${(got / 1e6).toFixed(1)} MB`;
    if (total) $('loadBar').style.width = ((part + got / total) / parts * 100) + '%';
  }
  const buf = new Uint8Array(got); let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  return buf;
}

async function loadData() {
  const cardsBuf = await fetchProgress('data/cards.json', 0, 2);
  DB = JSON.parse(new TextDecoder().decode(cardsBuf));
  const hb = await fetchProgress('data/hashes.bin', 1, 2);
  HASH = new Uint32Array(hb.buffer, 0, hb.length >> 2);
  DB.cards.forEach((c, i) => {
    if (c[5] >= 0) { const a = byHash.get(c[5]); a ? a.push(i) : byHash.set(c[5], [i]); }
    bySetCn.set(c[2] + '|' + c[3].toLowerCase(), i);
    const k = norm(c[1]); const a = byName.get(k); a ? a.push(i) : byName.set(k, [i]);
    if (c[11]) { const ke = norm(c[11]); if (ke !== k) { const e = byName.get(ke); e ? e.push(i) : byName.set(ke, [i]); } }
    if (c[1].includes(' // ')) for (const f of c[1].split(' // ')) {
      const kf = norm(f); const b = byName.get(kf); b ? b.push(i) : byName.set(kf, [i]);
    }
  });
  $('loadBar').style.width = '100%';
}

// ---------- huella perceptual (igual que scanner_common.py) ----------
const N = 32, S = 256;
const COS = new Float64Array(8 * N);
for (let k = 0; k < 8; k++) for (let n = 0; n < N; n++) COS[k * N + n] = Math.cos(Math.PI * (2 * n + 1) * k / (2 * N));
const work = document.createElement('canvas'); work.width = work.height = S;
const wctx = work.getContext('2d', {willReadFrequently: true});
wctx.imageSmoothingEnabled = true; wctx.imageSmoothingQuality = 'high';

function phash(src, sx, sy, sw, sh) {
  wctx.drawImage(src, sx, sy, sw, sh, 0, 0, S, S);
  const d = wctx.getImageData(0, 0, S, S).data;
  const small = new Float64Array(N * N);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const p = (y * S + x) * 4;
    small[(y >> 3) * N + (x >> 3)] += 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  }
  for (let i = 0; i < N * N; i++) small[i] /= 64;
  const t = new Float64Array(8 * N); // COS[0:8] · small
  for (let k = 0; k < 8; k++) for (let n = 0; n < N; n++) {
    let s = 0; for (let m = 0; m < N; m++) s += COS[k * N + m] * small[m * N + n];
    t[k * N + n] = s;
  }
  const co = [];
  for (let k = 0; k < 8; k++) for (let l = 0; l < 8; l++) {
    let s = 0; for (let n = 0; n < N; n++) s += t[k * N + n] * COS[l * N + n];
    co.push(s);
  }
  co.shift();
  const med = [...co].sort((a, b) => a - b)[31];
  let lo = 0, hi = 0;
  co.forEach((v, i) => { if (v > med) { if (i < 32) lo |= 1 << i; else hi |= 1 << (i - 32); } });
  return [lo >>> 0, hi >>> 0];
}
const pop = x => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24; };

// Zonas de la ilustración (fracciones de la carta) por tipo de marco
const ART_BOXES = [
  [0.075, 0.105, 0.925, 0.555], // marco moderno (2003 en adelante)
  [0.110, 0.095, 0.890, 0.490], // marco antiguo (1993-2002)
];
function artMatches(card) {
  const W = card.width, H = card.height;
  const best = new Map(); // índice de huella -> distancia
  const n = HASH.length >> 1;
  for (const [x0, y0, x1, y1] of ART_BOXES)
    for (const sc of [0.97, 1, 1.03]) for (const dx of [-0.015, 0, 0.015]) for (const dy of [-0.015, 0, 0.015]) {
      const cx = (x0 + x1) / 2 + dx, cy = (y0 + y1) / 2 + dy, w = (x1 - x0) * sc, h = (y1 - y0) * sc;
      const [lo, hi] = phash(card, (cx - w / 2) * W, (cy - h / 2) * H, w * W, h * H);
      for (let i = 0; i < n; i++) {
        const dd = pop(lo ^ HASH[2 * i]) + pop(hi ^ HASH[2 * i + 1]);
        if (dd <= 22) { const o = best.get(i); if (o === undefined || dd < o) best.set(i, dd); }
      }
    }
  return [...best].sort((a, b) => a[1] - b[1]).slice(0, 6);
}

// ---------- OCR de la línea inferior ----------
let ocrWorker = null;
async function ocr(card, x0, y0, x1, y1, whitelist) {
  if (!window.Tesseract) return '';
  if (!ocrWorker) {
    setStatus('Preparando el lector de texto (solo la primera vez)…');
    ocrWorker = await Tesseract.createWorker('eng');
  }
  await ocrWorker.setParameters({tessedit_char_whitelist: whitelist || '', tessedit_pageseg_mode: '7'});
  const W = card.width, H = card.height, sw = (x1 - x0) * W, sh = (y1 - y0) * H;
  const c = document.createElement('canvas'); c.width = sw * 3; c.height = sh * 3;
  const x = c.getContext('2d'); x.filter = 'grayscale(1) contrast(1.6)';
  x.drawImage(card, x0 * W, y0 * H, sw, sh, 0, 0, c.width, c.height);
  const {data} = await ocrWorker.recognize(c);
  return data.text || '';
}
const LANGS = {EN: 'en', ES: 'es', DE: 'de', FR: 'fr', IT: 'it', PT: 'pt', JP: 'ja', JA: 'ja', RU: 'ru', KO: 'ko', CS: 'zhs', CT: 'zht'};
async function readFooter(card) {
  const t = (await ocr(card, 0.03, 0.915, 0.62, 0.985, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/•*.- ')).toUpperCase();
  const out = {raw: t};
  const lang = t.match(/\b(EN|ES|DE|FR|IT|PT|JP|JA|RU|KO|CS|CT)\b/);
  if (lang) out.lang = LANGS[lang[1]];
  for (const m of t.matchAll(/\b([A-Z0-9]{3,5})\s*[•*.\-]?\s*(?:EN|ES|DE|FR|IT|PT|JP|JA|RU|KO|CS|CT)\b/g))
    if (DB.sets[m[1].toLowerCase()]) { out.set = m[1].toLowerCase(); break; }
  const tot = t.match(/\b0*(\d{1,4})\s*\/\s*0*(\d{2,4})\b/);
  if (tot) { out.cn = tot[1]; out.total = +tot[2]; }
  else { const n = t.match(/\b[CURMLSTP]?\s*0*(\d{1,4})\b/); if (n) out.cn = n[1]; }
  return out;
}
async function readName(card) {
  return (await ocr(card, 0.07, 0.04, 0.72, 0.095)).replace(/[^A-Za-zÀ-ÿ',\- ]/g, '').trim();
}
function lev(a, b) {
  const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n);
  let p = Array.from({length: n + 1}, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const q = [i];
    for (let j = 1; j <= n; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    p = q;
  }
  return p[n];
}
function nameCandidates(txt) {
  const k = norm(txt); if (k.length < 3) return [];
  if (byName.has(k)) return byName.get(k);
  let best = null, bd = 99;
  for (const name of byName.keys()) {
    if (Math.abs(name.length - k.length) > 3) continue;
    const d = lev(k, name); if (d < bd) { bd = d; best = name; }
  }
  return best && bd <= Math.max(2, k.length * 0.2) ? byName.get(best) : [];
}

// ---------- identificación ----------
function rot180(c) {
  const r = document.createElement('canvas'); r.width = c.width; r.height = c.height;
  const x = r.getContext('2d'); x.translate(c.width, c.height); x.rotate(Math.PI); x.drawImage(c, 0, 0);
  return r;
}
const isStrong = m => m.length && m[0][1] <= 13 && (m.length < 2 || m[1][1] - m[0][1] >= 4);
async function identify(card) {
  setStatus('Comparando la ilustración…');
  await new Promise(r => setTimeout(r));
  let m = artMatches(card);
  if (!isStrong(m)) { // quizá la carta ha caído del revés
    const r = rot180(card), m2 = artMatches(r);
    if (m2.length && (!m.length || m2[0][1] < m[0][1])) { m = m2; card = r; }
  }
  const strong = isStrong(m);
  let cands = strong ? byHash.get(m[0][0]) || [] : [];
  let via = 'ilustración';

  if (cands.length === 1) return {pick: cands[0], sure: true, via};

  setStatus('Leyendo la línea de abajo…');
  const f = await readFooter(card);
  if (f.set && f.cn) {
    const i = bySetCn.get(f.set + '|' + f.cn);
    if (i !== undefined) return {pick: i, sure: true, via: 'código de edición', lang: f.lang};
  }
  // posibles por ilustración (fuertes o no)
  const pool = cands.length ? cands : m.flatMap(([h]) => byHash.get(h) || []);
  if (pool.length && f.cn) {
    const hit = pool.filter(i => DB.cards[i][3].replace(/^0+/, '') === f.cn &&
      (!f.total || DB.sets[DB.cards[i][2]][1] === f.total));
    if (hit.length === 1) return {pick: hit[0], sure: true, via: 'ilustración + número', lang: f.lang};
    if (hit.length > 1) return {choices: hit, via: 'número', lang: f.lang};
  }
  if (!pool.length || !strong) {
    setStatus('Leyendo el nombre…');
    const name = await readName(card);
    let byN = nameCandidates(name);
    if (byN.length && f.cn) {
      const hit = byN.filter(i => DB.cards[i][3].replace(/^0+/, '') === f.cn && (!f.total || DB.sets[DB.cards[i][2]][1] === f.total));
      if (hit.length === 1) return {pick: hit[0], sure: true, via: 'nombre + número', lang: f.lang};
      if (hit.length) byN = hit;
    }
    if (byN.length) {
      const inPool = pool.length ? byN.filter(i => pool.includes(i)) : [];
      const list = inPool.length ? inPool : byN;
      return list.length === 1 ? {pick: list[0], sure: !!inPool.length, via: 'nombre', lang: f.lang} : {choices: list, via: 'nombre', lang: f.lang};
    }
  }
  if (pool.length === 1) return {pick: pool[0], sure: false, via, lang: f.lang};
  if (pool.length) return {choices: pool, via, lang: f.lang};
  return {none: true};
}

// =================== interfaz ===================
function safeGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('No se pudo guardar en el móvil: ' + e.message); return false; } }
const CONDS = ['NM', 'EX', 'GD', 'LP', 'PL', 'PO'], LANGS_UI = ['es', 'en', 'otro'];
const prefs = Object.assign({lang: 'es', cond: 'NM', auto: true, cont: false, sound: true, gs: 86, gx: 0, gy: 0, calDone: false, lotes: [], lote: ''}, safeGet(PREFS) || {});
const qs = {foil: false, lang: prefs.lang, cond: prefs.cond};   // interruptores rápidos de la cámara
const savePrefs = () => safeSet(PREFS, prefs);
function setStatus(t) { $('status').textContent = t; }

// ---------- cámara y captura automática ----------
const video = $('video'), guide = $('guide');
let stream = null, paused = false, busy = false, track = null, ticker = null;
let prevSample = null, steadyTicks = 0, armed = true, lastCap = null;
const smp = document.createElement('canvas'); smp.width = 24; smp.height = 34;
const sctx = smp.getContext('2d', {willReadFrequently: true});

function guideRect() {
  const vw = video.videoWidth || 1, vh = video.videoHeight || 1, el = video.getBoundingClientRect();
  const sc = Math.max(el.width / vw, el.height / vh); // object-fit: cover
  const ox = (el.width - vw * sc) / 2, oy = (el.height - vh * sc) / 2;
  // el marco vive en la zona libre entre la barra de arriba y los controles de abajo
  const top = 64, bottom = 270, avail = Math.max(120, el.height - top - bottom);
  const size = (prefs.gs || 86) / 100;
  let gh = Math.min(avail * size, el.height * 0.96), gw = gh * CARD_RATIO;
  if (gw > el.width * 0.96) { gw = el.width * 0.96; gh = gw / CARD_RATIO; }
  const gx = (el.width - gw) / 2 + (prefs.gx || 0) / 100 * el.width;
  const gy = top + (avail - gh) / 2 + (prefs.gy || 0) / 100 * el.height;
  Object.assign(guide.style, {left: gx + 'px', top: gy + 'px', width: gw + 'px', height: gh + 'px'});
  return {sx: (gx - ox) / sc, sy: (gy - oy) / sc, sw: gw / sc, sh: gh / sc};
}
function sample() {
  const r = guideRect();
  sctx.drawImage(video, r.sx, r.sy, r.sw, r.sh, 0, 0, smp.width, smp.height);
  const d = sctx.getImageData(0, 0, smp.width, smp.height).data, g = new Float32Array(d.length / 4);
  let mean = 0;
  for (let i = 0; i < g.length; i++) { g[i] = (d[4 * i] + d[4 * i + 1] + d[4 * i + 2]) / 3; mean += g[i]; }
  mean /= g.length; let v = 0; for (const x of g) v += (x - mean) ** 2;
  return {g, sd: Math.sqrt(v / g.length)};
}
function diff(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; }

function tick() {
  if (!stream || paused || busy || video.readyState < 2 || !$('cal').classList.contains('hidden') || view !== 'scan' || sheetOpen) return;
  const s = sample();
  const motion = prevSample ? diff(s.g, prevSample.g) : 99;
  prevSample = s;
  if (s.sd < 18 || motion > 22) { armed = true; steadyTicks = 0; guide.className = 'guide'; setStatus(s.sd < 18 ? 'Pon una carta dentro del marco' : 'Quieta…'); return; }
  if (!armed) { guide.className = 'guide'; return; }
  steadyTicks = motion < 5 ? steadyTicks + 1 : 0;
  guide.className = steadyTicks ? 'guide steady' : 'guide';
  if (steadyTicks >= 5) {
    // misma carta que la última captura (una sombra o un temblor la ha "movido"): no repetir
    if (lastCap && diff(s.g, lastCap) < 6) { armed = false; steadyTicks = 0; guide.className = 'guide'; return; }
    lastCap = s.g; capture();
  }
}

async function capture() {
  if (busy || !stream) return;
  busy = true; armed = false; steadyTicks = 0;
  const r = guideRect();
  const card = document.createElement('canvas');
  card.height = Math.min(1000, Math.round(r.sh)); card.width = Math.round(card.height * CARD_RATIO);
  card.getContext('2d').drawImage(video, r.sx, r.sy, r.sw, r.sh, 0, 0, card.width, card.height);
  guide.className = 'guide hit';
  try { handleResult(await identify(card), card); }
  catch (e) { console.error(e); setStatus('Error al reconocer: ' + e.message); }
  busy = false;
}

async function startCam() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1440}}, audio: false});
  } catch (e) { $('start').querySelector('p').textContent = 'No se pudo abrir la cámara: ' + e.message + '. Revisa el permiso de cámara del navegador.'; return; }
  video.srcObject = stream; await video.play();
  track = stream.getVideoTracks()[0];
  const caps = track.getCapabilities?.() || {};
  if (caps.torch) $('btnTorch').classList.remove('hidden');
  $('start').classList.add('hidden');
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {}
  keepAwake();
  guideRect(); setStatus('Pon una carta dentro del marco');
  ticker = ticker || setInterval(tick, 120);
  if (!prefs.calDone) openCal(true);
}

// tocar la imagen para enfocar
$('vScan').addEventListener('click', async e => {
  if (!stream || e.target !== video && e.target !== guide && e.target.id !== 'vScan') return;
  const r = video.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
  const f = document.createElement('div'); f.className = 'focus'; f.style.left = e.clientX - r.left + 'px'; f.style.top = e.clientY - r.top + 'px';
  $('vScan').append(f); setTimeout(() => f.remove(), 800);
  try { await track.applyConstraints({advanced: [{pointsOfInterest: [{x, y}], focusMode: 'single-shot'}]}); }
  catch (err) { try { await track.applyConstraints({advanced: [{focusMode: 'continuous'}]}); } catch (e2) {} }
});

// pantalla encendida y avisos sonoros
let audio = null, wake = null;
async function keepAwake() { try { wake = await navigator.wakeLock?.request('screen'); } catch (e) {} }
document.addEventListener('visibilitychange', () => { if (stream && document.visibilityState === 'visible') keepAwake(); });
function beep(kind) {
  try { navigator.vibrate?.(kind === 'ok' ? 40 : [60, 60, 60]); } catch (e) {}
  if (!audio || !prefs.sound) return;
  const tones = {ok: [[880, 0, .09]], warn: [[660, 0, .09], [660, .15, .09]], bad: [[220, 0, .3]]}[kind];
  for (const [f, at, dur] of tones) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = f; g.gain.value = .25; o.connect(g); g.connect(audio.destination);
    o.start(audio.currentTime + at); o.stop(audio.currentTime + at + dur);
  }
}

// ---------- calibración guiada ----------
const calIds = {calSize: 'gs', calX: 'gx', calY: 'gy'};
for (const [id, key] of Object.entries(calIds)) {
  $(id).value = prefs[key];
  $(id).addEventListener('input', () => { prefs[key] = +$(id).value; savePrefs(); calInfo(); if (stream) guideRect(); });
}
function calInfo() { $('calInfo').textContent = `Tamaño ${prefs.gs} % · horizontal ${prefs.gx} · vertical ${prefs.gy}`; }
function openCal(first) {
  $('calT').textContent = first ? 'Primero, ajusta el marco' : 'Calibrar el marco';
  $('calP').textContent = first ? 'Pon el móvil en su sitio (o en tu soporte) con una carta debajo. Mueve los controles hasta que el marco coincida con el borde de la carta. Solo hay que hacerlo una vez.' : 'Mueve los controles hasta que el marco coincida con el borde de la carta.';
  $('cal').classList.remove('hidden'); show('scan');
}
$('calOk').onclick = () => { $('cal').classList.add('hidden'); prefs.calDone = true; savePrefs(); toast('Marco guardado'); };
$('calReset').onclick = () => { Object.assign(prefs, {gs: 86, gx: 0, gy: 0}); for (const [id, key] of Object.entries(calIds)) $(id).value = prefs[key]; savePrefs(); calInfo(); if (stream) guideRect(); };
$('btnCal').onclick = () => { if (!stream) startCam().then(() => openCal(false)); else openCal(false); };
calInfo();

// ---------- interruptores rápidos ----------
const langTxt = l => l === 'otro' ? 'Otro' : l.toUpperCase();
function renderQuick() {
  $('qFoil').setAttribute('aria-pressed', qs.foil); $('qLang').textContent = langTxt(qs.lang); $('qCond').textContent = qs.cond;
  $('modeTxt').textContent = prefs.cont ? 'Manos libres' : 'Auto';
  $('btnShot').classList.toggle('auto', prefs.cont);
  $('loteName').textContent = prefs.lote || 'Sin lote';
}
$('qFoil').onclick = () => { qs.foil = !qs.foil; renderQuick(); };
$('qLang').onclick = () => { qs.lang = LANGS_UI[(LANGS_UI.indexOf(qs.lang) + 1) % LANGS_UI.length]; renderQuick(); };
$('qCond').onclick = () => { qs.cond = CONDS[(CONDS.indexOf(qs.cond) + 1) % CONDS.length]; renderQuick(); };
$('btnPause').onclick = () => { paused = !paused; $('btnPause').setAttribute('aria-pressed', paused); setStatus(paused ? 'En pausa' : 'Pon una carta dentro del marco'); };
let torchOn = false;
$('btnTorch').onclick = async () => { torchOn = !torchOn; try { await track.applyConstraints({advanced: [{torch: torchOn}]}); $('btnTorch').setAttribute('aria-pressed', torchOn); } catch (e) { toast('Esta cámara no deja encender la luz'); } };
$('btnShot').onclick = () => { if (!stream) return startCam(); armed = true; lastCap = null; capture(); };
$('btnStart').onclick = startCam;
$('btnUndo').onclick = () => {
  const it = [...items].sort((a, b) => b.t - a.t)[0];
  if (!it) return toast('No hay nada que deshacer');
  const c = cardInfo(it.i); removeItem(it.k); renderAll(); toast(`Quitada: ${dn(c, it.lang)}`);
};
addEventListener('resize', () => stream && guideRect());

// ---------- datos de carta ----------
const UNKNOWN = {id: null, name: '(sin reconocer)', nameEs: null, set: '', setName: '', cn: '', eur: null, eurFoil: null, rarity: '', cm: null, fin: 'n', year: '', icon: ''};
function cardInfo(i) {
  if (i === undefined || i === null || !DB.cards[i]) return UNKNOWN;
  const c = DB.cards[i], s = DB.sets[c[2]] || [c[2]];
  return {id: c[0], name: c[1], nameEs: c[11], set: c[2], setName: s[0], cn: c[3], eur: c[6], eurFoil: c[7], rarity: c[8], cm: c[9], fin: c[10], year: (s[2] || '').slice(0, 4), icon: s[3]};
}
const dn = (c, lang) => (lang === 'es' && c.nameEs) || c.name;
const icon = c => c.icon ? `<img class="si" src="${esc(c.icon)}" alt="">` : '';
function unitPrice(it) { const c = cardInfo(it.i); return it.foil ? (c.eurFoil ?? c.eur) : (c.eur ?? c.eurFoil); }
const pickLang = res => res && res.lang ? (['es', 'en'].includes(res.lang) ? res.lang : 'otro') : qs.lang;
function thumb(card) {
  const t = document.createElement('canvas'); t.width = 150; t.height = Math.round(150 / CARD_RATIO);
  t.getContext('2d').drawImage(card, 0, 0, t.width, t.height);
  return t.toDataURL('image/jpeg', 0.6);
}
const picOf = it => { const c = cardInfo(it.i); return c.id ? img(c.id) : (it.th || ''); };

// ---------- lista ----------
let items = safeGet(STORE) || []; // {k, id|null, i?, qty, foil, lang, cond, lote, t, rev?, alts?, th?, sent?}
function save() { safeSet(STORE, items.map(({i, alts, ...r}) => alts ? {...r, alts: alts.map(a => DB.cards[a]?.[0]).filter(Boolean)} : r)); }
function relink() {
  const byId = new Map(DB.cards.map((c, i) => [c[0], i]));
  items = items.filter(x => {
    if (x.alts) x.alts = x.alts.map(a => typeof a === 'string' ? byId.get(a) : a).filter(a => a !== undefined);
    if (x.id === null) return true;
    return (x.i = byId.get(x.id)) !== undefined;
  });
}
const newKey = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function addItem(i, lang, review) {
  const c = DB.cards[i];
  const foil = qs.foil || c[10] === 'f' || c[10] === 'e';
  const cond = qs.cond, lote = prefs.lote || '';
  let it = !review && items.find(x => x.id === c[0] && !x.rev && !x.sent && x.foil === foil && x.lang === lang && x.cond === cond && (x.lote || '') === lote);
  if (it) { it.qty++; it.t = Date.now(); }
  else { it = {k: newKey(), id: c[0], i, qty: 1, foil, lang, cond, lote, t: Date.now()}; if (review) Object.assign(it, {rev: true}, review); items.push(it); }
  save(); return it;
}
function addUnknown(card) {
  const it = {k: newKey(), id: null, qty: 1, foil: qs.foil, lang: qs.lang, cond: qs.cond, lote: prefs.lote || '', t: Date.now(), rev: true, alts: [], th: thumb(card)};
  items.push(it); save(); return it;
}
function removeItem(k) { const it = items.find(x => x.k === k); if (!it) return; if (it.qty > 1) it.qty--; else items = items.filter(x => x !== it); save(); }
function sameName(i) { return byName.get(norm(DB.cards[i][1])) || [i]; }

// ---------- resultado del reconocimiento ----------
let lastAddedK = null;
function handleResult(res, card) {
  if (prefs.cont) { // manos libres: nunca se para a preguntar
    if (res.none) { addUnknown(card); setStatus('Sin reconocer · guardada para revisar'); beep('bad'); renderAll(true); return; }
    const alts = res.choices || [res.pick], sure = !res.choices && res.sure;
    const it = addItem(alts[0], pickLang(res), sure ? null : {alts: [...new Set(alts)].slice(0, 24), th: thumb(card)});
    added(it, res); beep(sure ? 'ok' : 'warn'); return;
  }
  if (res.none) { setStatus('No la reconozco: prueba con más luz o búscala'); beep('bad'); openSearch(null, thumb(card)); return; }
  if (res.choices) { beep('warn'); openChoices(res.choices, `Hay ${res.choices.length} versiones posibles. Elige la tuya:`, {res, photo: thumb(card)}); return; }
  if (res.sure || !prefs.auto) { added(addItem(res.pick, pickLang(res)), res); beep('ok'); }
  else { beep('warn'); openChoices([res.pick], 'No estoy del todo seguro. ¿Es esta?', {res, photo: thumb(card)}); }
}
function added(it, res) {
  const c = cardInfo(it.i);
  lastAddedK = it.k;
  setStatus(`${dn(c, it.lang)}${it.rev ? ' · revisar' : ''} · ${eur(unitPrice(it))}`);
  renderAll(true);
}

// ---------- hoja inferior ----------
let sheetOpen = false, sheetClose = null;
function openSheet(html, onClose) {
  $('sheetBody').innerHTML = `<button class="ib ghost" id="sheetX" aria-label="Cerrar" style="position:absolute;top:6px;right:8px;font-size:22px">×</button>` + html; $('sheetX').onclick = closeSheet; $('sheet').classList.add('on'); $('veil').classList.add('on'); sheetOpen = true; sheetClose = onClose || null;
  $('sheetBody').scrollTop = 0;
}
function closeSheet() { $('sheet').classList.remove('on'); $('veil').classList.remove('on'); sheetOpen = false; const f = sheetClose; sheetClose = null; f?.(); }
$('veil').onclick = closeSheet;
// arrastrar la hoja hacia abajo para cerrarla
{ let y0 = null; const g = $('sheet').querySelector('.grab');
  $('sheet').addEventListener('touchstart', e => { if (e.target === g || $('sheetBody').scrollTop <= 0) y0 = e.touches[0].clientY; }, {passive: true});
  $('sheet').addEventListener('touchmove', e => { if (y0 == null) return; const d = e.touches[0].clientY - y0; if (d > 0) $('sheet').style.transform = `translateY(${d}px)`; }, {passive: true});
  $('sheet').addEventListener('touchend', e => { if (y0 == null) return; const d = (e.changedTouches[0].clientY - y0); $('sheet').style.transform = ''; y0 = null; if (d > 90) closeSheet(); }); }

function choiceHTML(list) {
  return list.slice(0, 60).map(i => { const c = cardInfo(i); return `<button data-i="${i}">
    <img loading="lazy" src="${img(c.id)}" alt=""><b>${icon(c)}${esc(c.setName)}</b><span>${esc(c.set.toUpperCase())} #${esc(c.cn)} · ${esc(c.year)}</span><span>${eur(c.eur ?? c.eurFoil)}</span></button>`; }).join('');
}
// elegir versión: para una carta nueva (res) o para corregir una de la lista (fix)
function openChoices(list, msg, {res, photo, fix} = {}) {
  list = [...new Set(list)].sort((a, b) => (cardInfo(a).year || '').localeCompare(cardInfo(b).year || ''));
  openSheet(`${photo ? `<img src="${photo}" alt="" style="width:96px;border-radius:6px;display:block;margin-bottom:8px">` : ''}
    <h2 style="font-size:20px">${esc(msg)}</h2>
    <div class="choices" id="ch" style="margin-top:12px">${choiceHTML(list)}</div>
    <div class="acts" style="margin-top:12px">${list.length ? '<button id="chAll">Todas las versiones</button>' : ''}</div>
    <div class="search"><input id="q" placeholder="Buscar por nombre (español o inglés)" autocomplete="off"><button id="btnQ">Buscar</button></div>
    <div class="choices" id="qres"></div>`);
  const pickIt = i => {
    if (fix) { const it = fix; const c = DB.cards[i]; it.id = c[0]; it.i = i; delete it.rev; delete it.alts; delete it.th; if (c[10] === 'f' || c[10] === 'e') it.foil = true; save(); closeSheet(); renderAll(); toast(`${dn(cardInfo(i), it.lang)} corregida`); return; }
    closeSheet(); added(addItem(i, pickLang(res)), res || {via: 'elección manual'}); beep('ok');
  };
  $('ch').onclick = e => { const b = e.target.closest('button[data-i]'); if (b) pickIt(+b.dataset.i); };
  $('qres').onclick = e => { const b = e.target.closest('button[data-i]'); if (b) pickIt(+b.dataset.i); };
  $('chAll')?.addEventListener('click', () => { $('ch').innerHTML = choiceHTML([...new Set(sameName(list[0]))].sort((a, b) => (cardInfo(a).year || '').localeCompare(cardInfo(b).year || ''))); });
  const doQ = () => {
    const k = norm($('q').value); if (k.length < 2) return;
    let hits = byName.get(k);
    if (!hits) { hits = []; for (const [n, a] of byName) if (n.includes(k)) { hits.push(...a); if (hits.length > 120) break; } }
    hits = [...new Set(hits)].sort((a, b) => (cardInfo(a).year || '').localeCompare(cardInfo(b).year || ''));
    $('qres').innerHTML = hits.length ? choiceHTML(hits) : '<p class="note">Sin resultados.</p>';
  };
  $('btnQ').onclick = doQ; $('q').addEventListener('keydown', e => { if (e.key === 'Enter') doQ(); });
  if (!list.length) setTimeout(() => $('q').focus(), 300);
}
const openSearch = (fix, photo) => openChoices([], fix ? 'No se reconoció. Búscala por nombre:' : 'No la reconozco. Búscala por nombre:', {fix, photo});

// ficha de una carta de la lista: cantidad, foil, idioma, estado, lote, versión, borrar
function openItem(k) {
  const it = items.find(x => x.k === k); if (!it) return;
  const c = cardInfo(it.i);
  const segs = (id, opts, cur) => `<div class="seg" id="${id}">${opts.map(([v, t]) => `<button data-v="${esc(v)}" aria-pressed="${v === cur}">${esc(t)}</button>`).join('')}</div>`;
  openSheet(`<div class="det"><img src="${esc(picOf(it))}" alt="">
      <div><h2>${esc(dn(c, it.lang))}</h2><div class="m">${c.id ? `${icon(c)}${esc(c.setName)} · #${esc(c.cn)} · ${esc(c.year)}` : 'Sin reconocer'}</div>
      <div class="p" id="iP">${eur(unitPrice(it))}</div>${it.rev ? '<p class="note" style="color:var(--warn)">Por revisar: confirma la versión.</p>' : ''}${it.sent ? '<p class="note">Ya enviada al constructor.</p>' : ''}</div></div>
    <div class="fields">
      <div>Cantidad<div class="step"><button id="iM">−</button><b id="iQ">${it.qty}</b><button id="iPl">+</button></div></div>
      <div>Foil${segs('iF', [['0', 'No'], ['1', '✦ Sí']], it.foil ? '1' : '0')}</div>
      <div>Idioma${segs('iL', LANGS_UI.map(l => [l, langTxt(l)]), it.lang)}</div>
      <div>Estado<select id="iC">${CONDS.map(x => `<option${x === it.cond ? ' selected' : ''}>${x}</option>`).join('')}</select></div>
      <div style="grid-column:1/-1">Lote<select id="iLo"><option value="">Sin lote</option>${prefs.lotes.map(l => `<option${l === it.lote ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
    </div>
    <div class="acts"><button class="pri" id="iVer">${it.rev ? 'Confirmar versión' : 'Cambiar versión'}</button><span class="sp"></span><button id="iDel" style="color:var(--bad)">Borrar</button></div>`, () => renderAll());
  const upd = () => { save(); $('iQ').textContent = it.qty; $('iP').textContent = eur(unitPrice(it)); };
  $('iM').onclick = () => { if (it.qty > 1) { it.qty--; upd(); } };
  $('iPl').onclick = () => { it.qty++; upd(); };
  const seg = (id, fn) => $(id).onclick = e => { const b = e.target.closest('button'); if (!b) return; $(id).querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); fn(b.dataset.v); upd(); };
  seg('iF', v => it.foil = v === '1'); seg('iL', v => it.lang = v);
  $('iC').onchange = () => { it.cond = $('iC').value; save(); };
  $('iLo').onchange = () => { it.lote = $('iLo').value; save(); };
  $('iVer').onclick = () => { const alts = it.alts && it.alts.length ? it.alts : (it.i !== undefined ? sameName(it.i) : []); closeSheet(); if (alts.length) openChoices(alts, it.rev ? '¿Cuál es la tuya?' : 'Elige la versión correcta:', {fix: it, photo: it.th}); else openSearch(it, it.th); };
  $('iDel').onclick = () => { const bk = [...items]; items = items.filter(x => x !== it); save(); closeSheet(); renderAll(); toast('Borrada', () => { items = bk; save(); renderAll(); }); };
}

// ---------- tira de últimas cartas (deslizar hacia arriba para borrar; de lado se desplaza la tira) ----------
function renderStrip(anim) {
  const last = [...items].sort((a, b) => b.t - a.t).slice(0, 12);
  $('strip').innerHTML = last.map((it, n) => { const c = cardInfo(it.i);
    return `<button class="sc${it.rev ? ' rev' : ''}${anim && n === 0 ? ' new' : ''}" data-k="${esc(it.k)}">${it.rev ? '<span class="tg">revisar</span>' : ''}<img src="${esc(picOf(it))}" alt="">
      <span><span class="n">${it.qty > 1 ? it.qty + '× ' : ''}${esc(dn(c, it.lang))}</span><span class="m">${c.id ? icon(c) + esc(c.set.toUpperCase()) + ' #' + esc(c.cn) : 'sin reconocer'}${it.foil ? ' · ✦' : ''}</span><span class="p">${eur(unitPrice(it))}</span></span></button>`; }).join('');
}
{ let sy = null, sx0 = null, el = null, moved = false;
  $('strip').addEventListener('pointerdown', e => { el = e.target.closest('.sc'); sy = e.clientY; sx0 = e.clientX; moved = false; });
  $('strip').addEventListener('pointermove', e => { if (!el || sy == null) return; const d = e.clientY - sy; if (Math.abs(e.clientX - sx0) > 14 && !moved) { el = null; return; } if (d < -12) { moved = true; el.style.transform = `translateY(${d}px)`; el.style.opacity = Math.max(.2, 1 + d / 120); } });
  const end = e => { if (!el) return; const d = e.clientY - sy, k = el.dataset.k;
    if (moved && d < -60) { const bk = [...items]; items = items.filter(x => x.k !== k); save(); renderAll(); toast('Borrada', () => { items = bk; save(); renderAll(); }); }
    else { el.style.transform = ''; el.style.opacity = ''; if (!moved) openItem(k); }
    el = null; sx = null; };
  $('strip').addEventListener('pointerup', end); $('strip').addEventListener('pointercancel', () => { if (el) { el.style.transform = ''; el.style.opacity = ''; } el = null; }); }

// ---------- vista Lista ----------
const LF = {rev: false, new: false}; let selMode = false; const selected = new Set();
function renderList() {
  const q = norm($('lq').value || ''), grp = $('lgroup').value, sort = $('lsort').value, lo = $('lLote').value;
  const all = items.map(it => ({it, c: cardInfo(it.i), p: unitPrice(it)}));
  const nRev = all.filter(r => r.it.rev).length; $('revN').textContent = nRev ? `(${nRev})` : '';
  let rows = all.filter(r => (!LF.rev || r.it.rev) && (!LF.new || !r.it.sent) && (!lo || (r.it.lote || '') === (lo === '__none' ? '' : lo))
    && (!q || norm(`${r.c.name} ${r.c.nameEs || ''} ${r.c.setName} ${r.c.set}`).includes(q)));
  rows.sort(sort === 'eur' ? (a, b) => (b.p || 0) - (a.p || 0) : sort === 'name' ? (a, b) => dn(a.c, a.it.lang).localeCompare(dn(b.c, b.it.lang)) : (a, b) => b.it.t - a.it.t);
  const tot = rows.reduce((s, r) => s + (r.p || 0) * r.it.qty, 0), n = rows.reduce((s, r) => s + r.it.qty, 0);
  $('total').textContent = eur(tot);
  $('sumTxt').textContent = `${n} cartas${rows.length !== all.length ? ` (de ${all.reduce((s, r) => s + r.it.qty, 0)})` : ''}`;
  const keyOf = r => grp === 'set' ? (r.c.id ? `${r.c.setName}` : 'Sin reconocer') : grp === 'lote' ? (r.it.lote || 'Sin lote') : grp === 'eur' ? ((r.p || 0) >= 5 ? 'Más de 5 €' : (r.p || 0) >= 1 ? 'De 1 a 5 €' : 'Menos de 1 €') : '';
  const groups = new Map(); for (const r of rows) { const k = keyOf(r); (groups.get(k) || groups.set(k, []).get(k)).push(r); }
  if (grp === 'eur') { const o = ['Más de 5 €', 'De 1 a 5 €', 'Menos de 1 €']; [...groups.keys()].sort((a, b) => o.indexOf(a) - o.indexOf(b)).forEach(k => { const v = groups.get(k); groups.delete(k); groups.set(k, v); }); }
  const rowH = ({it, c, p}) => `<div class="row${it.sent ? ' sent' : it.rev ? ' rev' : ''}" data-k="${esc(it.k)}">
    <input type="checkbox" class="ck" ${selected.has(it.k) ? 'checked' : ''} aria-label="Seleccionar">
    <img loading="lazy" src="${esc(picOf(it))}" alt="">
    <div><div class="n">${esc(dn(c, it.lang))}</div>
      <div class="m">${it.sent ? '<b style="color:var(--ok)">Enviada</b> · ' : ''}${it.rev ? '<b style="color:var(--warn)">Revisar</b> · ' : ''}${c.id ? icon(c) + esc(c.set.toUpperCase()) + ' #' + esc(c.cn) + ' · ' : ''}${esc(langTxt(it.lang))} · ${esc(it.cond)}${it.foil ? ' · ✦' : ''}${it.lote && grp !== 'lote' ? ' · 📦 ' + esc(it.lote) : ''}</div></div>
    <div class="r"><span class="p">${eur((p || 0) * it.qty)}</span><span class="q"><button data-q="-1" aria-label="Una menos">−</button><b>${it.qty}</b><button data-q="1" aria-label="Una más">+</button></span></div></div>`;
  $('rows').classList.toggle('sel', selMode);
  $('rows').innerHTML = rows.length ? [...groups].map(([k, rs]) => (k ? `<div class="grp"><span>${esc(k)}</span><span>${rs.reduce((s, r) => s + r.it.qty, 0)} · ${eur(rs.reduce((s, r) => s + (r.p || 0) * r.it.qty, 0))}</span></div>` : '') + rs.map(rowH).join('')).join('')
    : `<p class="empty">${items.length ? 'Nada coincide con estos filtros.' : 'Aún no has escaneado ninguna carta.'}</p>`;
  $('selDel').textContent = `Borrar (${selected.size})`;
}
$('rows').addEventListener('click', e => {
  const r = e.target.closest('.row'); if (!r) return; const k = r.dataset.k, it = items.find(x => x.k === k); if (!it) return;
  const qb = e.target.closest('[data-q]');
  if (qb) { it.qty = Math.max(1, it.qty + Number(qb.dataset.q)); save(); renderAll(); return; }
  if (selMode) { selected.has(k) ? selected.delete(k) : selected.add(k); renderList(); return; }
  openItem(k);
});
$('lq').addEventListener('input', renderList); $('lgroup').onchange = renderList; $('lsort').onchange = renderList; $('lLote').onchange = renderList;
document.querySelectorAll('.lfil [data-f]').forEach(b => b.onclick = () => { LF[b.dataset.f] = !LF[b.dataset.f]; b.setAttribute('aria-pressed', LF[b.dataset.f]); renderList(); });
const setSel = on => { selMode = on; selected.clear(); $('fabMain').classList.toggle('hidden', on); $('fabSel').classList.toggle('hidden', !on); $('btnSel').textContent = on ? 'Listo' : 'Seleccionar'; renderList(); };
$('btnSel').onclick = () => setSel(!selMode);
$('selNo').onclick = () => setSel(false);
$('selAll').onclick = () => { document.querySelectorAll('#rows .row').forEach(r => selected.add(r.dataset.k)); renderList(); };
$('selDel').onclick = () => { if (!selected.size) return; const bk = [...items], n = selected.size; items = items.filter(x => !selected.has(x.k)); save(); setSel(false); renderAll(); toast(`${n} borradas`, () => { items = bk; save(); renderAll(); }); };

function csvCell(v) { v = String(v ?? ''); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function exportCsv() {
  const head = ['Cantidad', 'Nombre', 'Nombre ES', 'Edicion', 'Codigo edicion', 'Numero', 'Idioma', 'Foil', 'Estado', 'Lote', 'Precio unitario EUR', 'Precio total EUR', 'Revisar', 'Scryfall ID', 'Cardmarket ID', 'Fecha escaneo'];
  const lines = [head.join(',')];
  for (const it of items) {
    const c = cardInfo(it.i), p = unitPrice(it);
    lines.push([it.qty, c.name, c.nameEs ?? '', c.setName, c.set.toUpperCase(), c.cn, it.lang, it.foil ? 'si' : 'no', it.cond, it.lote || '',
      p ?? '', p != null ? (p * it.qty).toFixed(2) : '', it.rev ? 'si' : 'no', c.id ?? '', c.cm ?? '', new Date(it.t).toISOString()].map(csvCell).join(','));
  }
  const blob = new Blob(['\ufeff' + lines.join('\n')], {type: 'text/csv'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `cartas_${new Date().toLocaleDateString('sv')}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$('btnMore').onclick = () => {
  const ns = items.filter(x => x.sent).length;
  openSheet(`<h2 style="font-size:20px;margin-bottom:12px">Más opciones</h2><div style="display:grid;gap:8px">
    <button id="mCsv">Exportar CSV</button>
    <button id="mSent"${ns ? '' : ' disabled'}>Quitar las ya enviadas (${ns})</button>
    <button id="mRev">Revisar las dudosas una a una</button></div>`);
  $('mCsv').onclick = () => { closeSheet(); exportCsv(); };
  $('mSent').onclick = () => { closeSheet(); const bk = [...items]; items = items.filter(x => !x.sent); save(); renderAll(); toast('Quitadas las ya enviadas', () => { items = bk; save(); renderAll(); }); };
  $('mRev').onclick = () => { const it = items.find(x => x.rev); closeSheet(); if (!it) return toast('No hay nada por revisar'); setTimeout(() => openItem(it.k), 260); };
};

// ---------- copiar para el constructor de mazos ----------
$('btnSend').onclick = async () => {
  const pend = items.filter(x => !x.sent && x.id);
  const unk = items.filter(x => !x.sent && !x.id).length;
  if (!pend.length) { toast(unk ? `Hay ${unk} sin reconocer: resuélvelas antes de copiar` : 'No hay cartas nuevas que copiar'); return; }
  const data = {v: 'mtgcol1', b: 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), items: pend.map(it => {
    const c = cardInfo(it.i), p = unitPrice(it);
    return {id: c.id, n: c.name, es: c.nameEs || null, s: c.set, cn: c.cn, q: it.qty, f: !!it.foil, l: it.lang, c: it.cond, p: p ?? null, r: !!it.rev, lo: it.lote || null};
  })};
  const txt = JSON.stringify(data);
  let ok = false;
  try { await navigator.clipboard.writeText(txt); ok = true; } catch (e) {}
  if (!ok) { $('copyWrap').classList.remove('hidden'); $('copyBox').value = txt; $('copyBox').focus(); $('copyBox').select(); }
  const n = pend.reduce((s, x) => s + x.qty, 0);
  for (const it of pend) it.sent = Date.now();
  save(); renderAll();
  toast(`${ok ? 'Copiadas' : 'Listas para copiar'} ${n} cartas. Pégalas en «Mi colección» del constructor${unk ? ` · ${unk} sin reconocer no van` : ''}`,
    () => { for (const it of pend) delete it.sent; save(); renderAll(); });
};
$('copyClose').onclick = () => $('copyWrap').classList.add('hidden');

// ---------- lotes ----------
function renderLotes() {
  $('lotes').innerHTML = prefs.lotes.length ? prefs.lotes.map((l, i) => `<div><span>📦 ${esc(l)}${prefs.lote === l ? ' <b style="color:var(--acc)">· actual</b>' : ''}</span><button data-use="${i}">Usar</button><button data-del="${i}" aria-label="Borrar lote">×</button></div>`).join('') : '<p class="note">Todavía no hay lotes.</p>';
  $('lLote').innerHTML = '<option value="">Todos los lotes</option><option value="__none">Sin lote</option>' + prefs.lotes.map(l => `<option>${esc(l)}</option>`).join('');
  renderQuick();
}
$('lotes').onclick = e => {
  const u = e.target.closest('[data-use]'), d = e.target.closest('[data-del]');
  if (u) { prefs.lote = prefs.lotes[+u.dataset.use]; savePrefs(); renderLotes(); toast(`Escaneando en «${prefs.lote}»`); }
  if (d) { const l = prefs.lotes[+d.dataset.del]; prefs.lotes.splice(+d.dataset.del, 1); if (prefs.lote === l) prefs.lote = ''; savePrefs(); renderLotes(); }
};
const addLote = name => { name = name.trim(); if (!name) return; if (!prefs.lotes.includes(name)) prefs.lotes.push(name); prefs.lote = name; savePrefs(); renderLotes(); toast(`Escaneando en «${name}»`); };
$('addLote').onclick = () => { addLote($('newLote').value); $('newLote').value = ''; };
$('newLote').addEventListener('keydown', e => { if (e.key === 'Enter') $('addLote').click(); });
$('btnLote').onclick = () => {
  openSheet(`<h2 style="font-size:20px">¿En qué lote estás?</h2><p class="note">Las cartas que escanees se guardan con este lote.</p>
    <div style="display:grid;gap:8px;margin:12px 0"><button data-l="" ${!prefs.lote ? 'class="pri"' : ''}>Sin lote</button>${prefs.lotes.map(l => `<button data-l="${esc(l)}" ${prefs.lote === l ? 'class="pri"' : ''}>📦 ${esc(l)}</button>`).join('')}</div>
    <div class="search"><input id="nl" placeholder="Nuevo lote (p. ej. Caja 1)" maxlength="30"><button id="nlOk">Crear</button></div>`);
  $('sheetBody').querySelectorAll('[data-l]').forEach(b => b.onclick = () => { prefs.lote = b.dataset.l; savePrefs(); renderLotes(); closeSheet(); });
  $('nlOk').onclick = () => { addLote($('nl').value); closeSheet(); };
  $('nl').addEventListener('keydown', e => { if (e.key === 'Enter') $('nlOk').click(); });
};

// ---------- ajustes ----------
$('optCont').checked = prefs.cont; $('optAuto').checked = prefs.auto; $('optSound').checked = prefs.sound; $('defCond').value = prefs.cond;
$('optCont').onchange = () => { prefs.cont = $('optCont').checked; savePrefs(); renderQuick(); };
$('optAuto').onchange = () => { prefs.auto = $('optAuto').checked; savePrefs(); };
$('optSound').onchange = () => { prefs.sound = $('optSound').checked; savePrefs(); };
$('defCond').onchange = () => { prefs.cond = qs.cond = $('defCond').value; savePrefs(); renderQuick(); };
function renderDefLang() { $('defLang').innerHTML = LANGS_UI.map(l => `<button data-v="${l}" aria-pressed="${prefs.lang === l}">${langTxt(l)}</button>`).join(''); }
$('defLang').onclick = e => { const b = e.target.closest('button'); if (!b) return; prefs.lang = qs.lang = b.dataset.v; savePrefs(); renderDefLang(); renderQuick(); };
$('btnClear').onclick = () => {
  if (!items.length) return toast('La lista ya está vacía');
  const bk = items; items = []; save(); renderAll(); toast('Lista vaciada', () => { items = bk; save(); renderAll(); });
};
let installEv = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEv = e; $('btnInstall').classList.remove('hidden'); });
$('btnInstall').onclick = async () => { if (!installEv) return; installEv.prompt(); try { await installEv.userChoice; } catch (e) {} installEv = null; $('btnInstall').classList.add('hidden'); };

// ---------- avisos ----------
let toastT;
function toast(msg, undo) {
  document.querySelector('.toast')?.remove(); clearTimeout(toastT);
  const t = document.createElement('div'); t.className = 'toast'; const sp = document.createElement('span'); sp.textContent = msg; t.append(sp);
  if (undo) { const b = document.createElement('button'); b.textContent = 'Deshacer'; b.onclick = () => { undo(); t.remove(); }; t.append(b); }
  document.body.append(t); toastT = setTimeout(() => t.remove(), 6000);
}

// ---------- navegación ----------
let view = 'scan';
function renderAll(anim) {
  const n = items.reduce((s, x) => s + x.qty, 0), tot = items.reduce((s, x) => s + (unitPrice(x) || 0) * x.qty, 0);
  $('cN').textContent = n; $('cE').textContent = eur(tot);
  $('navN').textContent = n; $('navN').classList.toggle('hidden', !n);
  renderStrip(anim);
  if (view === 'list') renderList();
}
function show(v) {
  view = v;
  for (const [id, name] of [['vScan', 'scan'], ['vList', 'list'], ['vSet', 'set']]) $(id).classList.toggle('hidden', name !== v);
  document.querySelectorAll('#nav button').forEach(b => b.setAttribute('aria-current', b.dataset.v === v));
  if (v === 'list') renderList();
  if (v === 'scan' && stream) guideRect();
}
document.querySelectorAll('#nav button').forEach(b => b.onclick = () => { if (sheetOpen) closeSheet(); show(b.dataset.v); });

// ---------- arranque ----------
renderQuick(); renderDefLang(); renderLotes();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
loadData().then(() => {
  relink(); save();
  $('load').classList.add('hidden'); show('scan'); renderAll();
  $('dbInfo').textContent = `${DB.cards.length.toLocaleString('es-ES')} impresiones · ${(HASH.length / 2).toLocaleString('es-ES')} ilustraciones · ${new Date(DB.generated_at).toLocaleDateString('es-ES')}`;
  if (!HASH.length) toast('Aún no hay huellas de ilustración: de momento solo lee el código de abajo y el nombre.');
}).catch(e => { $('loadTxt').textContent = 'No se pudo cargar la base de cartas: ' + e.message; });
}
