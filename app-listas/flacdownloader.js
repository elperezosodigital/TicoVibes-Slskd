// Descarga interactiva en Chrome del servidor. Las verificaciones quedan visibles
// para que la persona pueda completarlas en Perezoso Remoto.
'use strict';
const fs = require('fs').promises, path = require('path'), os = require('os'), crypto = require('crypto');

const BASE = 'https://flacdownloader.com';

async function consultar(q, fetcher) {
  const url = new URL('/api/qobuz/search', BASE);
  url.searchParams.set('q', q);
  url.searchParams.set('offset', '0');
  const response = await fetcher(url, { signal: AbortSignal.timeout(12000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Flac Downloader respondio ${response.status}`);
  const data = await response.json();
  if (data.error || !Array.isArray(data.tracks)) throw new Error('Flac Downloader no devolvio resultados validos');
  return data.tracks;
}

async function buscar(consulta, { fetcher = fetch } = {}) {
  const q = String(consulta || '').replace(/\s+/g, ' ').trim().slice(0, 150);
  if (!q) return [];
  let tracks = await consultar(q, fetcher);
  // Algunas consultas "artista + titulo" no devuelven nada, aunque el titulo si existe.
  const palabras = q.split(' ');
  if (!tracks.length && palabras.length > 2) tracks = await consultar(palabras.slice(-2).join(' '), fetcher);
  return tracks.slice(0, 80).filter(t => t && t.id && t.title && t.artist).map(t => ({
    id: String(t.id), titulo: String(t.title).slice(0, 200), artista: String(t.artist).slice(0, 200),
    album: String(t.album || '').slice(0, 200), duracion: Number(t.durationMs || 0),
    portada: /^https:\/\//.test(t.cover || '') ? t.cover : '',
    bits: Number(t.bitDepth || 0), khz: Number(t.samplingRate || 0), url: String(t.url || '')
  }));
}

const trabajos = new Map();
let cola = Promise.resolve();
function estado(id) { const t = trabajos.get(id); return t && { id: t.id, estado: t.estado, mensaje: t.mensaje, archivo: t.archivo }; }
function cambiar(t, estado, mensaje) { t.estado = estado; t.mensaje = mensaje; t.fecha = Date.now(); }
setInterval(() => { for (const [id, t] of trabajos) if (Date.now() - t.fecha > 6 * 3600e3 && !['cola', 'navegando', 'verificacion', 'descargando'].includes(t.estado)) trabajos.delete(id) }, 600000).unref();

async function descargar(resultado, { log = () => {} } = {}) {
  const artista = String(resultado.artista || '').trim();
  if (!artista || !resultado.titulo) throw new Error('La cancion ya no esta disponible');
  try { require.resolve('playwright-core') } catch { throw new Error('Falta Playwright: ejecute npm install en soulseek-movil') }
  const t = { id: crypto.randomUUID(), estado: 'cola', mensaje: 'En espera del navegador', fecha: Date.now(), archivo: '' };
  trabajos.set(t.id, t);
  cola = cola.catch(() => {}).then(async () => {
    try { await ejecutar(t, { artista, titulo: String(resultado.titulo).trim() }); }
    catch (e) { cambiar(t, 'error', e.message || 'No se pudo descargar'); log(`FLAC Downloader fallo: ${e.message}`) }
  });
  return { trabajo: t.id };
}

async function ejecutar(t, pista) {
  const { chromium } = require('playwright-core');
  const chrome = process.env.TV_FLAC_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
  const perfil = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'TicoVibes', 'Chrome-FLAC');
  const destino = process.env.TV_DESCARGAS || path.join(process.env.USERPROFILE || os.homedir(), 'Downloads');
  await fs.mkdir(destino, { recursive: true });
  cambiar(t, 'navegando', 'Buscando la pista en Chrome del servidor');
  const context = await chromium.launchPersistentContext(perfil, { executablePath: chrome, headless: false, acceptDownloads: true });
  try {
    const page = context.pages()[0] || await context.newPage();
    const url = new URL(BASE); url.searchParams.set('q', `${pista.artista} ${pista.titulo}`);
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 45000 });
    const limite = Date.now() + 6 * 60000;
    let elegido = false, formato = false, descarga;
    while (Date.now() < limite) {
      const texto = await page.locator('body').innerText().catch(() => '');
      // El sitio puede mostrar este error tras intentar la comprobación. No
      // es una verificación pendiente: esperar al usuario no la resuelve.
      if (/no pudimos verificar que eres humano|verification failed|error en la descarga/i.test(texto)) {
        throw new Error('FLAC Downloader rechazó la verificación de seguridad. Abrí Chrome en el servidor, revisá el aviso del sitio y volvé a intentar la descarga.');
      }
      if (/verify you are human|verifica que eres humano|checking your browser|just a moment|cloudflare/i.test(texto)) {
        cambiar(t, 'verificacion', 'Completá la verificación en Chrome del servidor; continuaré automáticamente');
        await page.waitForTimeout(2000); continue;
      }
      if (!elegido) {
        // El sitio usa <a> sin href para navegar con JavaScript; no tiene
        // rol accesible de enlace aunque muestre el texto "Descargar".
        const enlaces = page.locator('a').filter({ hasText: /^Descargar$/i });
        const n = await enlaces.count();
        for (let i = 0; i < Math.min(n, 50); i++) {
          const enlace = enlaces.nth(i);
          // Se verifica el texto del bloque de la pista; nunca se descarga
          // una coincidencia distinta solo porque sea el primer resultado.
          const coincide = await enlace.evaluate((el, pista) => {
            let p = el.parentElement;
            const normal = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
            for (let j = 0; p && j < 6; j++, p = p.parentElement) {
              const s = p.innerText || '';
              if (s.length > 700) break;
              if (normal(s).includes(normal(pista.artista)) && normal(s).includes(normal(pista.titulo))) return true;
            }
            return false;
          }, pista).catch(() => false);
          if (coincide) {
            await enlace.click(); elegido = true; cambiar(t, 'navegando', 'Pista encontrada; eligiendo FLAC'); break;
          }
        }
        if (!elegido && /no results|sin resultados|no se encontraron/i.test(texto)) throw new Error('La pista no aparece en la búsqueda de FLAC Downloader');
      } else if (!formato) {
        const flac = page.getByRole('button', { name: /flac/i }).first();
        if (await flac.isVisible().catch(() => false)) {
          descarga = page.waitForEvent('download', { timeout: 6 * 60000 });
          descarga.catch(() => {});
          await flac.click(); formato = true; cambiar(t, 'descargando', 'Solicitando el archivo FLAC');
        }
      } else {
        const d = await Promise.race([descarga.then(x => ({ d: x }), e => ({ error: e })), page.waitForTimeout(2000).then(() => null)]);
        if (d && d.error) throw new Error('El sitio no entregó el archivo FLAC');
        if (d && d.d) {
          const error = await d.d.failure(); if (error) throw new Error('La descarga falló: ' + error);
          const nombre = path.basename(d.d.suggestedFilename()).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
          if (!/\.flac$/i.test(nombre)) throw new Error('El sitio entregó otro formato en vez de FLAC');
          let archivo = path.join(destino, nombre);
          for (let i = 2; await fs.stat(archivo).then(() => true, () => false); i++) archivo = path.join(destino, nombre.replace(/\.flac$/i, ` (${i}).flac`));
          await d.d.saveAs(archivo);
          const fd = await fs.open(archivo, 'r'); let firma = Buffer.alloc(4);
          try { await fd.read(firma, 0, 4, 0) } finally { await fd.close() }
          if (firma.toString() !== 'fLaC') throw new Error('El archivo recibido no tiene cabecera FLAC; revise ' + archivo);
          t.archivo = path.basename(archivo); cambiar(t, 'listo', 'FLAC descargado en Windows. Ya podés tocar Ordenar'); return;
        }
      }
      await page.waitForTimeout(1000);
    }
    throw new Error('Se agotó la espera. Revisá Chrome del servidor y volvé a intentar');
  } finally { await context.close().catch(() => {}) }
}

module.exports = { buscar, descargar, estado };
