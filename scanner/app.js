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
  return (await ocr(card, 0.07, 0.04, 0.72, 0.095)).replace(/[^A-Za-z',\- ]/g, '').trim();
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
async function identify(card) {
  setStatus('Comparando la ilustración…');
  await new Promise(r => setTimeout(r));
  const m = artMatches(card);
  const strong = m.length && m[0][1] <= 13 && (m.length < 2 || m[1][1] - m[0][1] >= 4);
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

// ---------- cámara y captura automática ----------
const video = $('video'), guide = $('guide');
let stream = null, paused = false, busy = false, track = null;
let prevSample = null, steadyTicks = 0, armed = true;
const smp = document.createElement('canvas'); smp.width = 24; smp.height = 34;
const sctx = smp.getContext('2d', {willReadFrequently: true});

function guideRect() {
  const vw = video.videoWidth, vh = video.videoHeight, el = video.getBoundingClientRect();
  const sc = Math.max(el.width / vw, el.height / vh); // object-fit: cover
  const ox = (el.width - vw * sc) / 2, oy = (el.height - vh * sc) / 2;
  let gh = el.height * 0.86, gw = gh * CARD_RATIO;
  if (gw > el.width * 0.86) { gw = el.width * 0.86; gh = gw / CARD_RATIO; }
  const gx = (el.width - gw) / 2, gy = (el.height - gh) / 2;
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
  if (!stream || paused || busy || video.readyState < 2) return;
  const s = sample();
  const motion = prevSample ? diff(s.g, prevSample.g) : 99;
  prevSample = s;
  if (s.sd < 18 || motion > 22) { armed = true; steadyTicks = 0; guide.className = 'guide'; if (!busy) setStatus(s.sd < 18 ? 'Pon una carta dentro del marco' : 'Quieta…'); return; }
  if (!armed) { guide.className = 'guide'; return; }
  steadyTicks = motion < 5 ? steadyTicks + 1 : 0;
  guide.className = steadyTicks ? 'guide steady' : 'guide';
  if (steadyTicks >= 5) capture();
}

async function capture() {
  if (busy || !stream) return;
  busy = true; armed = false; steadyTicks = 0;
  const r = guideRect();
  const card = document.createElement('canvas');
  card.height = Math.min(1000, Math.round(r.sh)); card.width = Math.round(card.height * CARD_RATIO);
  card.getContext('2d').drawImage(video, r.sx, r.sy, r.sw, r.sh, 0, 0, card.width, card.height);
  guide.className = 'guide hit';
  try { navigator.vibrate?.(40); } catch (e) {}
  try {
    const res = await identify(card);
    handleResult(res);
  } catch (e) {
    console.error(e); setStatus('Error al reconocer: ' + e.message);
  }
  busy = false;
}

async function startCam() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1440}}, audio: false});
  } catch (e) { setStatus('No se pudo abrir la cámara: ' + e.message); return; }
  video.srcObject = stream; await video.play();
  track = stream.getVideoTracks()[0];
  const caps = track.getCapabilities?.() || {};
  if (caps.torch) $('btnTorch').classList.remove('hidden');
  $('btnStart').classList.add('hidden');
  setStatus('Pon una carta dentro del marco');
  setInterval(tick, 120);
}

// ---------- resultado ----------
const prefs = Object.assign({lang: 'es', cond: 'NM', auto: true}, safeGet(PREFS) || {});
$('optLang').value = prefs.lang; $('optCond').value = prefs.cond; $('optAuto').checked = prefs.auto;
for (const id of ['optLang', 'optCond', 'optAuto']) $(id).addEventListener('change', () => {
  prefs.lang = $('optLang').value; prefs.cond = $('optCond').value; prefs.auto = $('optAuto').checked; safeSet(PREFS, prefs);
});

function setStatus(t) { $('status').textContent = t; }
function cardInfo(i) {
  const c = DB.cards[i], s = DB.sets[c[2]] || [c[2]];
  return {id: c[0], name: c[1], set: c[2], setName: s[0], cn: c[3], eur: c[6], eurFoil: c[7], rarity: c[8], cm: c[9], fin: c[10], year: (s[2] || '').slice(0, 4)};
}
function unitPrice(it) { const c = cardInfo(it.i); return it.foil ? (c.eurFoil ?? c.eur) : (c.eur ?? c.eurFoil); }

function handleResult(res) {
  const box = $('result');
  if (res.none) {
    box.innerHTML = `<div class="picker"><p>No la he reconocido. Prueba con más luz, sin reflejos y la carta bien encajada en el marco, o búscala por nombre abajo.</p></div>`;
    setStatus('Sin reconocer'); return;
  }
  if (res.choices) { showChoices(res.choices, res, `Hay ${res.choices.length} versiones posibles (por ${res.via}). Elige la tuya:`); return; }
  const lang = res.lang && ['es', 'en'].includes(res.lang) ? res.lang : (res.lang ? 'otro' : prefs.lang);
  if (res.sure || !prefs.auto) { const it = addItem(res.pick, lang); showAdded(it, res); }
  else showChoices([res.pick], res, 'No estoy del todo seguro. ¿Es esta?');
}

function showAdded(it, res) {
  const c = cardInfo(it.i), p = unitPrice(it);
  $('result').innerHTML = `<div class="result">
    <img src="${img(c.id)}" alt="">
    <div><h2>${esc(c.name)}</h2>
      <div class="meta">${esc(c.setName)} · ${esc(c.set.toUpperCase())} #${esc(c.cn)} · ${esc(c.year)}</div>
      <div class="price">${eur(p)}${it.foil ? ' <span class="tag">foil</span>' : ''}</div>
      <span class="tag ok">Añadida</span><span class="tag">por ${esc(res.via)}</span>
      <div class="acts"><button id="rUndo">Deshacer</button><button id="rOther">Otra versión</button><button id="rEdit">Editar</button></div>
    </div></div>`;
  setStatus(`${c.name} añadida · ${eur(p)}`);
  $('rUndo').onclick = () => { removeItem(it.k); $('result').innerHTML = ''; setStatus('Quitada. Pon otra carta'); };
  $('rOther').onclick = () => { removeItem(it.k); showChoices(sameName(it.i), res, 'Elige la versión correcta:'); };
  $('rEdit').onclick = () => openEdit(it.k);
}
function sameName(i) { return byName.get(norm(DB.cards[i][1])) || [i]; }

function choiceHTML(list) {
  return list.slice(0, 60).map(i => { const c = cardInfo(i); return `<button data-i="${i}">
    <img loading="lazy" src="${img(c.id)}" alt=""><b>${esc(c.setName)}</b><span>${esc(c.set.toUpperCase())} #${esc(c.cn)} · ${esc(c.year)}</span><span>${eur(c.eur ?? c.eurFoil)}</span></button>`; }).join('');
}
function showChoices(list, res, msg) {
  list = [...new Set(list)].sort((a, b) => (cardInfo(a).year || '').localeCompare(cardInfo(b).year || ''));
  $('result').innerHTML = `<div class="picker"><p>${esc(msg)}</p><div class="choices" id="ch">${choiceHTML(list)}</div>
    <div class="acts" style="margin-top:10px"><button id="chAll">Ver todas las versiones de esta carta</button><button id="chNo">Ninguna</button></div></div>`;
  setStatus('Elige la versión');
  $('ch').onclick = e => { const b = e.target.closest('button[data-i]'); if (!b) return;
    const lang = res.lang && ['es', 'en'].includes(res.lang) ? res.lang : prefs.lang;
    showAdded(addItem(+b.dataset.i, lang), {via: 'elección manual'}); };
  $('chAll').onclick = () => showChoices(sameName(list[0]), res, 'Todas las versiones:');
  $('chNo').onclick = () => { $('result').innerHTML = ''; $('q').focus(); };
}

$('btnQ').onclick = () => {
  const k = norm($('q').value); if (k.length < 2) return;
  let hits = byName.get(k);
  if (!hits) { hits = []; for (const [n, a] of byName) if (n.includes(k)) { hits.push(...a); if (hits.length > 120) break; } }
  hits = [...new Set(hits)].sort((a, b) => (cardInfo(a).year || '').localeCompare(cardInfo(b).year || ''));
  $('qres').innerHTML = hits.length ? choiceHTML(hits) : '<p>Sin resultados.</p>';
};
$('q').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnQ').click(); });
$('qres').onclick = e => { const b = e.target.closest('button[data-i]'); if (b) { showAdded(addItem(+b.dataset.i, prefs.lang), {via: 'búsqueda'}); $('qres').innerHTML = ''; $('q').value = ''; } };

// ---------- lista ----------
function safeGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { toast('No se pudo guardar en el móvil: ' + e.message); return false; } }
let items = safeGet(STORE) || []; // {k, id, i?, qty, foil, lang, cond, t}
function save() { safeSet(STORE, items.map(({i, ...r}) => r)); $('count').textContent = items.reduce((s, x) => s + x.qty, 0); }
function relink() { const byId = new Map(DB.cards.map((c, i) => [c[0], i])); items = items.filter(x => (x.i = byId.get(x.id)) !== undefined); }

function addItem(i, lang) {
  const c = DB.cards[i];
  const foil = $('optFoil').checked || c[10] === 'f' || c[10] === 'e';
  const cond = prefs.cond;
  let it = items.find(x => x.id === c[0] && x.foil === foil && x.lang === lang && x.cond === cond);
  if (it) { it.qty++; it.t = Date.now(); }
  else { it = {k: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), id: c[0], i, qty: 1, foil, lang, cond, t: Date.now()}; items.push(it); }
  save(); return it;
}
function removeItem(k) { const it = items.find(x => x.k === k); if (!it) return; if (it.qty > 1) it.qty--; else items = items.filter(x => x !== it); save(); }

function renderList() {
  const min = parseFloat($('minEur').value) || 0, sort = $('sort').value;
  const rows = items.map(it => ({it, c: cardInfo(it.i), p: unitPrice(it)}));
  rows.sort(sort === 'eur' ? (a, b) => (b.p || 0) - (a.p || 0) : sort === 'name' ? (a, b) => a.c.name.localeCompare(b.c.name) : (a, b) => b.it.t - a.it.t);
  const total = rows.reduce((s, r) => s + (r.p || 0) * r.it.qty, 0), n = rows.reduce((s, r) => s + r.it.qty, 0);
  const sel = rows.filter(r => (r.p || 0) >= min), selTot = sel.reduce((s, r) => s + r.p * r.it.qty, 0), selN = sel.reduce((s, r) => s + r.it.qty, 0);
  $('total').textContent = eur(total);
  $('sumTxt').textContent = `${n} cartas · ${selN} valen ${eur(min)} o más (${eur(selTot)})`;
  $('rows').innerHTML = rows.length ? rows.map(({it, c, p}) => `<div class="row${(p || 0) >= min && min > 0 ? ' hi' : ''}" data-k="${esc(it.k)}">
    <img loading="lazy" src="${img(c.id)}" alt="">
    <div><div class="n">${it.qty > 1 ? it.qty + '× ' : ''}${esc(c.name)}</div>
      <div class="m">${esc(c.set.toUpperCase())} #${esc(c.cn)} · ${esc(it.lang.toUpperCase())} · ${esc(it.cond)}${it.foil ? ' · foil' : ''}</div></div>
    <div class="p">${eur(p)}${it.qty > 1 ? `<small>${eur((p || 0) * it.qty)}</small>` : ''}</div></div>`).join('')
    : '<p class="empty">Aún no has escaneado ninguna carta.</p>';
}
$('rows').onclick = e => { const r = e.target.closest('.row'); if (r) openEdit(r.dataset.k); };
$('minEur').oninput = renderList; $('sort').onchange = renderList;

let editing = null;
function openEdit(k) {
  editing = items.find(x => x.k === k); if (!editing) return;
  const c = cardInfo(editing.i);
  $('dlgTitle').textContent = `${c.name} (${c.set.toUpperCase()} #${c.cn})`;
  $('dQty').value = editing.qty; $('dCond').value = editing.cond; $('dLang').value = editing.lang; $('dFoil').value = editing.foil ? '1' : '0';
  $('dlg').showModal();
}
$('dOk').onclick = () => { if (editing) { editing.qty = Math.max(1, +$('dQty').value || 1); editing.cond = $('dCond').value; editing.lang = $('dLang').value; editing.foil = $('dFoil').value === '1'; save(); renderList(); } $('dlg').close(); };
$('dDel').onclick = () => { if (editing) { items = items.filter(x => x !== editing); save(); renderList(); } $('dlg').close(); };
$('dOtra').onclick = () => { if (!editing) return; const it = editing; $('dlg').close(); items = items.filter(x => x !== it); save(); show('scan'); showChoices(sameName(it.i), {}, 'Elige la versión correcta:'); };

function csvCell(v) { v = String(v ?? ''); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
$('btnCsv').onclick = () => {
  const head = ['Cantidad', 'Nombre', 'Edicion', 'Codigo edicion', 'Numero', 'Idioma', 'Foil', 'Estado', 'Precio unitario EUR', 'Precio total EUR', 'Scryfall ID', 'Cardmarket ID'];
  const lines = [head.join(',')];
  for (const it of items) {
    const c = cardInfo(it.i), p = unitPrice(it);
    lines.push([it.qty, c.name, c.setName, c.set.toUpperCase(), c.cn, it.lang, it.foil ? 'si' : 'no', it.cond,
      p ?? '', p != null ? (p * it.qty).toFixed(2) : '', c.id, c.cm ?? ''].map(csvCell).join(','));
  }
  const blob = new Blob(['\ufeff' + lines.join('\n')], {type: 'text/csv'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `cartas_${new Date().toLocaleDateString('sv')}.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$('btnClear').onclick = () => {
  if (!items.length) return;
  const backup = items; items = []; save(); renderList();
  toast('Lista vaciada', () => { items = backup; save(); renderList(); });
};

let toastT;
function toast(msg, undo) {
  document.querySelector('.toast')?.remove(); clearTimeout(toastT);
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  if (undo) { const b = document.createElement('button'); b.textContent = 'Deshacer'; b.onclick = () => { undo(); t.remove(); }; t.append(b); }
  document.body.append(t); toastT = setTimeout(() => t.remove(), 6000);
}

// ---------- navegación ----------
function show(v) {
  $('scan').classList.toggle('hidden', v !== 'scan'); $('list').classList.toggle('hidden', v !== 'list');
  $('tabScan').setAttribute('aria-current', v === 'scan'); $('tabList').setAttribute('aria-current', v === 'list');
  paused = v !== 'scan' || $('btnPause').textContent === 'Seguir';
  if (v === 'list') renderList();
}
$('tabScan').onclick = () => show('scan'); $('tabList').onclick = () => show('list');
$('btnStart').onclick = startCam;
$('btnShot').onclick = () => { armed = true; capture(); };
$('btnPause').onclick = () => { const p = $('btnPause').textContent === 'Pausa'; $('btnPause').textContent = p ? 'Seguir' : 'Pausa'; paused = p; setStatus(p ? 'En pausa' : 'Pon una carta dentro del marco'); };
let torchOn = false;
$('btnTorch').onclick = async () => { torchOn = !torchOn; try { await track.applyConstraints({advanced: [{torch: torchOn}]}); } catch (e) { toast('Esta cámara no deja encender la luz'); } };
addEventListener('resize', () => stream && guideRect());

loadData().then(() => {
  relink(); save();
  $('load').classList.add('hidden'); show('scan');
  if (!HASH.length) toast('Aún no hay huellas de ilustración: de momento solo lee el código de abajo y el nombre.');
}).catch(e => { $('loadTxt').textContent = 'No se pudo cargar la base de cartas: ' + e.message; });
}
