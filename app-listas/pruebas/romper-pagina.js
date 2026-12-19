// Intenta romper la PÁGINA del celular (en un navegador de verdad) y anota qué aguanta.
// Uso: node romper-pagina.js http://127.0.0.1:8765 http://127.0.0.1:5031 (falso slskd)
'use strict';
const { chromium } = require('playwright'); const http = require('http');
const [BASE, FALSO] = process.argv.slice(2);
const get = u => new Promise(ok => http.get(u, r => { r.resume(); r.on('end', ok) }).on('error', ok));
const post = (ruta, cuerpo) => new Promise(ok => { const u = new URL(BASE + ruta); const r = http.request({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(cuerpo) } }, x => { x.resume(); x.on('end', ok) }); r.on('error', ok); r.end(cuerpo) });
(async () => {
  const b = await chromium.launch(); const out = []; const anota = (ok, n, det) => { out.push(ok); console.log(`${ok ? 'AGUANTA ' : 'SE ROMPE'}  ${n}\n          ${det}`) };
  const nueva = async (antes) => { const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const page = await ctx.newPage(); const errores = []; page.on('pageerror', e => errores.push(String(e.message).slice(0, 120)));
    await page.route('**/api/portada**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"url":null}' }));
    if (antes) { await page.goto(BASE + '/manifest.json'); await page.evaluate(antes) }
    await page.goto(BASE + '/'); return { page, errores, ctx } };
  const lista = page => page.waitForFunction(() => typeof LIST !== 'undefined' && LIST.length > 0 && document.querySelectorAll('#lista .item').length > 0, null, { timeout: 8000 }).then(() => true, () => false);

  // 36. Datos guardados en el celular dañados
  { const malos = [['tv-mine', '{'], ['tv-mine', '[]'], ['tv-mine', '"texto"'], ['tv-mine', '{"x|y":null,"a|b":5}'], ['tv-portadas', '5'], ['tv-lista', '{"a":1}'], ['tv-noera', 'null'], ['tv-tema', '"no-existe"'], ['tv-ack', '[1,2,3]']]; const fallan = [];
    for (const [k, v] of malos) { const { page, errores, ctx } = await nueva(`localStorage.clear();localStorage.setItem(${JSON.stringify(k)},${JSON.stringify(v)})`); const ok = await lista(page); await page.waitForTimeout(5000); if (!ok || errores.length) fallan.push(`${k}=${v}: ${ok ? '' : 'no pinta la lista; '}${errores[0] || ''}`); await ctx.close() }
    anota(!fallan.length, '36. Datos guardados en el celular dañados (9 casos)', fallan.length ? fallan.join(' | ') : 'en los 9 casos la página abrió y pintó la lista sin errores') }

  // 37. Nombres con trampa (HTML) que vienen de otros usuarios de Soulseek y de las listas
  { await get(FALSO + '/_ctl?xss=1'); await post('/listas/Trampa', JSON.stringify([{ t: '<img src=x onerror="window.__xss=7">', a: '"><script>window.__xss=8</script>' }, { t: 'Normal', a: "O'Brien <b>negrita</b>" }]));
    const { page, errores, ctx } = await nueva(`localStorage.clear();localStorage.setItem('tv-lista','"Trampa"')`); await lista(page);
    await page.evaluate(async () => { go('desc'); await cargarDescargas(); go('listas'); const bt = document.querySelector('#lista .item button.mini'); if (bt) bt.click(); await new Promise(r => setTimeout(r, 9000)); const b2 = document.querySelector('#lista .item button.mini'); if (b2) b2.click(); await new Promise(r => setTimeout(r, 500)); go('desc'); await new Promise(r => setTimeout(r, 500)) });
    const r = await page.evaluate(() => ({ x: window.__xss || 0, imgs: document.querySelectorAll('img[src="x"]').length, scripts: [...document.querySelectorAll('script')].filter(s => /__xss/.test(s.textContent) && s.textContent.length < 200).length, texto: document.body.innerText.includes('<img src=x') }));
    await get(FALSO + '/_ctl?xss=0'); anota(r.x === 0 && r.imgs === 0 && r.scripts === 0 && r.texto, '37. Nombres con HTML tramposo (de Soulseek, de resultados y de una lista)', `código ajeno ejecutado: ${r.x ? 'SÍ' : 'no'}; etiquetas coladas en la página: ${r.imgs + r.scripts}; se ven como texto: ${r.texto ? 'sí' : 'no'}; errores: ${errores.length}`); await ctx.close() }

  // 38. El server deja de contestar con la página abierta, y vuelve
  { const { page, errores, ctx } = await nueva(`localStorage.clear();localStorage.setItem('tv-lista','"Hernan"')`); await lista(page); const antes = await page.evaluate(() => document.querySelectorAll('#lista .item').length);
    await page.route('**/*', r => r.abort()); await page.evaluate(() => { go('desc'); go('listas') }); await page.waitForTimeout(13000); const durante = await page.evaluate(() => document.querySelectorAll('#lista .item').length);
    await page.unroute('**/*'); await page.waitForTimeout(9000); const despues = await page.evaluate(async () => { await cargarLib(true); pintarLista(); return document.querySelectorAll('#lista .item').length });
    anota(durante === antes && despues === antes && !errores.length, '38. El server deja de contestar 13 s con la página abierta, y vuelve', `renglones antes ${antes}, sin server ${durante}, al volver ${despues}; errores de la página: ${errores.length} ${errores[0] || ''}`); await ctx.close() }

  // 39. El server contesta basura o errores a todo
  { const { page, errores, ctx } = await nueva(`localStorage.clear();localStorage.setItem('tv-lista','"Hernan"')`); await lista(page);
    await page.route('**/api/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '<html>no soy json' })); await page.route('**/lib**', r => r.fulfill({ status: 500, body: 'boom' }));
    await page.evaluate(() => { go('desc') }); await page.waitForTimeout(6000); await page.evaluate(() => { go('listas') }); await page.waitForTimeout(6000); const n = await page.evaluate(() => document.querySelectorAll('#lista .item').length);
    anota(n > 0 && !errores.length, '39. El server contesta basura a todo durante 12 s', `la lista sigue en pantalla (${n} renglones); errores sin atrapar en la página: ${errores.length} ${errores[0] || ''}`); await ctx.close() }

  // 40. Lista de 5000 canciones
  { await post('/listas/Cinco mil', JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ t: 'Canción número ' + i, a: 'Artista ' + (i % 300) }))));
    const { page, errores, ctx } = await nueva(`localStorage.clear();localStorage.setItem('tv-lista','"Cinco mil"')`); const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); const ok = await lista(page);
    const ms = await page.evaluate(() => { FILT = 'todas'; const ts = []; for (let i = 0; i < 5; i++) { const t = performance.now(); pintarLista(); document.body.offsetHeight; ts.push(performance.now() - t) } ts.sort((a, b) => a - b); return Math.round(ts[2]) });
    const tecla = await page.evaluate(() => { const f = document.querySelector('#filtro'); const t = performance.now(); for (const c of ['c', 'ca', 'can', 'canc']) { f.value = c; f.dispatchEvent(new Event('input')); document.body.offsetHeight } return Math.round((performance.now() - t) / 4) });
    anota(ok && ms < 250 && !errores.length, '40. Lista de 5000 canciones en un celular (procesador 4 veces más lento)', `abre: ${ok ? 'sí' : 'NO'}; volver a pintar toda la lista: ${ms} ms; cada letra en el buscador: ${tecla} ms (más de 250 ms se siente trabado)`); await ctx.close() }

  // 41. La página en segundo plano (pantalla apagada u otra app) sigue pidiendo datos
  { const { page, errores, ctx } = await nueva(`localStorage.clear();localStorage.setItem('tv-lista','"Hernan"');localStorage.setItem('tv-mine','{"faltaamor0|otro0":{"username":"usuario0","filename":"x"}}')`); await lista(page); await page.waitForTimeout(5000);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { get: () => true, configurable: true }); Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')) });
    let n = 0; const cuenta = r => { if (!/portada/.test(r.url())) n++ }; page.on('request', cuenta); await page.waitForTimeout(20000); const oculta = n; n = 0;
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { get: () => false, configurable: true }); Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }); await page.waitForTimeout(1500);
    anota(oculta === 0 && n > 0, '41. La página en segundo plano 20 s (pantalla apagada u otra app)', `pedidos al server mientras nadie la ve: ${oculta} (debe ser 0); al volver se pone al día sola: ${n > 0 ? 'sí, en menos de 1,5 s' : 'no hasta la siguiente vuelta'}`); await ctx.close() }

  // 42. Un toque justo cuando la lista se vuelve a pintar (cada 4 s)
  { await get(FALSO + '/_ctl?avanza=1'); const { page, errores, ctx } = await nueva(`localStorage.clear();localStorage.setItem('tv-lista','"Hernan"')`); await lista(page);
    await page.evaluate(async () => { const us = await (await fetch('/api/v0/transfers/downloads', { cache: 'no-store' })).json(); const xs = []; for (const u of us) for (const d of u.directories) for (const f of d.files) xs.push({ username: u.username, filename: f.filename, st: f.state });
      const m = {}; let i = 0; for (const s of LIST) { if (i >= 300) break; if (estado(s)[0] !== 'falta') continue; m[keyOf(s)] = { username: xs[i].username, filename: xs[i].filename }; i++ } MINE = m; store('tv-mine', m); document.querySelector('#chips .chip[data-f="todas"]').click() });
    await page.waitForTimeout(4500);
    // Se guarda el renglón que está en pantalla y se mira si sigue siendo EL MISMO elemento después de dos vueltas de refresco
    const r = await page.evaluate(async () => { const quieto = [...document.querySelectorAll('#lista .item')].find(e => /Ya está/.test(e.textContent)); const y0 = window.scrollY; quieto.dataset.marca = '1'; await new Promise(r => setTimeout(r, 9000)); return { mismo: document.contains(quieto), y: window.scrollY === y0 } });
    await get(FALSO + '/_ctl?avanza=0'); anota(r.mismo && !errores.length, '42. La lista se vuelve a armar entera cada 4 s mientras hay descargas', `un renglón que no cambió ${r.mismo ? 'sigue siendo el mismo en pantalla (no se rehízo)' : 'fue borrado y vuelto a crear (un toque a medias se pierde, la portada parpadea)'} tras 2 vueltas`); await ctx.close() }

  console.log(`\n${out.filter(Boolean).length} de ${out.length} aguantan`); await b.close(); process.exit(0);
})().catch(e => { console.error(e); process.exit(1) });
