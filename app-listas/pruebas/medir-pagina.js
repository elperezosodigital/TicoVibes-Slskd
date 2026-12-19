// Mide la página de TicoVibes Listas en un navegador de verdad (Chromium con Playwright), como si fuera el celular:
// cuánto tarda en pintar, cuántos datos gasta en un minuto abierta y cuánto trabaja el procesador.
// Uso: node medir-pagina.js http://127.0.0.1:8765 [segundos, 60]
'use strict';
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8765', SEG = +(process.argv[3] || 60);
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 }); const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page); await cdp.send('Network.enable'); await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });   // un celular es unas 4 veces más lento que esta máquina
  let bytes = 0, pedidos = 0; const porRuta = {}; const urls = {};
  cdp.on('Network.requestWillBeSent', e => { urls[e.requestId] = new URL(e.request.url).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id') });
  cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; pedidos++; const k = urls[e.requestId] || '?'; porRuta[k] = (porRuta[k] || 0) + e.encodedDataLength });
  const errores = []; page.on('pageerror', e => errores.push(String(e.message).slice(0, 200)));
  const out = {};
  // Primera vez: prepara "mis descargas" (300 canciones pedidas) para que la página tenga que seguirlas en vivo
  await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForFunction(() => typeof LIST !== 'undefined' && LIST.length > 0 && LIB.size > 0, null, { timeout: 20000 });
  await page.evaluate(() => localStorage.setItem('tv-lista', JSON.stringify('Hernan'))); await page.reload(); await page.waitForFunction(() => typeof LIST !== 'undefined' && LISTA === 'Hernan' && LIST.length > 0 && LIB.size > 0, null, { timeout: 20000 });
  await page.evaluate(async () => { const us = await (await fetch('/api/v0/transfers/downloads', { cache: 'no-store' })).json(); const xs = []; for (const u of us) for (const d of u.directories) for (const f of d.files) xs.push({ username: u.username, filename: f.filename });
    const m = {}; let i = 0; for (const s of LIST) { if (i >= 300) break; if (estado(s)[0] !== 'falta') continue; m[keyOf(s)] = { username: xs[i].username, filename: xs[i].filename }; i++ }
    localStorage.setItem('tv-mine', JSON.stringify(m)); localStorage.setItem('tv-lista', JSON.stringify('Hernan')) });
  // Abrir la página (ya con caché del navegador, como la segunda vez que se abre en el celular)
  bytes = 0; pedidos = 0; for (const k in porRuta) delete porRuta[k];
  const t0 = Date.now(); await page.goto(BASE + '/', { waitUntil: 'load' }); await page.waitForFunction(() => typeof LIST !== 'undefined' && LIST.length > 0 && LIB.size > 0 && document.querySelectorAll('#lista .item').length > 0, null, { timeout: 20000 });
  out.abrir_ms = Date.now() - t0; out.abrir_bytes = bytes; out.canciones = await page.evaluate(() => LIST.length);
  await page.waitForTimeout(6000);
  // Tiempo de cada pintada (promedio de 10)
  const medir = f => page.evaluate(async f => { const fn = eval(f); const ts = []; for (let i = 0; i < 10; i++) { const t = performance.now(); await fn(); ts.push(performance.now() - t) } ts.sort((a, b) => a - b); return +ts[5].toFixed(2) }, f);
  out.pintarLista_todas_ms = await page.evaluate(async () => { FILT = 'todas'; const ts = []; for (let i = 0; i < 10; i++) { const t = performance.now(); pintarLista(); document.body.offsetHeight; ts.push(performance.now() - t) } ts.sort((a, b) => a - b); return +ts[5].toFixed(2) });
  out.pintarLista_faltan_ms = await page.evaluate(async () => { FILT = 'faltan'; const ts = []; for (let i = 0; i < 10; i++) { const t = performance.now(); pintarLista(); document.body.offsetHeight; ts.push(performance.now() - t) } ts.sort((a, b) => a - b); return +ts[5].toFixed(2) });
  out.refrescarLista_ms = await medir('() => refrescarLista()');
  out.cargarLib_ms = await medir('() => cargarLib()');
  out.cargarDescargas_ms = await medir('async () => { await cargarDescargas(); document.body.offsetHeight }');
  // Un rato con la página abierta en Listas, sin tocar nada
  const m0 = (await cdp.send('Performance.getMetrics')).metrics.reduce((o, m) => (o[m.name] = m.value, o), {});
  bytes = 0; pedidos = 0; for (const k in porRuta) delete porRuta[k];
  await page.waitForTimeout(SEG * 1000);
  const m1 = (await cdp.send('Performance.getMetrics')).metrics.reduce((o, m) => (o[m.name] = m.value, o), {});
  out.quieta = { segundos: SEG, pedidos, kb: Math.round(bytes / 1024), mb_por_hora: +(bytes / 1048576 * 3600 / SEG).toFixed(1), procesador_ms: Math.round((m1.TaskDuration - m0.TaskDuration) * 1000), procesador_pct: +((m1.TaskDuration - m0.TaskDuration) / SEG * 100).toFixed(1),
    porRuta: Object.fromEntries(Object.entries(porRuta).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => [k, Math.round(v / 1024) + ' KB'])) };
  // Lo mismo en la pestaña Descargas
  await page.evaluate(() => go('desc')); await page.waitForTimeout(3000);
  const d0 = (await cdp.send('Performance.getMetrics')).metrics.reduce((o, m) => (o[m.name] = m.value, o), {}); bytes = 0; pedidos = 0;
  await page.waitForTimeout(Math.min(SEG, 30) * 1000);
  const d1 = (await cdp.send('Performance.getMetrics')).metrics.reduce((o, m) => (o[m.name] = m.value, o), {});
  out.quieta_en_descargas = { segundos: Math.min(SEG, 30), pedidos, kb: Math.round(bytes / 1024), procesador_pct: +((d1.TaskDuration - d0.TaskDuration) / Math.min(SEG, 30) * 100).toFixed(1) };
  out.estados = await page.evaluate(() => { go('listas'); const c = {}; for (const s of LIST) { const e = estado(s)[1].replace(/\d+%/, 'N%'); c[e] = (c[e] || 0) + 1 } return c });
  out.errores_de_la_pagina = errores;
  console.log(JSON.stringify(out, null, 1)); await b.close();
})().catch(e => { console.error(e); process.exit(1) });
