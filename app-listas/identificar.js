// TicoVibes Listas - identificar una cancion con el microfono del celular (como Shazam).
// - POST /api/identificar   cuerpo: audio del microfono, 16 000 muestras por segundo, mono, 16 bits (hasta 15 s)
//                           ->  {ok:true, titulo, artista, album, anio, portada}  o  {ok:false, nada:true} si no la reconoce
// - GET  /api/identificar/https  ->  {url}  la direccion segura (https) de la pagina por Tailscale, o null
// El celular graba unos segundos y manda el audio aqui. Este modulo saca la "huella" del audio (los picos de
// frecuencia, el mismo metodo que usa SongRec) y le pregunta a Shazam de que cancion es. Solo se manda la huella,
// no el audio. No guarda el audio, no baja nada y no toca archivos.
'use strict';
const https = require('https'), http = require('http'), crypto = require('crypto'), { execFile } = require('child_process');
const E = process.env;
const SHAZAM = E.TV_SHAZAM || 'https://amp.shazam.com';
const MAX_SEG = 15;

let log = () => {};

/* ---------- huella del audio (formato de Shazam) ---------- */
// Ventana de Hanning de 2050 puntos sin los ceros de las puntas
const HANN = new Float64Array(2048);
for (let i = 0; i < 2048; i++) HANN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 1) / 2049);

// FFT de 2048 puntos (radix 2, en el lugar)
const N = 2048, REV = new Uint16Array(N), COS = new Float64Array(N / 2), SIN = new Float64Array(N / 2);
for (let i = 0; i < N; i++) { let r = 0; for (let b = 0, x = i; b < 11; b++, x >>= 1) r = (r << 1) | (x & 1); REV[i] = r }
for (let i = 0; i < N / 2; i++) { COS[i] = Math.cos(-2 * Math.PI * i / N); SIN[i] = Math.sin(-2 * Math.PI * i / N) }
function fft(re, im) {
  for (let i = 0; i < N; i++) { const j = REV[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t } }
  for (let size = 2; size <= N; size <<= 1) { const half = size >> 1, paso = N / size;
    for (let s = 0; s < N; s += size) for (let k = 0; k < half; k++) {
      const c = COS[k * paso], sn = SIN[k * paso], a = s + k, b = a + half;
      const tr = re[b] * c - im[b] * sn, ti = re[b] * sn + im[b] * c;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti } } }

const f32 = Math.fround;
// muestras: Int16Array a 16 kHz mono  ->  {muestras, bandas:[[{n, mag, bin}], x4]}
function huella(muestras) {
  const anillo = new Int16Array(2048); let ai = 0;
  const ffts = Array.from({ length: 256 }, () => new Float64Array(1025)), esp = Array.from({ length: 256 }, () => new Float64Array(1025));
  let fi = 0, ei = 0, hechas = 0;
  const re = new Float64Array(N), im = new Float64Array(N);
  const bandas = [[], [], [], []];
  const VECINOS = [-10, -7, -4, -3, 1, 2, 5, 8], OTRAS = [-53, -45, 165, 172, 179, 186, 193, 200, 214, 221, 228, 235, 242, 249];
  const lnMag = v => Math.max(Math.log(v), 1 / 64) * 1477.3 + 6144;
  for (let pos = 0; pos + 128 <= muestras.length; pos += 128) {
    // 1. FFT de los ultimos 2048 valores
    anillo.set(muestras.subarray(pos, pos + 128), ai); ai = (ai + 128) & 2047;
    for (let i = 0; i < N; i++) { re[i] = f32(anillo[(i + ai) & 2047] * f32(HANN[i])); im[i] = 0 }
    fft(re, im);
    const sal = ffts[fi];
    for (let i = 0; i < 1025; i++) sal[i] = Math.max((re[i] * re[i] + im[i] * im[i]) / 131072, 1e-10);
    fi = (fi + 1) & 255;
    // 2. "Esparcir" los picos (en frecuencia y en las FFT anteriores)
    const e = esp[ei]; e.set(sal);
    for (let p = 0; p <= 1022; p++) e[p] = Math.max(e[p], e[p + 1], e[p + 2]);
    for (const k of [1, 3, 6]) { const ant = esp[(ei - k) & 255]; for (let p = 0; p < 1025; p++) if (e[p] > ant[p]) ant[p] = e[p] }
    ei = (ei + 1) & 255; hechas++;
    if (hechas < 46) continue;
    // 3. Reconocer los picos de hace 46 FFT
    const f46 = ffts[(fi - 46) & 255], e49 = esp[(ei - 49) & 255];
    for (let b = 10; b <= 1014; b++) {
      const v = f46[b];
      if (!(v >= 1 / 64 && v >= e49[b - 1])) continue;
      let maxV = 0; for (const o of VECINOS) maxV = Math.max(maxV, e49[b + o]);
      if (!(v > maxV)) continue;
      let maxO = maxV; for (const o of OTRAS) maxO = Math.max(maxO, esp[(ei + o) & 255][b - 1]);
      if (!(v > maxO)) continue;
      const m = f32(lnMag(v)), mAntes = f32(lnMag(f46[b - 1])), mDesp = f32(lnMag(f46[b + 1]));
      const var1 = f32(m * 2 - mAntes - mDesp), var2 = f32(f32((mDesp - mAntes) * 32) / var1);
      const bin = (b * 64 + Math.trunc(var2)) & 0xffff;
      const hz = Math.trunc(bin * (16000 / 2 / 1024 / 64));
      const banda = hz >= 250 && hz <= 519 ? 0 : hz >= 520 && hz <= 1449 ? 1 : hz >= 1450 && hz <= 3499 ? 2 : hz >= 3500 && hz <= 5500 ? 3 : -1;
      if (banda < 0) continue;
      bandas[banda].push({ n: hechas - 46, mag: Math.trunc(m) & 0xffff, bin });
    }
  }
  return { muestras: muestras.length, bandas };
}

let CRC; function crc32(buf) {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0 } }
  let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }

function codificar(h) {
  const partes = [];
  const cab = Buffer.alloc(56);
  cab.writeUInt32LE(0xcafe2580, 0); cab.writeUInt32LE(0x94119c00, 12);
  cab.writeUInt32LE(3 << 27, 28);                                   // 16 000 Hz
  cab.writeUInt32LE((h.muestras + 3840) >>> 0, 40);           // muestras + 0,24 s (como SongRec)
  cab.writeUInt32LE((15 << 19) + 0x40000, 44);
  cab.writeUInt32LE(0x40000000, 48);
  partes.push(cab);
  h.bandas.forEach((picos, banda) => {
    if (!picos.length) return;
    const pb = []; let ant = 0;
    for (const p of picos) {
      if (p.n - ant >= 255) { const x = Buffer.alloc(5); x[0] = 0xff; x.writeUInt32LE(p.n, 1); pb.push(x); ant = p.n }
      const x = Buffer.alloc(5); x[0] = p.n - ant; x.writeUInt16LE(p.mag, 1); x.writeUInt16LE(p.bin, 3); pb.push(x); ant = p.n }
    const cuerpo = Buffer.concat(pb), t = Buffer.alloc(8);
    t.writeUInt32LE(0x60030040 + banda, 0); t.writeUInt32LE(cuerpo.length, 4);
    partes.push(t, cuerpo, Buffer.alloc((4 - cuerpo.length % 4) % 4)); });
  const buf = Buffer.concat(partes);
  buf.writeUInt32LE(buf.length - 48, 8); buf.writeUInt32LE(buf.length - 48, 52);
  buf.writeUInt32LE(crc32(buf.subarray(8)), 4);
  return buf; }

/* ---------- preguntar a Shazam ---------- */
const AGENTES = ['Dalvik/2.1.0 (Linux; U; Android 5.0.2; VS980 4G Build/LRX22G)', 'Dalvik/2.1.0 (Linux; U; Android 6.0.1; SM-G920F Build/MMB29K)',
  'Dalvik/2.1.0 (Linux; U; Android 5.1.1; SM-J500FN Build/LMY48B)', 'Dalvik/2.1.0 (Linux; U; Android 5.0; SM-G900F Build/LRX21T)'];
function postJson(url, obj) {
  return new Promise(ok => {
    const body = Buffer.from(JSON.stringify(obj)), u = new URL(url);
    const r = (u.protocol === 'http:' ? http : https).request(u, { method: 'POST', timeout: 15000, headers: { 'Content-Type': 'application/json', 'Content-Length': body.length,
      'Content-Language': 'en_US', 'Accept': 'application/json', 'User-Agent': AGENTES[Math.floor(Math.random() * AGENTES.length)] } }, resp => {
      const ch = []; resp.on('data', c => ch.push(c));
      resp.on('end', () => { let j = null; try { j = JSON.parse(Buffer.concat(ch).toString('utf8')) } catch {} ok({ code: resp.statusCode, json: j }) });
      resp.on('error', () => ok({ code: 502 })); });
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', e => ok({ code: e.message === 'timeout' ? 504 : 502 }));
    r.end(body); }); }

function leerRespuesta(j) {
  const t = j && j.track; if (!t || !(j.matches || []).length) return null;
  const meta = {}; for (const s of t.sections || []) for (const m of s.metadata || []) if (m && m.title) meta[String(m.title).toLowerCase()] = m.text;
  const img = t.images || {};
  return { titulo: t.title || '', artista: t.subtitle || '', album: meta.album || meta['álbum'] || '', anio: meta.released || meta.lanzamiento || '',
    portada: img.coverarthq || img.coverart || null }; }

async function reconocer(pcm) {
  const h = huella(pcm);
  const total = h.bandas.reduce((s, b) => s + b.length, 0);
  if (total < 20) return { ok: false, nada: true, silencio: true };
  const ahora = Date.now();
  const uri = 'data:audio/vnd.shazam.sig;base64,' + codificar(h).toString('base64');
  const url = `${SHAZAM}/discovery/v5/en/US/android/-/tag/${crypto.randomUUID().toUpperCase()}/${crypto.randomUUID()}` +
    '?sync=true&webv3=true&sampling=true&connected=&shazamapiversion=v3&sharehub=true&video=v3';
  const r = await postJson(url, { geolocation: { altitude: 300, latitude: 45, longitude: 2 },
    signature: { samplems: Math.trunc(h.muestras / 16000 * 1000), timestamp: ahora, uri }, timestamp: ahora, timezone: 'America/Costa_Rica' });
  if (r.code === 429) return { ok: false, error: 'Shazam pidio esperar un momento. Pruebe de nuevo en un minuto.' };
  if (r.code !== 200 || !r.json) return { ok: false, error: 'No se pudo hablar con Shazam (' + r.code + ').' };
  const c = leerRespuesta(r.json);
  return c ? Object.assign({ ok: true }, c) : { ok: false, nada: true }; }

/* ---------- direccion segura por Tailscale ---------- */
let httpsUrl, httpsT = 0;
function tailscale(args) {
  const exe = process.platform === 'win32' ? (E.ProgramFiles || 'C:\\Program Files') + '\\Tailscale\\tailscale.exe' : 'tailscale';
  return new Promise(ok => execFile(exe, args, { timeout: 8000, windowsHide: true }, (err, out) => ok(err ? null : String(out)))); }
async function direccionSegura() {
  if (Date.now() - httpsT < 60e3) return httpsUrl;
  httpsT = Date.now(); httpsUrl = null;
  if (E.TV_HTTPS_URL) return (httpsUrl = E.TV_HTTPS_URL);
  let st = null, sv = null;
  try { st = JSON.parse(await tailscale(['status', '--json']) || 'null') } catch {}
  try { sv = JSON.parse(await tailscale(['serve', 'status', '--json']) || 'null') } catch {}
  const dns = st && st.Self && String(st.Self.DNSName || '').replace(/\.$/, '');
  // Solo si "tailscale serve" ya esta pasando https a esta pagina
  const web = sv && sv.Web && sv.Web[`${dns}:443`];
  const a8765 = web && Object.values(web.Handlers || {}).some(h => /:8765\b/.test(String(h && h.Proxy || '')));
  if (dns && sv && sv.TCP && sv.TCP['443'] && sv.TCP['443'].HTTPS && a8765) httpsUrl = `https://${dns}/`;
  return httpsUrl; }

module.exports = function (o) {
  log = o.log || log;
  return {
    huella, codificar, leerRespuesta, reconocer,
    async atender(req, res, u, { enviarJson, leerCuerpo }) {
      if (u.pathname === '/api/identificar/https' && req.method === 'GET') return enviarJson(res, 200, { url: await direccionSegura() });
      if (u.pathname !== '/api/identificar') return enviarJson(res, 404, { error: 'no existe' });
      if (req.method !== 'POST') return enviarJson(res, 405, { error: 'no permitido' });
      const b = await leerCuerpo(req, MAX_SEG * 16000 * 2 + 16);
      if (b.length < 3 * 16000 * 2) return enviarJson(res, 400, { ok: false, error: 'Muy poco audio' });
      const pcm = new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~1)));
      const r = await reconocer(pcm);
      log(r.ok ? `Identificar: ${r.artista} - ${r.titulo}` : `Identificar: ${r.error || 'no se reconocio'} (${(pcm.length / 16000).toFixed(1)} s)`);
      return enviarJson(res, 200, r); }
  }; };
