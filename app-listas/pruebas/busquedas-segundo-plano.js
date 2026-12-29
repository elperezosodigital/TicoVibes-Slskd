// Regression: los trabajos de búsqueda siguen sin ninguna conexión ni consulta del celular.
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const crear = require('../buscartodas');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tv-deezer-busquedas-'));
const original = global.setInterval;
function servidor() {
  const ticks = new Map(), buscadas = [], ids = new Map();
  let llena = true;
  global.setInterval = (fn, ms) => { ticks.set(ms, fn); return { unref() {} } };
  let srv;
  try {
    srv = crear({
      root, log() {}, nuevaSlsk: () => ({ code:200 }), p2pRedes: () => ['deezer'],
      p2pNueva: (red,q) => {
        assert.equal(red,'deezer');
        if (llena) return { code:429 };
        const id = 'id-' + (ids.size+1); buscadas.push(q); ids.set(id,{estado:'lista',msg:''});
        return { code:200,obj:{id} };
      },
      p2pEstado: id => ids.get(id),
      enviarJson: (_,code,obj) => ({code,obj}), leerCuerpo: async req => Buffer.from(JSON.stringify(req.body)),
      slskBajar: () => assert.fail('Una búsqueda no descarga'), p2pBajar: () => assert.fail('Una búsqueda no descarga'),
      deezerBajarExacta: () => assert.fail('Una búsqueda no descarga')
    });
  } finally { global.setInterval = original }
  const call = (method, ruta, body) => srv.atender({method,body}, {}, new URL('http://localhost/api/buscartodas/'+ruta));
  return {call, tick:ms=>ticks.get(ms)(), buscadas, liberar:()=>{llena=false}};
}
(async () => {
  const lista = 'Prueba', canciones = [{k:'a',q:'Artista A Pista A'},{k:'b',q:'Artista B Pista B'},{k:'c',q:'Artista C Pista C'}];
  const ruta = 'deezer-busquedas';
  let s = servidor();
  let r = await s.call('POST', ruta, {lista,canciones});
  assert.equal(r.code,200);
  assert.equal(r.obj.total,3);
  assert.equal(r.obj.activo,true);
  assert.equal(s.buscadas.length,0); // cola llena
  await s.tick(1000);
  assert.equal(s.buscadas.length,0);
  s.liberar();
  await s.tick(1000);await s.tick(1000); // una canción terminada; nadie volvió a consultar
  assert.equal(s.buscadas.length,1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'deezer-busquedas.json')))[0].items.filter(x=>x.estado==='lista').length,1);
  // Reinicio: los ids anteriores eran de memoria, se recupera todo el trabajo sin el celular.
  s = servidor();s.liberar();
  for(let i=0;i<8;i++)await s.tick(1000);
  assert.deepEqual(s.buscadas,canciones.map(x=>x.q));
  r = await s.call('GET', ruta+'?lista='+lista);
  assert.equal(r.obj.hechas,3);assert.equal(r.obj.activo,false);
  assert(r.obj.canciones.every(x=>x.id&&x.estado==='lista'));
  r = await s.call('POST', ruta, {lista,canciones});
  assert.equal(r.obj.hechas,3); // volver al panel no repite una búsqueda válida
  assert.equal(s.buscadas.length,3);
  // Buscar las que faltan tampoco pierde una red saturada.
  s = servidor();
  r = await s.call('POST','empezar',{lista:'Otra',canciones:[{k:'otra',q:'Otra pista'}]});
  assert.equal(r.obj.activa,true);assert.equal(r.obj.cola,1);
  s.liberar();s.tick(11000);
  r = await s.call('GET','estado?lista=Otra');
  assert.equal(r.obj.activa,false);assert(r.obj.canciones.otra.s);assert(r.obj.canciones.otra.p.deezer);
  // guardar() de Buscar todas está diferido 1s.
  await new Promise(ok=>setTimeout(ok,1200));
  console.log('OK: cierre del cliente, cola llena, reinicio, reapertura y búsqueda sin descargas');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(root,{recursive:true,force:true}));
