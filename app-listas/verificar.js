// TicoVibes Listas - revision automatica de lo bajado (sin paquetes, solo Node). Solo mira: nunca mueve ni borra nada.
// - Falso FLAC/WAV: lee pedazos del audio (al 20 %, 50 % y 80 %), saca el espectro y busca el "corte".
//   Un FLAC hecho de un MP3/AAC tiene un corte seco en 16-20 kHz; un "hi-res" hecho de un CD corta en 22 kHz.
// - Falso 24 bits: un archivo de 16 bits rellenado con ceros (los bits de abajo nunca cambian).
// - Falso hi-res: dice 88-192 kHz pero no tiene nada mas alla de 22 kHz, o dentro de eso tiene el corte de un MP3.
// - Huecos de MP3/AAC entre 10 y 16 kHz (solo avisa: dudosa).
// - Cancion equivocada: compara la duracion con la de iTunes y Deezer para ese artista y titulo (de las etiquetas o del nombre).
// - Las descargas nuevas se revisan solas cada 10 minutos; la biblioteca solo cuando se pide.
// - Falso FLAC (viene de un MP3/AAC) en Descargas: la cancion se agrega SOLA a la lista "Falsos Flac" (para volver a bajarla)
//   y el archivo se borra (a la Papelera de Windows). Queda anotado para avisar en Buscar si vuelve a salir. (pedido, 12 dic)
// - Falso hi-res o falso 24 bits: igual que un falso FLAC (lista "Falsos Flac" y a la Papelera). La duracion no es la de esa
//   cancion: a la Papelera y anotado para avisar en Buscar (la cancion vuelve a Faltan). Lo dudoso solo se avisa.
//   Pedido (13 dic): "no quiero carpetas extras": ya no se usa Descargas\_No era esta; lo que habia ahi va a la Papelera.
//   En la biblioteca nunca se mueve nada: solo se avisa.
// - GET  /api/verificar/estado              avance, lo apartado solo y lo dudoso
// - POST /api/verificar/revisar {donde}     donde = 'descargas' | 'biblioteca'
// - GET  /api/verificar/curva?clave=     grafico de frecuencias de un archivo revisado (lo calcula si falta)
// - POST /api/verificar/reemplazar {clave|i}   buscar otra version: cuando baje una buena, el falso va solo a la Papelera
// - POST /api/verificar/reemplazar/cancelar {i}
// - POST /api/verificar/varias {claves, accion}  pasar (marcar buenas) o rechazar varias dudosas (un posible falso FLAC
//        rechazado va a la lista "Falsos Flac" y se borra; lo demas va a la Papelera)
// - POST /api/verificar/devolver {i}        devuelve a su lugar algo que se aparto solo (y deja de marcarlo)
// - Ordenar llama a revisarUna() con cada cancion antes de pasarla a la biblioteca: lo falso o dudoso no pasa.
'use strict';
const fs = require('fs'), fsp = fs.promises, path = require('path'), os = require('os');
const { Worker, isMainThread, parentPort } = require('worker_threads');

/* =================== Decodificar FLAC (solo lo necesario para el espectro) =================== */
class Bits {
  constructor(b, pos) { this.b = b; this.p = pos * 8 }
  u(n) { let v = 0; while (n > 0) { const byte = this.b[this.p >> 3]; if (byte === undefined) throw new Error('fin');
      const off = this.p & 7, toma = Math.min(n, 8 - off); v = v * (1 << toma) + ((byte >> (8 - off - toma)) & ((1 << toma) - 1)); this.p += toma; n -= toma } return v }
  s(n) { if (!n) return 0; const v = this.u(n); return v >= 2 ** (n - 1) ? v - 2 ** n : v }
  unario() { let n = 0; for (;;) { const byte = this.b[this.p >> 3]; if (byte === undefined) throw new Error('fin');
      if ((this.p & 7) === 0 && byte === 0) { n += 8; this.p += 8; continue } if (this.u(1)) return n; n++ } }
  alinear() { this.p = (this.p + 7) & ~7 }
}
const CRC8 = new Uint8Array(256), CRC16 = new Uint16Array(256);
for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff; CRC8[i] = c;
  let d = i << 8; for (let k = 0; k < 8; k++) d = d & 0x8000 ? ((d << 1) ^ 0x8005) & 0xffff : (d << 1) & 0xffff; CRC16[i] = d }
const crc8 = (b, a, z) => { let c = 0; for (let i = a; i < z; i++) c = CRC8[c ^ b[i]]; return c };
const crc16 = (b, a, z) => { let c = 0; for (let i = a; i < z; i++) c = ((c << 8) & 0xffff) ^ CRC16[(c >> 8) ^ b[i]]; return c };

function residuo(r, n, orden, out) {
  const metodo = r.u(2); if (metodo > 1) throw new Error('residuo');
  const pb = metodo ? 5 : 4, esc = metodo ? 31 : 15, po = r.u(4), parts = 1 << po;
  let i = orden;
  for (let k = 0; k < parts; k++) {
    const cuantos = (n >> po) - (k === 0 ? orden : 0); if (cuantos < 0) throw new Error('particion');
    const param = r.u(pb);
    if (param === esc) { const nb = r.u(5); for (let j = 0; j < cuantos; j++) out[i++] = r.s(nb) }
    else for (let j = 0; j < cuantos; j++) { const q = r.unario(), v = q * (1 << param) + (param ? r.u(param) : 0); out[i++] = (v % 2) ? -(v + 1) / 2 : v / 2 } }
}
const FIJOS = [[], [1], [2, -1], [3, -3, 1], [4, -6, 4, -1]];
function subframe(r, n, bps) {
  if (r.u(1)) throw new Error('relleno');
  const tipo = r.u(6); let perdidos = 0;
  if (r.u(1)) perdidos = r.unario() + 1;
  bps -= perdidos; const s = new Float64Array(n);
  if (tipo === 0) { const v = r.s(bps); s.fill(v) }
  else if (tipo === 1) { for (let i = 0; i < n; i++) s[i] = r.s(bps) }
  else if (tipo >= 8 && tipo <= 12) { const o = tipo & 7; if (o > 4) throw new Error('fijo');
    for (let i = 0; i < o; i++) s[i] = r.s(bps); residuo(r, n, o, s); const c = FIJOS[o];
    for (let i = o; i < n; i++) { let p = 0; for (let j = 0; j < o; j++) p += c[j] * s[i - j - 1]; s[i] += p } }
  else if (tipo >= 32) { const o = (tipo & 31) + 1;
    for (let i = 0; i < o; i++) s[i] = r.s(bps);
    const prec = r.u(4) + 1; if (prec === 16) throw new Error('lpc'); const sh = r.s(5), c = new Float64Array(o);
    for (let j = 0; j < o; j++) c[j] = r.s(prec);
    residuo(r, n, o, s); const div = 2 ** Math.max(sh, 0);
    for (let i = o; i < n; i++) { let p = 0; for (let j = 0; j < o; j++) p += c[j] * s[i - j - 1]; s[i] += Math.floor(p / div) } }
  else throw new Error('tipo');
  if (perdidos) for (let i = 0; i < n; i++) s[i] *= 2 ** perdidos;
  return s;
}
// Lee un cuadro que empieza en b[pos]; devuelve {mono, fin} o null si no es un cuadro valido
function cuadro(b, pos, info) {
  if (b[pos] !== 0xff || (b[pos + 1] & 0xfe) !== 0xf8) return null;
  const r = new Bits(b, pos + 2);
  const bsc = r.u(4), src = r.u(4), cha = r.u(4), ssc = r.u(3); if (r.u(1) || bsc === 0 || src === 15 || cha > 10 || ssc === 3 || ssc === 7) return null;
  let x = r.u(8), extra = 0; if (x >= 0x80) { if (x >= 0xfe) return null; extra = x >= 0xfc ? 5 : x >= 0xf8 ? 4 : x >= 0xf0 ? 3 : x >= 0xe0 ? 2 : x >= 0xc0 ? 1 : -1; if (extra < 0) return null;
    for (let i = 0; i < extra; i++) if ((r.u(8) & 0xc0) !== 0x80) return null }
  let n = bsc === 1 ? 192 : bsc <= 5 ? 576 << (bsc - 2) : bsc === 6 ? r.u(8) + 1 : bsc === 7 ? r.u(16) + 1 : 256 << (bsc - 8);
  if (src === 12) r.u(8); else if (src === 13 || src === 14) r.u(16);
  const hdrFin = r.p >> 3; if (b.length < hdrFin + 1 || crc8(b, pos, hdrFin) !== b[hdrFin]) return null;
  r.p += 8;
  const bps = ssc === 0 ? info.bits : [0, 8, 12, 0, 16, 20, 24, 32][ssc];
  const nch = cha < 8 ? cha + 1 : 2; if (nch !== info.canales) return null;
  const ch = [];
  for (let c = 0; c < nch; c++) { const lado = (cha === 8 && c === 1) || (cha === 9 && c === 0) || (cha === 10 && c === 1); ch.push(subframe(r, n, bps + (lado ? 1 : 0))) }
  r.alinear(); const fin = (r.p >> 3) + 2; if (fin > b.length || crc16(b, pos, fin - 2) !== b.readUInt16BE(fin - 2)) return null;
  // bits que de verdad se usan: OR de las muestras de cada canal (un "24 bits" rellenado de 16 deja los 8 de abajo siempre en 0)
  let or = 0;
  if (cha === 8) for (let i = 0; i < n; i++) { const L = ch[0][i]; or |= L | (L - ch[1][i]) }
  else if (cha === 9) for (let i = 0; i < n; i++) { const R = ch[1][i]; or |= R | (ch[0][i] + R) }
  else if (cha === 10) for (let i = 0; i < n; i++) { const sd = ch[1][i], m = ch[0][i] * 2 + (sd & 1); or |= ((m + sd) / 2) | ((m - sd) / 2) }
  else for (let c = 0; c < nch; c++) for (let i = 0; i < n; i++) or |= ch[c][i];
  info.or = (info.or || 0) | or;
  const mono = new Float64Array(n), esc = 1 / (2 ** (bps - 1)) / nch;
  if (cha === 8) for (let i = 0; i < n; i++) { const L = ch[0][i], R = L - ch[1][i]; mono[i] = (L + R) * esc }
  else if (cha === 9) for (let i = 0; i < n; i++) { const R = ch[1][i], L = ch[0][i] + R; mono[i] = (L + R) * esc }
  else if (cha === 10) for (let i = 0; i < n; i++) { const sd = ch[1][i], m = ch[0][i] * 2 + (sd & 1); mono[i] = ((m + sd) / 2 + (m - sd) / 2) * esc }
  else for (let i = 0; i < n; i++) { let t = 0; for (let c = 0; c < nch; c++) t += ch[c][i]; mono[i] = t * esc }
  return { mono, fin };
}
function leerSync(fd, pos, n) { const b = Buffer.alloc(n); const k = fs.readSync(fd, b, 0, n, pos); return b.subarray(0, k) }
function infoFlac(fd) {
  let ini = 0; const h = leerSync(fd, 0, 10);
  if (h.toString('latin1', 0, 3) === 'ID3') ini = 10 + ((h[6] << 21) | (h[7] << 14) | (h[8] << 7) | h[9]);
  if (leerSync(fd, ini, 4).toString('latin1') !== 'fLaC') throw new Error('no es FLAC');
  let p = ini + 4, info = null;
  for (let i = 0; i < 200; i++) { const m = leerSync(fd, p, 4); if (m.length < 4) break; const ultimo = m[0] & 0x80, tipo = m[0] & 0x7f, len = (m[1] << 16) | (m[2] << 8) | m[3];
    if (tipo === 0) { const s = leerSync(fd, p + 4, 34);
      info = { khz: ((s[10] << 12) | (s[11] << 4) | (s[12] >> 4)) / 1000, canales: ((s[12] >> 1) & 7) + 1, bits: (((s[12] & 1) << 4) | (s[13] >> 4)) + 1, total: (s[13] & 0x0f) * 2 ** 32 + s.readUInt32BE(14) } }
    p += 4 + len; if (ultimo) break }
  if (!info) throw new Error('sin STREAMINFO');
  info.audio = p; return info;
}
// Muestras (mono, -1..1) de varios puntos del archivo
function muestrasFlac(ruta, porPunto) {
  const fd = fs.openSync(ruta, 'r');
  try {
    const info = infoFlac(fd), tam = fs.fstatSync(fd).size, puntos = [], larg = info.audio + 0;
    for (const f of [0.2, 0.5, 0.8]) {
      let pos = Math.floor(larg + (tam - larg) * f), junto = [], n = 0;
      const b = leerSync(fd, pos, Math.min(6 * 1048576, tam - pos));
      for (let i = 0; i + 16 < b.length && n < porPunto;) {
        if (b[i] !== 0xff) { i++; continue }
        let c = null; try { c = cuadro(b, i, info) } catch { c = null }
        if (!c) { i++; continue }
        junto.push(c.mono); n += c.mono.length; i = c.fin; }
      if (n) { const m = new Float64Array(n); let o = 0; for (const x of junto) { m.set(x, o); o += x.length } puntos.push(m) } }
    return { info, puntos };
  } finally { fs.closeSync(fd) }
}
function muestrasWav(ruta, porPunto) {
  const fd = fs.openSync(ruta, 'r');
  try {
    const h = leerSync(fd, 0, 12); if (h.toString('latin1', 0, 4) !== 'RIFF' || h.toString('latin1', 8, 12) !== 'WAVE') throw new Error('no es WAV');
    let pos = 12, fmt = null, data = null;
    for (let i = 0; i < 50 && !data; i++) { const c = leerSync(fd, pos, 8); if (c.length < 8) break; const id = c.toString('latin1', 0, 4), n = c.readUInt32LE(4);
      if (id === 'fmt ') { const f = leerSync(fd, pos + 8, 16); fmt = { tag: f.readUInt16LE(0), canales: f.readUInt16LE(2), khz: f.readUInt32LE(4) / 1000, bits: f.readUInt16LE(14) } }
      else if (id === 'data') data = { ini: pos + 8, n }; pos += 8 + n + (n & 1) }
    if (!fmt || !data || ![8, 16, 24, 32].includes(fmt.bits) || (fmt.tag !== 1 && fmt.tag !== 0xfffe && fmt.tag !== 3)) throw new Error('WAV raro');
    let or = 0; const float = fmt.tag === 3, bpm = fmt.bits / 8, cuadroB = bpm * fmt.canales, total = Math.floor(Math.min(data.n, fs.fstatSync(fd).size - data.ini) / cuadroB), puntos = [];
    for (const f of [0.2, 0.5, 0.8]) {
      const desde = Math.floor(total * f), n = Math.min(porPunto, total - desde); if (n <= 0) continue;
      const b = leerSync(fd, data.ini + desde * cuadroB, n * cuadroB), m = new Float64Array(Math.floor(b.length / cuadroB));
      for (let i = 0; i < m.length; i++) { let t = 0; for (let c = 0; c < fmt.canales; c++) { const o = i * cuadroB + c * bpm;
          if (!float && bpm >= 2) or |= bpm === 2 ? b.readInt16LE(o) : bpm === 3 ? b.readIntLE(o, 3) : b.readInt32LE(o);
          t += float ? (bpm === 4 ? b.readFloatLE(o) : 0) : bpm === 1 ? (b[o] - 128) / 128 : bpm === 2 ? b.readInt16LE(o) / 32768 : bpm === 3 ? b.readIntLE(o, 3) / 8388608 : b.readInt32LE(o) / 2147483648 }
        m[i] = t / fmt.canales }
      puntos.push(m) }
    return { info: { khz: fmt.khz, canales: fmt.canales, bits: float ? 0 : fmt.bits, total, or }, puntos };
  } finally { fs.closeSync(fd) }
}

/* Audio para reconocer la cancion (Shazam, identificar.js): ~12 s de la mitad del archivo, mono, 16 000 muestras por segundo, 16 bits.
   Lo usa Ordenar con los archivos que no traen etiquetas ni un nombre "Artista - Titulo" que se encuentre. Solo lee. */
function pcmParaReconocer(ruta, seg = 12) {
  const ext = path.extname(ruta).toLowerCase();
  let r; if (ext === '.flac') { const fd = fs.openSync(ruta, 'r'); let info; try { info = infoFlac(fd) } finally { fs.closeSync(fd) } r = muestrasFlac(ruta, Math.ceil(seg * info.khz * 1000)) }
  else if (ext === '.wav') { const fd = fs.openSync(ruta, 'r'); let khz = 44.1; try { const f = leerSync(fd, 0, 64); const i = f.indexOf('fmt '); if (i > 0) khz = f.readUInt32LE(i + 12) / 1000 } finally { fs.closeSync(fd) }
    r = muestrasWav(ruta, Math.ceil(seg * khz * 1000)) }
  else throw new Error('solo FLAC o WAV');
  const m = r.puntos[1] && r.puntos[1].length > r.info.khz * 4000 ? r.puntos[1] : r.puntos.reduce((a, b) => b.length > a.length ? b : a, new Float64Array(0));
  const hz = r.info.khz * 1000, paso = hz / 16000, n = Math.floor(m.length / paso), out = new Int16Array(n);
  // promedio de las muestras de cada paso (filtro sencillo para no meter ruido al bajar a 16 kHz)
  for (let i = 0; i < n; i++) { const a = Math.floor(i * paso), b = Math.max(a + 1, Math.floor((i + 1) * paso)); let t = 0; for (let k = a; k < b; k++) t += m[k];
    out[i] = Math.max(-32768, Math.min(32767, Math.round(t / (b - a) * 32767))) }
  return out; }

/* =================== Espectro y corte =================== */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] } }
  for (let len = 2; len <= n; len <<= 1) { const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) { const k = i + j, l = k + len / 2, tr = re[l] * cr - im[l] * ci, ti = re[l] * ci + im[l] * cr;
        re[l] = re[k] - tr; im[l] = im[k] - ti; re[k] += tr; im[k] += ti; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t } } }
}
const N = 4096;
const VERSION = 2; // sube cuando cambia el analisis: lo revisado con una version vieja se vuelve a revisar
function espectro(puntos, hueA) { // hueA: Hz por casilla, para buscar huecos (solo en 44.1/48 kHz)
  const pot = new Float64Array(N / 2), han = new Float64Array(N); for (let i = 0; i < N; i++) han[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
  let ventanas = 0, nivel = 0; const filas = [];
  const G = 16, ga = hueA ? Math.round(10000 / hueA) : 0, gb = hueA ? Math.round(16000 / hueA) : 0, ng = hueA ? Math.floor((gb - ga) / G) : 0;
  for (const m of puntos) for (let o = 0; o + N <= m.length; o += N) {
    const re = new Float64Array(N), im = new Float64Array(N); let e = 0;
    for (let i = 0; i < N; i++) { re[i] = m[o + i] * han[i]; e += m[o + i] * m[o + i] }
    if (e / N < 1e-7) continue; // silencio: no sirve para ver el corte
    fft(re, im); for (let k = 0; k < N / 2; k++) pot[k] += re[k] * re[k] + im[k] * im[k]; ventanas++; nivel += e / N;
    if (ng > 0) { let lo = 0; for (let k = Math.round(2000 / hueA); k < Math.round(8000 / hueA); k++) lo += re[k] * re[k] + im[k] * im[k];
      const fila = new Float64Array(ng), dlo = 10 * Math.log10(lo + 1e-30);
      for (let g = 0; g < ng; g++) { let t = 0; for (let k = ga + g * G; k < ga + (g + 1) * G; k++) t += re[k] * re[k] + im[k] * im[k]; fila[g] = 10 * Math.log10(t + 1e-30) - dlo }
      filas.push(fila) } }
  if (ventanas < 8) return null;
  // Huecos de MP3/AAC: pedazos de 10-16 kHz que en algunos momentos se quedan casi sin nada (25 dB menos que lo normal en esa banda)
  let huecos = null;
  if (ng > 0 && filas.length >= 8) { let dead = 0, tot = 0;
    for (let g = 0; g < ng; g++) { const col = filas.map(f => f[g]).sort((x, y) => x - y), med = col[col.length >> 1]; for (const f of filas) { tot++; if (f[g] < med - 25) dead++ } }
    huecos = Math.round(1000 * dead / tot) / 10 }
  const db = new Float64Array(N / 2); for (let k = 0; k < N / 2; k++) db[k] = 10 * Math.log10(pot[k] / ventanas + 1e-20);
  return { db, ventanas, huecos };
}
// Busca la frecuencia mas alta con contenido real y si el corte es "seco" (como el de un MP3/AAC)
function suave(db, khz) {
  const hzBin = khz * 1000 / N, nb = db.length, sua = new Float64Array(nb), w = Math.max(1, Math.round(150 / hzBin));
  for (let k = 0; k < nb; k++) { let t = 0, c = 0; for (let j = Math.max(0, k - w); j <= Math.min(nb - 1, k + w); j++) { t += db[j]; c++ } sua[k] = t / c }
  return sua; }
function corte(db, khz) {
  const hzBin = khz * 1000 / N, nb = db.length, sua = suave(db, khz);
  const kRef = [Math.round(2000 / hzBin), Math.round(8000 / hzBin)], ref = [...sua.slice(kRef[0], kRef[1])].sort((a, b) => a - b)[Math.floor((kRef[1] - kRef[0]) / 2)];
  const top = [...sua.slice(Math.floor(nb * 0.92), nb - 2)].sort((a, b) => a - b), piso = top[Math.floor(top.length * 0.2)];
  if (ref - piso < 25) return { hz: khz * 500, seco: false, caida: 0 }; // llega con musica hasta arriba
  const umbral = piso + Math.min(20, (ref - piso) / 3);
  let k = nb - 3; while (k > kRef[0] && sua[k] < umbral) k--;
  const hz = Math.round(k * hzBin), d = Math.round(600 / hzBin);
  const ant = avg(sua, k - 2 * d, k - d), des = avg(sua, k + d, k + 2 * d), caida = ant - des;
  return { hz, seco: caida > 45, caida: Math.round(caida) };
}
// Grafico para la pagina: 100 puntos de 0 Hz hasta la mitad de los kHz del archivo, en dB respecto del nivel de 2-8 kHz
function curva(db, khz) {
  const nb = db.length, hzBin = khz * 1000 / N, a = Math.round(2000 / hzBin), b = Math.round(8000 / hzBin);
  const ref = [...db.slice(a, b)].sort((x, y) => x - y)[Math.floor((b - a) / 2)], out = [];
  for (let i = 0; i < 100; i++) { const i0 = Math.floor(i * nb / 100), i1 = Math.max(i0 + 1, Math.floor((i + 1) * nb / 100));
    out.push(Math.max(-90, Math.min(10, Math.round(avg(db, i0, i1 - 1) - ref)))) }
  return out; }
const avg = (a, i, j) => { i = Math.max(0, i); j = Math.min(a.length - 1, j); let t = 0, c = 0; for (let k = i; k <= j; k++) { t += a[k]; c++ } return c ? t / c : 0 };
function analizar(ruta) {
  const ext = path.extname(ruta).toLowerCase(), porPunto = 70000;
  const { info, puntos } = ext === '.flac' ? muestrasFlac(ruta, porPunto) : muestrasWav(ruta, porPunto);
  const r = { v: VERSION, khz: info.khz, bits: info.bits, dur: info.total && info.khz ? Math.round(info.total / (info.khz * 1000)) : 0 };
  // bits que de verdad usa (24 bits rellenados de 16 dejan los de abajo en cero)
  if (info.or && info.bits) { let z = 0, x = info.or; while (z < info.bits && !(x & 1)) { x >>= 1; z++ } r.bitsReales = info.bits - z }
  const hzBin = info.khz * 1000 / N;
  const e = espectro(puntos, info.khz <= 48 ? hzBin : 0);
  if (!e) { if (r.bitsReales && info.bits >= 24 && r.bitsReales <= 16) return Object.assign(r, { veredicto: 'hires', motivo: `Falso 24 bits: dice ${info.bits} bits pero solo usa ${r.bitsReales} (es de CD, rellenado con ceros)` });
    return Object.assign(r, { veredicto: 'nose', motivo: 'Casi todo silencio: no se puede saber' }) }
  const c = corte(e.db, info.khz); r.corte = c.hz; r.caida = c.caida; r.seco = c.seco; r.curva = curva(e.db, info.khz); r.huecos = e.huecos;
  // hi-res: se mira si hay algo arriba de lo que tiene un CD, y el corte dentro de la parte de CD (un MP3 subido a 96 kHz)
  let cliff = 0, cCD = null;
  if (info.khz >= 88) { const sua = suave(e.db, info.khz), b = f => Math.round(f / hzBin);
    cliff = Math.round(avg(sua, b(16000), b(21000)) - avg(sua, b(25000), b(28000))); r.saltoCD = cliff;
    cCD = corte(e.db.slice(0, b(22050)), info.khz); }
  const k = c.hz / 1000, kCD = cCD ? cCD.hz / 1000 : 99;
  if (cCD && cCD.seco && kCD <= 21.2) r.corte = cCD.hz; else if (cliff > 40) r.corte = 22050; // para la linea roja del grafico
  if (c.seco && k <= 17.5 || cCD && cCD.seco && kCD <= 17.5) Object.assign(r, { veredicto: 'falso', motivo: `Falso FLAC: el sonido se corta seco en ${Math.min(k, kCD).toFixed(1)} kHz (viene de un MP3/AAC)` });
  else if (cCD && cCD.seco && kCD <= 21.2) Object.assign(r, { veredicto: 'falso', motivo: `Falso hi-res: dice ${info.khz} kHz pero el sonido se corta seco en ${kCD.toFixed(1)} kHz (viene de un MP3/AAC, subido)` });
  else if (info.khz >= 88 && (cliff > 60 || k <= 22.6 || (c.seco && k <= 26))) Object.assign(r, { veredicto: 'hires', motivo: `Falso hi-res: dice ${info.khz} kHz pero no tiene sonido más allá de 22 kHz (es de CD, subido)` });
  else if (r.bitsReales && info.bits >= 24 && r.bitsReales <= 16) Object.assign(r, { veredicto: 'hires', motivo: `Falso 24 bits: dice ${info.bits} bits pero solo usa ${r.bitsReales} (es de CD, rellenado con ceros)` });
  else if (c.seco && k <= 21.2) Object.assign(r, { veredicto: 'probable', motivo: `Posible falso FLAC: corte seco en ${k.toFixed(1)} kHz (como un MP3 de 256-320 kbps o un Opus)` });
  else if (info.khz >= 88 && cliff > 40) Object.assign(r, { veredicto: 'probable', motivo: `Posible falso hi-res: casi no hay sonido más allá de 22 kHz` });
  else if (e.huecos != null && e.huecos >= 1.5) Object.assign(r, { veredicto: 'probable', motivo: `Posible falso FLAC: tiene huecos entre 10 y 16 kHz como los que deja un MP3/AAC (${e.huecos} %)` });
  else r.veredicto = 'ok';
  return decidirHuecos(r);
}
/* Pedido (13 dic): "las que tengan 5% o menos pasan a la biblioteca, las otras se rechazan".
   Los posibles falsos FLAC por huecos entre 10 y 16 kHz ya no quedan en duda: hasta 5 % pasan como buenos y con mas de 5 %
   son falso FLAC (lista Falsos Flac + Papelera, como los demas). Un corte seco dudoso que ademas tiene mas de 5 % de huecos
   tambien es falso (dos senales de MP3/AAC). Se aplica a lo nuevo y a lo que ya estaba revisado en la cache. */
const HUECOS_MAX = 5;
function decidirHuecos(r) {
  if (!r || r.veredicto !== 'probable' || r.huecos == null || !/^Posible falso FLAC/.test(r.motivo || '')) return r;
  const h = r.huecos;
  if (/tiene huecos entre 10 y 16 kHz/.test(r.motivo)) {
    if (h > HUECOS_MAX) Object.assign(r, { veredicto: 'falso', motivo: `Falso FLAC: tiene huecos entre 10 y 16 kHz como los que deja un MP3/AAC (${h} %, más de ${HUECOS_MAX} %)` });
    else { r.veredicto = 'ok'; r.motivo = `Pasa: pocos huecos entre 10 y 16 kHz (${h} %, ${HUECOS_MAX} % o menos)`; r.porHuecos = true } }
  else if (h > HUECOS_MAX) { const m = /corte seco en ([\d.]+) kHz/.exec(r.motivo);
    Object.assign(r, { veredicto: 'falso', motivo: `Falso FLAC: ${m ? `corte seco en ${m[1]} kHz` : 'corte seco'} y huecos entre 10 y 16 kHz (${h} %), como un MP3/AAC` }) }
  return r; }

if (!isMainThread) {
  parentPort.on('message', m => { let r; try { r = analizar(m.ruta) } catch (e) { r = { v: VERSION, veredicto: 'error', motivo: 'No pude leer el audio: ' + e.message } } parentPort.postMessage({ id: m.id, r }) });
} else {
/* =================== Parte del servidor =================== */
const E = process.env;
const HOME = E.USERPROFILE || os.homedir();
const ROOT = E.TV_ROOT || 'C:\\TicoVibes\\recursos\\soulseek-movil';
const MUSIC = E.TV_MUSIC || 'C:\\TicoVibes\\recursos\\Music';
const ITUNES = E.TV_ITUNES || 'https://itunes.apple.com', DEEZER = E.TV_DEEZER || 'https://api.deezer.com';
const CACHE = path.join(ROOT, 'verificar.json');
const AUD = new Set(['.flac', '.wav']);
let log = () => {}, etiquetas = async () => ({}), jsonWeb = async () => null, raices = async () => [], idDe = () => '', permitido = () => true;
let vaciarNoEra = async () => 0;
let enDescargas = () => false, apartarRutas = null, quitarRech = async () => {}, papelera = null, anotar = null, limpiarVacias = async () => {}, listasDir = '';

const lc = s => String(s).toLowerCase();
const sinTilde = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
let DB = null;
function cargar() { if (DB) return DB; try { DB = JSON.parse(fs.readFileSync(CACHE, 'utf8')) } catch { DB = {} } if (!DB.arch) DB.arch = {}; if (!DB.bien) DB.bien = {}; if (!DB.apartados) DB.apartados = []; if (!DB.reemplazos) DB.reemplazos = []; if (!DB.cambiados) DB.cambiados = []; if (!DB.falsos) DB.falsos = []; if (!DB.borrados) DB.borrados = []; for (const r of Object.values(DB.arch)) decidirHuecos(r); return DB }
let guardarT = null;
function guardar() { clearTimeout(guardarT); guardarT = setTimeout(async () => { try { const tmp = CACHE + '.tmp'; await fsp.writeFile(tmp, JSON.stringify(DB), 'utf8'); await fsp.rename(tmp, CACHE) } catch (e) { log('Revisar, no se pudo guardar: ' + e.message) } }, 2000) }
const claveDe = (p, st) => `${lc(path.resolve(p))}|${st.size}|${Math.round(st.mtimeMs)}`;

let worker = null, pend = new Map(), sec = 0;
function hilo() {
  if (worker) return worker;
  worker = new Worker(__filename);
  worker.on('message', m => { const f = pend.get(m.id); if (f) { pend.delete(m.id); f(m.r) } });
  worker.on('error', e => { log('Revisar, el hilo fallo: ' + e.message) });
  worker.on('exit', () => { worker = null; for (const f of pend.values()) f({ veredicto: 'error', motivo: 'se detuvo la revision' }); pend.clear() });
  worker.unref(); return worker; }
function analizarEnHilo(ruta) { return new Promise(ok => { const id = ++sec; pend.set(id, ok); hilo().postMessage({ id, ruta });
  setTimeout(() => { if (pend.has(id)) { pend.delete(id); ok({ veredicto: 'error', motivo: 'tardó demasiado' }); try { worker && worker.terminate() } catch {} } }, 120e3) }) }

/* Duracion en iTunes / Deezer (solo si el artista y el titulo coinciden bien) */
async function durWeb(artista, titulo) {
  const a = sinTilde(artista), t = sinTilde(titulo); if (!a || !t) return null;
  const q = encodeURIComponent(`${artista} ${titulo}`), out = [];
  const pareja = (x, y) => { const X = sinTilde(x), Y = sinTilde(y); return X && Y && (X === Y || X.startsWith(Y + ' ') || Y.startsWith(X + ' ')) };
  const it = await jsonWeb(`${ITUNES}/search?country=us&limit=10&entity=song&term=${q}`).catch(() => null);
  for (const x of (it && it.results) || []) if (x.trackTimeMillis && pareja(x.trackName, titulo) && pareja(x.artistName, artista)) out.push({ dur: Math.round(x.trackTimeMillis / 1000), de: 'iTunes' });
  const dz = await jsonWeb(`${DEEZER}/search?limit=10&q=${q}`).catch(() => null);
  for (const x of (dz && dz.data) || []) if (x.duration && pareja(x.title, titulo) && x.artist && pareja(x.artist.name, artista)) out.push({ dur: x.duration, de: 'Deezer' });
  return out.length ? out : null; }
function nombreATags(nombre) {
  const t = nombre.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\s*\d{1,3}\s*[-.)]\s*/, '');
  const m = t.split(/\s+-\s+/); return m.length >= 2 ? { artist: m[0].trim(), title: m.slice(1).join(' - ').trim() } : {}; }
async function revisarDuracion(p, r) {
  if (!r.dur) return;
  let t = await etiquetas(p).catch(() => ({})); if (!t.artist || !t.title) t = Object.assign({}, nombreATags(path.basename(p)), t.artist && t.title ? t : {});
  if (!t.artist || !t.title) return;
  const ws = await durWeb(t.artist, t.title); if (!ws) { r.web = 'sinDatos'; return }
  // si alguna version (album, sencillo, remaster) dura lo mismo (±6 s), esta bien
  const cerca = ws.reduce((m, w) => Math.abs(w.dur - r.dur) < Math.abs(m.dur - r.dur) ? w : m, ws[0]);
  r.web = { dur: cerca.dur, de: cerca.de, artista: t.artist, titulo: t.title };
  const dif = Math.abs(cerca.dur - r.dur);
  if (dif > Math.max(10, cerca.dur * 0.06)) { r.durMal = true; r.motivoDur = `No parece la canción: dura ${mm(r.dur)} y «${t.title}» de ${t.artist} dura ${mm(cerca.dur)} en ${cerca.de}` } }
const mm = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

/* Cola de trabajo: una cosa a la vez, sin apurar la compu */
const estado = { trabajando: false, donde: '', hechos: 0, total: 0, ultima: null, actual: '' };
let pedido = null;
async function listar(dirs, max = 60000) {
  const out = [];
  async function ir(d, prof) { if (prof > 9 || out.length >= max) return; let es; try { es = await fsp.readdir(d, { withFileTypes: true }) } catch { return }
    for (const e of es) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!/^(incompleto|incomplete|_No era esta|Movies|Series)$/i.test(e.name)) await ir(p, prof + 1) }
      else if (e.isFile() && AUD.has(lc(path.extname(e.name)))) out.push(p) } }
  for (const d of dirs) await ir(d, 0); return out; }
async function revisar(donde) {
  if (estado.trabajando) { pedido = donde === 'biblioteca' ? 'biblioteca' : pedido || donde; return }
  estado.trabajando = true; estado.donde = donde; estado.hechos = 0; estado.total = 0;
  try {
    if (donde !== 'biblioteca') { await pasarApartados(); try { await vaciarNoEra() } catch (e) { log('Revisar, _No era esta: ' + e.message) } }
    const db = cargar(), dirs = donde === 'biblioteca' ? [MUSIC] : await raices();
    const ps = await listar(dirs); estado.total = ps.length; const vivos = new Set();
    for (const p of ps) {
      let st; try { st = await fsp.stat(p) } catch { estado.hechos++; continue }
      // un archivo que todavia se esta bajando cambia de tamano: se deja para la proxima vuelta
      if (Date.now() - st.mtimeMs < 90e3) { estado.hechos++; continue }
      const k = claveDe(p, st); vivos.add(k);
      if (!db.arch[k] || db.arch[k].v !== VERSION && !db.bien[k]) { estado.actual = path.basename(p);
        const r = await analizarEnHilo(p); r.p = p; r.size = st.size; r.t = Date.now(); r.zona = donde;
        try { await revisarDuracion(p, r) } catch {}
        olvidarOtras(db, p, k); db.arch[k] = r; guardar();
        if (r.veredicto !== 'ok' && r.veredicto !== 'nose' || r.durMal) log(`Revisar: ${p}: ${r.motivo || ''} ${r.motivoDur || ''}`.trim());
        if (claro(r) && !db.bien[k] && enDescargas(p)) await quitarMalo(p, k, r);
        await probarReemplazo(p, st, r);
        await new Promise(z => setTimeout(z, 150)); }
      else { const r = db.arch[k]; r.p = p;
        // lo que Ordenar ya reviso (y quedo en la cache) tambien se aparta solo si es un caso claro
        if (claro(r) && !r.apartado && !db.bien[k] && enDescargas(p)) await quitarMalo(p, k, r);
        await probarReemplazo(p, st, r) }
      estado.hechos++; }
    // se olvida lo que ya no esta (movido o apartado) en la zona revisada
    for (const k of Object.keys(db.arch)) if (db.arch[k].zona === donde && !vivos.has(k)) { try { await fsp.access(db.arch[k].p) } catch { delete db.arch[k] } }
    guardar(); estado.ultima = { donde, fecha: new Date().toISOString(), archivos: ps.length };
  } catch (e) { log('Revisar, error: ' + (e && e.stack || e)) }
  finally { estado.trabajando = false; estado.actual = ''; if (pedido) { const d = pedido; pedido = null; setImmediate(() => revisar(d)) } } }

// el mismo archivo con otra fecha o tamano (se reescribio): se olvida lo de antes para no mostrarlo dos veces
function olvidarOtras(db, p, k) { const L = lc(path.resolve(p)); for (const x of Object.keys(db.arch)) if (x !== k && !db.arch[x].apartado && lc(path.resolve(db.arch[x].p)) === L) delete db.arch[x] }
const claro = r => r.veredicto === 'falso' || r.veredicto === 'hires' || !!r.durMal;
/* Para Ordenar: revisa UNA cancion antes de pasarla a la biblioteca (usa la cache; si no esta, la analiza en el hilo).
   Solo mira. Con soloCache no analiza nada: devuelve null si todavia no se reviso. */
async function revisarUna(p, o = {}) {
  const db = cargar(); let st; try { st = await fsp.stat(p) } catch { return null }
  const k = claveDe(p, st); let r = db.arch[k];
  if (r && r.v !== VERSION && !db.bien[k]) r = null; // revisado con la version vieja: se revisa otra vez
  if (!r) { if (o.soloCache) return null;
    r = await analizarEnHilo(p); r.p = p; r.size = st.size; r.t = Date.now(); r.zona = enDescargas(p) ? 'descargas' : 'biblioteca';
    try { await revisarDuracion(p, r) } catch {}
    if (/tardó demasiado|se detuvo/.test(r.motivo || '')) return { clave: k, bien: !!db.bien[k], veredicto: 'error', claro: false, motivo: r.motivo, sinCache: true };
    olvidarOtras(db, p, k); db.arch[k] = r; guardar();
    if (r.veredicto !== 'ok' && r.veredicto !== 'nose' || r.durMal) log(`Revisar (Ordenar): ${p}: ${r.motivo || ''} ${r.motivoDur || ''}`.trim()) }
  await probarReemplazo(p, st, r);
  return { clave: k, id: idDe(p), bien: !!db.bien[k], veredicto: r.veredicto, durMal: !!r.durMal, claro: claro(r), motivo: [r.motivo, r.motivoDur].filter(Boolean).join(' · '),
    corte: r.corte || 0, khz: r.khz || 0, curva: r.curva || null, bits: r.bits || 0, bitsReales: r.bitsReales || 0, huecos: r.huecos == null ? null : r.huecos }; }
async function apartarSolo(p, k, r, usted) {
  if (!apartarRutas) return false;
  const falso = ['falso', 'hires', 'probable'].includes(r.veredicto), detalle = (usted ? 'Usted la rechazó: ' : '') + ([falso ? r.motivo : r.motivoDur].filter(Boolean)[0] || r.motivo || r.motivoDur || '');
  try {
    const x = await apartarRutas([p], { motivo: falso ? 'falso' : 'cancion', auto: !usted, detalle, n: path.basename(p), size: r.size,
      cancion: r.web ? `${r.web.artista} – ${r.web.titulo}` : '' });
    const m = x.rutas && x.rutas[0]; if (!m) { log(`Revisar: no se pudo apartar ${p}: ${(x.errores[0] || {}).error || '?'}`); return false }
    if (!m.a) { // se fue a la Papelera (pedido, 13 dic: nada de _No era esta)
      const db = cargar(); for (const [kk, a] of Object.entries(db.arch)) if (lc(a.p) === lc(p)) delete db.arch[kk];
      db.borrados.unshift({ nombre: path.basename(p), motivo: detalle, cancion: r.web ? `${r.web.artista} – ${r.web.titulo}` : '', fecha: new Date().toISOString() }); db.borrados = db.borrados.slice(0, 200);
      guardar(); log(`Revisar: a la Papelera ${usted ? 'por usted' : 'solo'} ${p} (${detalle})`); return true }
    r.apartado = m.a; cargar().apartados.unshift({ de: m.de, a: m.a, clave: k, nombre: path.basename(p), size: r.size, motivo: detalle, fecha: new Date().toISOString() });
    DB.apartados = DB.apartados.slice(0, 500); guardar(); log(`Revisar: apartado ${usted ? 'por usted' : 'solo'} ${p} -> ${m.a} (${detalle})`); return true;
  } catch (e) { log(`Revisar: error al apartar ${p}: ${e.message}`); return false } }
/* ---------- Falsos FLAC: a la lista "Falsos Flac" y el archivo se borra ----------
   Pedido (12 dic): "Los falsos flacs se agregan a una lista Falsos Flac para volver a descargarlos. Los archivos se eliminan."
   Solo los que vienen de un MP3/AAC (veredicto falso, o un posible falso FLAC que usted rechazo) y que si son la cancion.
   La cancion (artista y titulo de las etiquetas o del nombre) se agrega a la lista si no estaba; despues el archivo va a la
   Papelera de Windows (de ahi se puede recuperar) y queda anotado en rechazados para que Buscar avise si vuelve a salir.
   Si no se sabe de que cancion es o no se puede borrar, se aparta a _No era esta como antes. */
const LISTA_FALSOS = 'Falsos Flac';
const esFalsoFlac = (r, usted) => !!r && !r.durMal && (r.veredicto === 'falso' || r.veredicto === 'hires' || !!usted && r.veredicto === 'probable' && /^Posible falso FLAC/.test(r.motivo || ''));
let colaL = Promise.resolve();
function enCola(f) { const x = colaL.then(f); colaL = x.catch(() => {}); return x }
function agregarALista(c) { return enCola(async () => {
  if (!listasDir) throw new Error('no sé dónde están las listas');
  const f = path.join(listasDir, LISTA_FALSOS + '.json'); let items = [];
  // si la lista existe pero no se puede leer, no se toca (para no perder lo que tiene)
  try { const v = JSON.parse(await fsp.readFile(f, 'utf8')); if (!Array.isArray(v)) throw new Error('la lista Falsos Flac no se puede leer'); items = v }
  catch (e) { if (e.code !== 'ENOENT') throw e }
  const A = sinTilde(c.artista), T = sinTilde(c.titulo);
  if (items.some(x => x && sinTilde(x.a) === A && sinTilde(x.t) === T)) return false;
  items.push({ t: c.titulo, a: c.artista });
  await fsp.mkdir(listasDir, { recursive: true }); await fsp.writeFile(f + '.tmp', JSON.stringify(items), 'utf8'); await fsp.rename(f + '.tmp', f);
  log(`Lista guardada: ${LISTA_FALSOS} (${items.length})`); return true; }) }
// p: el archivo (en Descargas o en _No era esta). Devuelve true si quedo en la lista y borrado.
async function aFalsosFlac(p, r, usted) {
  if (!papelera || !anotar) return false;
  let st; try { st = await fsp.stat(p) } catch { return false }
  const c = await cancionDe(p, r); if (!c) { log(`Revisar: falso FLAC sin artista ni título, se aparta: ${p}`); return false }
  const nueva = await agregarALista(c);
  await papelera(p);
  const detalle = (usted ? 'Usted la rechazó: ' : '') + (r.motivo || 'Falso FLAC');
  await anotar([{ n: path.basename(p), size: st.size }], { motivo: 'falso', auto: !usted, detalle: detalle + ' · se borró y pasó a la lista Falsos Flac', cancion: `${c.artista} – ${c.titulo}` })
    .catch(e => log('Rechazados, no se pudo anotar: ' + e.message));
  await limpiarVacias([path.dirname(p)]).catch(() => {});
  const db = cargar();
  for (const [k, a] of Object.entries(db.arch)) if (lc(a.p) === lc(p) || a.apartado && lc(a.apartado) === lc(p)) delete db.arch[k];
  db.reemplazos = db.reemplazos.filter(x => lc(x.falso) !== lc(p));
  db.falsos.unshift({ nombre: path.basename(p), artista: c.artista, titulo: c.titulo, nueva, motivo: detalle, fecha: new Date().toISOString() }); db.falsos = db.falsos.slice(0, 200);
  guardar(); log(`Revisar: falso FLAC ${p} -> lista ${LISTA_FALSOS} (${c.artista} - ${c.titulo}${nueva ? '' : ', ya estaba'}) y a la Papelera`); return true; }
async function quitarMalo(p, k, r, usted) {
  if (esFalsoFlac(r, usted)) { try { if (await aFalsosFlac(p, r, usted)) return true } catch (e) { log(`Revisar: no se pudo pasar a Falsos Flac ${p}: ${e.message}; se aparta`) } }
  return apartarSolo(p, k, r, usted); }
// Los falsos FLAC que ya estaban apartados en _No era esta (de antes de esta regla) tambien pasan a la lista y se borran.
const MOTIVO_FALSO = /^(Usted la rechazó: )?(Falso FLAC|Falso hi-res: .*viene de un MP3|Posible falso FLAC)/;
async function pasarApartados() {
  const db = cargar();
  for (const x of db.apartados.slice()) {
    try { await fsp.access(x.a) } catch { const i = db.apartados.indexOf(x); if (i >= 0) db.apartados.splice(i, 1); guardar(); continue }
    // Pedido (13 dic): lo que no sirve va a la Papelera. Lo que no es falso FLAC (no era la cancion) tambien sale de _No era esta.
    if (!MOTIVO_FALSO.test(x.motivo || '') || /No parece la canción/.test(x.motivo || '')) {
      if (!papelera) continue;
      try { await papelera(x.a); const i = db.apartados.indexOf(x); if (i >= 0) db.apartados.splice(i, 1);
        db.borrados.unshift({ nombre: x.nombre, motivo: x.motivo || '', fecha: new Date().toISOString() }); db.borrados = db.borrados.slice(0, 200); guardar();
        log(`Revisar: de _No era esta a la Papelera ${x.a}`) } catch (e) { log(`Revisar: no se pudo mandar a la Papelera ${x.a}: ${e.message}`) }
      continue }
    const r = { veredicto: 'falso', motivo: String(x.motivo).replace(/^Usted la rechazó: /, ''), web: (db.arch[x.clave] || {}).web };
    try { if (await aFalsosFlac(x.a, r, /^Usted/.test(x.motivo))) { const i = db.apartados.indexOf(x); if (i >= 0) db.apartados.splice(i, 1); guardar() } }
    catch (e) { log(`Revisar: no se pudo pasar a Falsos Flac ${x.a}: ${e.message}`) } } }
/* Varias dudosas de una vez (pedido, 11 dic): pasar = quedan marcadas como buenas; rechazar = se apartan a Descargas\_No era esta
   (no se borran; "Devolver" las regresa a su lugar y la cancion vuelve a Faltan, como con lo que se aparta solo). */
async function varias(claves, accion) {
  const db = cargar(), r = { hechas: 0, errores: [] };
  for (const k of claves.slice(0, 200).map(String)) {
    const x = db.arch[k]; if (!x || x.apartado) { r.errores.push({ nombre: x ? path.basename(x.p) : '?', error: 'ya no está en la lista' }); continue }
    if (!permitido(x.p)) { r.errores.push({ nombre: path.basename(x.p), error: 'fuera de las carpetas permitidas' }); continue }
    try { await fsp.access(x.p) } catch { r.errores.push({ nombre: path.basename(x.p), error: 'el archivo ya no está' }); continue }
    if (accion === 'pasar') { db.bien[k] = Date.now(); r.hechas++; log(`Revisar: marcado como bueno ${x.p}`) }
    else if (await quitarMalo(x.p, k, x, true)) r.hechas++;
    else r.errores.push({ nombre: path.basename(x.p), error: 'no se pudo apartar' }) }
  guardar(); return r; }
/* ---------- Cambiar un falso por uno bueno ----------
   Pedido (11 dic): desde el aviso o desde Ordenar se busca otra version de la cancion. Cuando baja una que pasa la revision
   (FLAC/WAV bueno, misma cancion y bajada despues de pedirlo), el falso se manda solo a la Papelera de Windows (se puede recuperar). */
const parejaN = (x, y) => { const X = sinTilde(x), Y = sinTilde(y); return !!X && !!Y && (X === Y || X.startsWith(Y + ' ') || Y.startsWith(X + ' ')) };
const artistaPrincipal = s => String(s || '').split(/\s*(?:;|\/|,|&|\s(?:feat\.?|ft\.?|featuring|con|y|x)\s)\s*/i)[0].trim();
async function cancionDe(p, r) {
  let t = await etiquetas(p).catch(() => ({})); if (!t.artist || !t.title) t = Object.assign({}, nombreATags(path.basename(p)), t.artist && t.title ? t : {});
  if ((!t.artist || !t.title) && r && r.web && r.web.artista) t = { artist: r.web.artista, title: r.web.titulo };
  return t.artist && t.title ? { artista: artistaPrincipal(t.artist), titulo: String(t.title).trim() } : null; }
async function pedirReemplazo(b) {
  const db = cargar(); let falso = null, motivo = '', r = null;
  if (b.clave != null) { r = db.arch[String(b.clave)]; if (!r) return { code: 404, obj: { error: 'ya no está en la lista' } }; falso = r.apartado || r.p; motivo = [r.motivo, r.motivoDur].filter(Boolean).join(' · ') }
  else if (b.i != null) { const x = db.apartados[+b.i]; if (!x) return { code: 404, obj: { error: 'ya no está en la lista' } }; falso = x.a; motivo = x.motivo || ''; r = db.arch[x.clave] || null }
  else return { code: 400, obj: { error: 'falta cuál' } };
  let st; try { st = await fsp.stat(falso) } catch { return { code: 404, obj: { error: 'el archivo ya no está' } } }
  const c = await cancionDe(falso, r); if (!c) return { code: 422, obj: { error: 'No sé de qué canción es (no tiene artista ni título). Búsquela a mano en Buscar.' } };
  const q = `${c.artista} ${c.titulo.replace(/\s*[\(\[](feat\.?|ft\.?|with)[^\)\]]*[\)\]]/ig, '')}`.trim();
  db.reemplazos = db.reemplazos.filter(x => !(lc(x.falso) === lc(falso)));
  db.reemplazos.unshift({ falso, size: st.size, nombre: path.basename(falso), artista: c.artista, titulo: c.titulo, motivo, fecha: Date.now() });
  db.reemplazos = db.reemplazos.slice(0, 200); guardar(); log(`Revisar: buscar otra para ${falso} (${c.artista} - ${c.titulo})`);
  return { code: 200, obj: { ok: true, q, artista: c.artista, titulo: c.titulo } }; }
let probando = false;
async function probarReemplazo(p, st, r) {
  const db = cargar(); if (!db.reemplazos.length || !r || r.veredicto !== 'ok' || r.durMal || probando) return;
  const vivos = db.reemplazos.filter(x => Date.now() - x.fecha < 30 * 86400e3 && lc(x.falso) !== lc(p) && st.mtimeMs > x.fecha - 60e3);
  if (!vivos.length) return;
  probando = true;
  try {
    const c = await cancionDe(p, r); if (!c) return;
    for (const x of vivos) {
      if (!parejaN(c.artista, x.artista) || !parejaN(c.titulo, x.titulo)) continue;
      const i = db.reemplazos.indexOf(x);
      let sf = null; try { sf = await fsp.stat(x.falso) } catch {}
      if (sf && sf.size !== x.size) { log(`Revisar: el falso ${x.falso} cambió de tamaño; no se borró`); db.reemplazos.splice(i, 1); guardar(); continue }
      if (sf) { if (!papelera) return; try { await papelera(x.falso) } catch (e) { log(`Revisar: no se pudo mandar a la Papelera ${x.falso}: ${e.message}`); continue } }
      db.reemplazos.splice(i, 1);
      for (const [k, a] of Object.entries(db.arch)) if (lc(a.p) === lc(x.falso) || a.apartado && lc(a.apartado) === lc(x.falso)) delete db.arch[k];
      db.apartados = db.apartados.filter(a => lc(a.a) !== lc(x.falso));
      db.cambiados.unshift({ nombre: x.nombre, nuevo: path.basename(p), papelera: !!sf, fecha: new Date().toISOString() }); db.cambiados = db.cambiados.slice(0, 100);
      guardar(); log(`Revisar: llegó una buena (${p}); el falso ${x.falso} ${sf ? 'se mandó a la Papelera' : 'ya no estaba'}`); }
  } finally { probando = false } }
async function devolver(i) {
  const db = cargar(), x = db.apartados[i]; if (!x) return { code: 404, obj: { error: 'ya no está en la lista' } };
  try { await fsp.access(x.a) } catch { db.apartados.splice(i, 1); guardar(); return { code: 404, obj: { error: 'ese archivo ya no está en _No era esta' } } }
  let dest = x.de; try { await fsp.access(dest); const e = path.extname(dest); dest = dest.slice(0, -e.length) + ' (devuelto)' + e } catch {}
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try { await fsp.rename(x.a, dest) } catch (e) { if (e.code !== 'EXDEV') throw e; await fsp.copyFile(x.a, dest, fs.constants.COPYFILE_EXCL); await fsp.unlink(x.a) }
  db.bien[x.clave] = Date.now();
  try { const st = await fsp.stat(dest); db.bien[claveDe(dest, st)] = Date.now() } catch {}
  await quitarRech(x.nombre, x.size).catch(() => {});
  db.apartados.splice(i, 1); guardar(); log(`Revisar: devuelto ${x.a} -> ${dest}`);
  return { code: 200, obj: { ok: true, a: dest } }; }
function sospechosos() {
  const db = cargar(), out = [];
  for (const [k, r] of Object.entries(db.arch)) {
    const malo = ['falso', 'probable', 'hires'].includes(r.veredicto) || r.durMal; if (!malo || r.apartado || db.bien[k] || !permitido(r.p)) continue;
    out.push({ id: idDe(r.p), clave: k, buscando: db.reemplazos.some(x => lc(x.falso) === lc(r.p)), nombre: path.basename(r.p), size: r.size, zona: r.zona, veredicto: r.veredicto, falso: ['falso', 'probable', 'hires'].includes(r.veredicto),
      fuerte: r.veredicto === 'falso' || r.veredicto === 'hires' || !!r.durMal, ff: esFalsoFlac(r, true) && enDescargas(r.p), motivo: [r.motivo, r.motivoDur].filter(Boolean).join(' · '), corte: r.corte || 0, khz: r.khz, dur: r.dur, web: r.web || null, t: r.t }) }
  return out.sort((a, b) => b.t - a.t); }
// Para el aviso en Buscar: nombre y tamano de lo sospechoso
function paraBuscar() { return sospechosos().map(s => ({ n: s.nombre, size: s.size, motivo: s.falso ? 'falso' : 'cancion', auto: true, suave: !s.fuerte, motivoTx: 'Revisión automática: ' + s.motivo.replace(/^Falso FLAC: /, 'falso FLAC, ').replace(/^No parece la canción: /, 'no parece la canción, '), fecha: new Date(s.t).toISOString() })) }

function enviarJson(res, code, obj) { if (res.headersSent || res.destroyed) return; const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': b.length }); res.end(b) }
function cuerpo(req) { return new Promise(ok => { const ch = []; let n = 0; req.on('data', c => { n += c.length; if (n > 64 * 1024) { ch.length = 0; req.destroy(); ok(null) } else ch.push(c) });
  req.on('end', () => { try { ok(JSON.parse(Buffer.concat(ch).toString('utf8'))) } catch { ok(null) } }); req.on('error', () => ok(null)) }) }
async function atender(req, res, u) {
  const p = u.pathname, m = req.method;
  try {
    if (p === '/api/verificar/estado' && m === 'GET') { const db = cargar();
      return enviarJson(res, 200, Object.assign({}, estado, { sospechosos: sospechosos(), revisados: Object.keys(db.arch).length,
        apartados: db.apartados.slice(0, 100).map((x, i) => ({ i, nombre: x.nombre, motivo: x.motivo, fecha: x.fecha, size: x.size, buscando: db.reemplazos.some(r => lc(r.falso) === lc(x.a)) })),
        reemplazos: db.reemplazos.map((x, i) => ({ i, nombre: x.nombre, artista: x.artista, titulo: x.titulo, fecha: new Date(x.fecha).toISOString() })),
        cambiados: db.cambiados.slice(0, 20), lista: LISTA_FALSOS, falsos: db.falsos.slice(0, 30), borrados: db.borrados.slice(0, 30) })) }
    if (p === '/api/verificar/revisar' && m === 'POST') { const b = await cuerpo(req) || {}; revisar(b.donde === 'biblioteca' ? 'biblioteca' : 'descargas'); return enviarJson(res, 200, { ok: true }) }
    if (p === '/api/verificar/devolver' && m === 'POST') { if (req.headers['x-ticovibes'] !== '1') return enviarJson(res, 403, { error: 'falta confirmar' });
      const b = await cuerpo(req) || {}; const r = await devolver(+b.i); return enviarJson(res, r.code, r.obj) }
    if (p === '/api/verificar/curva' && m === 'GET') { const db = cargar(), k = String(u.searchParams.get('clave') || ''), r = db.arch[k];
      if (!r) return enviarJson(res, 404, { error: 'ya no está en la lista' });
      if (!r.curva) { try { await fsp.access(r.p) } catch { return enviarJson(res, 404, { error: 'el archivo ya no está' }) }
        const x = await analizarEnHilo(r.p); if (x.curva) { r.curva = x.curva; r.corte = x.corte || r.corte; r.bitsReales = x.bitsReales; r.huecos = x.huecos; guardar() } }
      return r.curva ? enviarJson(res, 200, { curva: r.curva, corte: r.corte || 0, khz: r.khz || 0, bits: r.bits || 0, bitsReales: r.bitsReales || 0, huecos: r.huecos == null ? null : r.huecos }) : enviarJson(res, 404, { error: 'no se pudo sacar el gráfico' }) }
    if (p === '/api/verificar/reemplazar' && m === 'POST') { const b = await cuerpo(req) || {}; const r = await pedirReemplazo(b); return enviarJson(res, r.code, r.obj) }
    if (p === '/api/verificar/reemplazar/cancelar' && m === 'POST') { const b = await cuerpo(req) || {}; const db = cargar();
      if (!db.reemplazos[+b.i]) return enviarJson(res, 404, { error: 'ya no está en la lista' }); db.reemplazos.splice(+b.i, 1); guardar(); return enviarJson(res, 200, { ok: true }) }
    if (p === '/api/verificar/varias' && m === 'POST') { if (req.headers['x-ticovibes'] !== '1') return enviarJson(res, 403, { error: 'falta confirmar' });
      const b = await cuerpo(req) || {}; if (!Array.isArray(b.claves) || !b.claves.length || !['pasar', 'rechazar'].includes(b.accion)) return enviarJson(res, 400, { error: 'no escogió nada' });
      return enviarJson(res, 200, await varias(b.claves, b.accion)) }
    if (p === '/api/verificar/descartar' && m === 'POST') { const b = await cuerpo(req) || {}; const db = cargar();
      if (!b.clave || !db.arch[b.clave]) return enviarJson(res, 404, { error: 'ya no está en la lista' });
      db.bien[String(b.clave)] = Date.now(); guardar(); log(`Revisar: marcado como bueno ${db.arch[b.clave].p}`); return enviarJson(res, 200, { ok: true }) }
    return enviarJson(res, 404, { error: 'no existe' });
  } catch (e) { log('Revisar, error: ' + (e && e.stack || e)); return enviarJson(res, 500, { error: 'error interno: ' + (e && e.message) }) } }

module.exports = function (o) {
  if (o && o.log) log = o.log; if (o && o.etiquetas) etiquetas = o.etiquetas; if (o && o.jsonWeb) jsonWeb = o.jsonWeb;
  if (o && o.raices) raices = o.raices; if (o && o.idDe) idDe = o.idDe; if (o && o.permitido) permitido = o.permitido;
  if (o && o.enDescargas) enDescargas = o.enDescargas; if (o && o.apartarRutas) apartarRutas = o.apartarRutas; if (o && o.quitarRech) quitarRech = o.quitarRech; if (o && o.papelera) papelera = o.papelera;
  if (o && o.vaciarNoEra) vaciarNoEra = o.vaciarNoEra;
  if (o && o.anotar) anotar = o.anotar; if (o && o.limpiarVacias) limpiarVacias = o.limpiarVacias; if (o && o.listas) listasDir = o.listas;
  // las descargas nuevas se revisan solas: al minuto de arrancar y despues cada 10 minutos
  if (!E.TV_SIN_REVISAR) { setTimeout(() => revisar('descargas'), 60e3).unref(); setInterval(() => revisar('descargas'), 10 * 60e3).unref() }
  return { atender, sospechosos, paraBuscar, revisar, revisarUna, analizar, pcmParaReconocer }; };
module.exports.analizar = analizar;
}
