// Comprueba que la página nueva muestra EXACTAMENTE lo mismo que la anterior con los mismos datos
// (mismos renglones, mismos estados, mismos botones), y que pintar "solo lo que cambió" da lo mismo que pintar todo.
// Uso: node igual-que-antes.js http://127.0.0.1:8801 (anterior) http://127.0.0.1:8802 (nueva) http://127.0.0.1:5031 (falso slskd)
'use strict';
const { chromium } = require('playwright'); const http = require('http');
const [ANTES, NUEVA, FALSO] = process.argv.slice(2);
const get = u => new Promise(ok => http.get(u, r => { r.resume(); r.on('end', ok) }).on('error', ok));
const limpio = h => h.replace(/\s+/g, ' ').replace(/ style="content-visibility[^"]*"/g, '');
async function abrir(b, base, capturas) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 }); const page = await ctx.newPage();
  await page.route('**/api/portada**', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"url":null}' }));
  await page.route('**/api/escuchar/ubicar', r => r.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  const errores = []; page.on('pageerror', e => errores.push(String(e.message)));
  await page.goto(base + '/'); await page.waitForFunction(() => typeof LIST !== 'undefined' && LIST.length > 0 && LIB.size > 0, null, { timeout: 20000 });
  await page.evaluate(() => localStorage.setItem('tv-lista', JSON.stringify('Hernan'))); await page.reload(); await page.waitForFunction(() => typeof LIST !== 'undefined' && LISTA === 'Hernan' && LIST.length > 0 && LIB.size > 0, null, { timeout: 20000 });
  await page.evaluate(async () => { const us = await (await fetch('/api/v0/transfers/downloads', { cache: 'no-store' })).json(); const xs = []; for (const u of us) for (const d of u.directories) for (const f of d.files) xs.push({ username: u.username, filename: f.filename });
    const m = {}; let i = 0; for (const s of LIST) { if (i >= 300) break; if (estado(s)[0] !== 'falta') continue; m[keyOf(s)] = { username: xs[i].username, filename: xs[i].filename }; i++ }
    localStorage.setItem('tv-mine', JSON.stringify(m)); localStorage.setItem('tv-lista', JSON.stringify('Hernan')) });
  await page.goto(base + '/'); await page.waitForFunction(() => typeof LIST !== 'undefined' && LIST.length > 0 && LIB.size > 0 && XFERS.length > 0, null, { timeout: 20000 });
  await page.waitForTimeout(5000);
  return { page, errores }; }
const foto = page => page.evaluate(async () => { const o = {};
  for (const f of ['faltan', 'todas', 'ok', 'dl', 'ord']) { const c = document.querySelector(`#chips .chip[data-f="${f}"]`); if (c) c.click(); else { FILT = f; pintarLista() } o['lista:' + f] = document.querySelector('#lista').innerHTML; o['encabezado:' + f] = document.querySelector('#stats').innerHTML }
  document.querySelector('#filtro').value = 'amor'; document.querySelector('#filtro').dispatchEvent(new Event('input')); o['filtro:amor'] = document.querySelector('#lista').innerHTML;
  document.querySelector('#filtro').value = ''; document.querySelector('#filtro').dispatchEvent(new Event('input'));
  go('desc'); await cargarDescargas(); o['descargas'] = document.querySelector('#descargas').innerHTML; go('listas'); return o });
(async () => {
  await get(FALSO + '/_ctl?avanza=0'); const b = await chromium.launch(); let mal = 0; const ok = (c, t) => { console.log((c ? 'IGUAL    ' : 'DISTINTO ') + t); if (!c) mal++ };
  const A = await abrir(b, ANTES), N = await abrir(b, NUEVA); const fa = await foto(A.page), fn = await foto(N.page);
  for (const k of Object.keys(fa)) { const x = limpio(fa[k]), y = limpio(fn[k]); ok(x === y, `${k} (${(x.match(/class="(item|res)"/g) || []).length} renglones)`);
    if (x !== y) { let i = 0; while (x[i] === y[i]) i++; console.log('   antes: …' + x.slice(Math.max(0, i - 60), i + 120) + '\n   nueva: …' + y.slice(Math.max(0, i - 60), i + 120)) } }
  // Capturas de las dos para comparar a la vista (punto por punto)
  for (const [n, f] of [['listas', () => { document.querySelector('#chips .chip[data-f="todas"]')?.click(); window.scrollTo(0, 0) }], ['listas-abajo', () => window.scrollTo(0, 4000)], ['descargas', () => { go('desc'); window.scrollTo(0, 0) }], ['descargas-abajo', () => window.scrollTo(0, 6000)]]) {
    const im = []; for (const P of [A.page, N.page]) { await P.evaluate(f); await P.waitForTimeout(1800); im.push(await P.screenshot()) }
    ok(im[0].equals(im[1]), `captura de ${n}: ${im[0].equals(im[1]) ? 'idéntica punto por punto' : 'cambia'}`);
    if (process.env.CAPTURAS) { require('fs').writeFileSync(`${process.env.CAPTURAS}/${n}-antes.png`, im[0]); require('fs').writeFileSync(`${process.env.CAPTURAS}/${n}-nueva.png`, im[1]) } }
  // En vivo: las descargas avanzan; lo pintado por partes debe ser igual a pintarlo todo de nuevo
  await N.page.evaluate(() => { go('listas'); document.querySelector('#chips .chip[data-f="todas"]')?.click() }); await get(FALSO + '/_ctl?avanza=1'); let iguales = 0, cambios = 0, antes = '';
  for (let i = 0; i < 6; i++) { await N.page.waitForTimeout(4300); const r = await N.page.evaluate(() => { const parcial = document.querySelector('#lista').innerHTML; FILAS = null; pintarLista(); return { igual: parcial === document.querySelector('#lista').innerHTML, pct: [...document.querySelectorAll('#lista .badge.dl')].map(x => x.textContent).join(',') } });
    if (r.igual) iguales++; if (r.pct !== antes) cambios++; antes = r.pct }
  ok(iguales === 6 && cambios >= 4, `en vivo, 6 vueltas de 4 s con 100 descargas avanzando: los porcentajes cambiaron ${cambios} veces y lo pintado por partes fue igual a pintar todo en ${iguales} de 6`);
  // Una descarga termina: la canción pasa sola a "Por ordenar"
  const idx = await N.page.evaluate(() => XFERS.findIndex(x => /InProgress/.test(x.state) && cancionDe(x))); const tit = await N.page.evaluate(i => cancionDe(XFERS[i]).t, idx);
  await get(FALSO + '/_ctl?termina=' + idx); await N.page.waitForTimeout(9000);
  const est = await N.page.evaluate(t => estado(LIST.find(s => s.t === t))[1], tit); const dom = await N.page.evaluate(t => [...document.querySelectorAll('#lista .item')].find(e => e.querySelector('.t').textContent === t)?.querySelector('.badge').textContent, tit);
  ok(est === 'Por ordenar' && dom === 'Por ordenar', `al terminar una descarga, "${tit}" pasa sola a: ${dom}`);
  // Tocar la lupa de una canción que falta: se abre el panel con resultados
  const r = await N.page.evaluate(async () => { document.querySelector('#chips .chip[data-f="faltan"]')?.click(); const b = document.querySelector('#lista .item button.mini'); b.click(); await new Promise(r => setTimeout(r, 9000)); const b2 = document.querySelector('#lista .item button.mini'); const cls = b2.className; b2.click(); await new Promise(r => setTimeout(r, 300)); return { cls, panel: !!document.querySelector('#lista [data-lupa]'), filas: document.querySelectorAll('#lista [data-lupa] .l1').length } });
  ok(r.panel && r.filas > 0, `tocar la lupa: botón "${r.cls}", panel abierto: ${r.panel}, resultados: ${r.filas}`);
  ok(!A.errores.length && !N.errores.length, `errores de la página: antes ${A.errores.length}, nueva ${N.errores.length} ${N.errores.slice(0, 2).join(' | ')}`);
  console.log(mal ? `\n${mal} diferencia(s)` : '\nTodo igual'); await b.close(); process.exit(mal ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1) });
