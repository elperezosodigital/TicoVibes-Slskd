// Pruebas aisladas: ejecutan las funciones y rutas reales con HTTP simulado, sin puertos,
// credenciales ni servicios externos. Node >= 18. Uso: node pruebas/robustez.js [baseline]
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),zlib=require('node:zlib'),http=require('node:http'),crypto=require('node:crypto');
const {EventEmitter}=require('node:events'),{performance}=require('node:perf_hooks');
const ROOT=path.resolve(__dirname,'..'),TMP=fs.mkdtempSync(path.join(os.tmpdir(),'tv-robustez-'));
const pruebas=[],prueba=(nombre,f)=>pruebas.push([nombre,f]),wait=ms=>new Promise(ok=>setTimeout(ok,ms));
const json=r=>JSON.parse(r.body.toString()), read=(file,dir=ROOT)=>fs.readFileSync(path.join(dir,file),'utf8');
const obj=x=>JSON.parse(JSON.stringify(x));
function cargar(file,{dir=ROOT,env={},extras='',mods={},timers=false}={}){
  const mod={exports:{}},ctx={module:mod,exports:mod.exports,require:n=>Object.hasOwn(mods,n)?mods[n]:require(n),
    process:{env:{...env},on(){},version:process.version},Buffer,URL,console,setImmediate,
    setTimeout:timers?setTimeout:()=>({unref(){}}),clearTimeout,
    setInterval:()=>({unref(){}}),clearInterval};
  vm.createContext(ctx);vm.runInContext(read(file,dir)+'\n'+extras,ctx,{filename:file});return {mod:mod.exports,ctx};
}
class Res extends EventEmitter{
  constructor(resolve){super();this.headers={};this.resolve=resolve;this.headersSent=false;this.destroyed=false}
  setHeader(k,v){this.headers[k.toLowerCase()]=v}
  writeHead(code,headers){this.code=code;for(const [k,v] of Object.entries(headers||{}))this.setHeader(k,v);this.headersSent=true;return this}
  write(){}
  end(b){this.body=Buffer.isBuffer(b)?b:Buffer.from(b||'');this.emit('finish');this.resolve(this)}
}
function web(dir=ROOT){
  const root=fs.mkdtempSync(path.join(TMP,'http-')),listas=path.join(root,'listas');
  fs.mkdirSync(listas);fs.mkdirSync(path.join(root,'www'));
  fs.writeFileSync(path.join(root,'www','index.html'),'<!doctype html>'+('Texto repetido para comprimir. '.repeat(12000)));
  fs.writeFileSync(path.join(listas,'Prueba.json'),JSON.stringify([{a:'A',t:'T'}]));
  fs.writeFileSync(path.join(listas,'Grande.json'),JSON.stringify(Array.from({length:3000},(_,i)=>({a:'Artista '+i,t:'Canción '+i}))));
  let handle,comp=0;const zz={...zlib,gzip:(...a)=>{comp++;return zlib.gzip(...a)},brotliCompress:(...a)=>{comp++;return zlib.brotliCompress(...a)}};
  const stub=()=>new Proxy({},{get:()=>()=>{}});
  const mods=Object.fromEntries(['fallas','p2p','ordenar','portadas','escuchar','estadisticas','identificar','cine','actualizar','verificar','buscartodas','explorar'].map(n=>['./'+n,stub]));
  mods['./deezer-api']={};mods.zlib=zz;mods.http={Agent:http.Agent,createServer:(_,f)=>{handle=f;return {on(){},listen(){}}},request(_op,cb){const r=new EventEmitter();r.write=()=>{};r.destroy=()=>{};r.end=()=>queueMicrotask(()=>{const x=new EventEmitter();x.statusCode=503;x.destroy=()=>{};cb(x);x.emit('data',Buffer.from('{}'));x.emit('end');r.emit('close')});return r}};
  const c=cargar('servidor.js',{dir,env:{TV_ROOT:root,TV_LISTAS:listas,TV_MUSIC:path.join(root,'music'),TV_PRUEBA:'1'},mods,extras:'globalThis.test={biblioteca,leerLista,limpiarLista,aligerar,marca,acceso:typeof acceso==="function"?acceso:null};'});
  function pet(url='/',{method='GET',headers={},remote='127.0.0.1',body,omitHost=false}={}){
    return new Promise((ok,mal)=>{const r=new EventEmitter();r.url=url;r.method=method;r.headers={...(!omitHost?{host:'127.0.0.1:8765'}:{}),...headers};r.socket={remoteAddress:remote};r.pause=()=>{};r.resume=()=>{};r.destroy=()=>{};
      const res=new Res(ok);try{handle(r,res);queueMicrotask(()=>{if(body!==undefined)r.emit('data',Buffer.from(body));r.emit('end')})}catch(e){mal(e)}
    })
  }
  return {root,listas,pet,comp:()=>comp,ctx:c.ctx};
}
const w=web(process.env.TV_BASELINE_HTTP?path.resolve(process.env.TV_BASELINE_HTTP):ROOT);
prueba('01 LAN: petición nativa sin Origin',async()=>assert.equal((await w.pet('/listas',{remote:'192.168.1.2',headers:{host:'192.168.1.3:8765'}})).code,200));
prueba('02 Tailscale: IP de la red privada',async()=>assert.equal((await w.pet('/listas',{remote:'100.85.12.2',headers:{host:'100.85.12.3:8765'}})).code,200));
prueba('03 proxy HTTPS local con Origin válido',async()=>assert.equal((await w.pet('/listas',{headers:{'x-forwarded-host':'test.example.ts.net','x-forwarded-proto':'https',origin:'https://test.example.ts.net'}})).code,200));
prueba('04 DNS rebinding: Host público',async()=>assert.equal((await w.pet('/listas',{headers:{host:'example.com:8765'}})).code,403));
prueba('05 Origin público',async()=>assert.equal((await w.pet('/listas',{headers:{origin:'https://example.com'}})).code,403));
prueba('06 Origin privado distinto del servidor',async()=>assert.equal((await w.pet('/listas',{headers:{origin:'http://192.168.1.3:8765'}})).code,403));
prueba('07 mismo host, puerto diferente',async()=>assert.equal((await w.pet('/listas',{headers:{origin:'http://127.0.0.1:1234'}})).code,403));
prueba('08 origen opaco null',async()=>assert.equal((await w.pet('/listas',{headers:{origin:'null'}})).code,403));
prueba('09 X-Forwarded-Host falso de LAN',async()=>assert.equal((await w.pet('/listas',{remote:'192.168.1.9',headers:{'x-forwarded-host':'example.com',origin:'http://example.com'}})).code,403));
prueba('10 IP remota pública con Host privado',async()=>assert.equal((await w.pet('/listas',{remote:'203.0.113.8'})).code,403));
prueba('11 Host ausente',async()=>assert.equal((await w.pet('/',{omitHost:true})).code,403));
prueba('12 Sec-Fetch-Site cross-site sin Origin',async()=>assert.equal((await w.pet('/listas',{headers:{'sec-fetch-site':'cross-site'}})).code,403));
prueba('13 navegación legítima desde enlace externo',async()=>assert.equal((await w.pet('/',{headers:{'sec-fetch-site':'cross-site'}})).code,200));
prueba('14 Host con usuario o ruta',async()=>assert.equal((await w.pet('/',{headers:{host:'user@localhost'}})).code,403));
prueba('15 cabeceras anti-iframe, CSP y nosniff',async()=>{const r=await w.pet('/');assert.equal(r.headers['x-frame-options'],'DENY');assert.match(r.headers['content-security-policy'],/frame-ancestors 'none'/);assert.equal(r.headers['x-content-type-options'],'nosniff')});
prueba('16 traversal codificado en lista',async()=>assert.equal((await w.pet('/listas/..%2F..%2Fprivate')).code,400));
prueba('17 nombres Windows reservados',async()=>assert.equal((await w.pet('/listas/CON')).code,400));
prueba('18 ruta desconocida',async()=>assert.equal((await w.pet('/no-existe')).code,404));
prueba('19 cuerpo excesivo rechazado antes de leer',async()=>assert.equal((await w.pet('/listas/Prueba',{method:'POST',headers:{'content-length':40*1048576}})).code,413));
prueba('20 JSON roto',async()=>assert.equal((await w.pet('/listas/Prueba',{method:'POST',body:'{'})).code,400));
prueba('21 sin conversión silenciosa de objetos a canciones',async()=>{const r=await w.pet('/listas/Tipos',{method:'POST',body:JSON.stringify([{t:{},a:'x'},{t:'T',a:'A'}])});assert.equal(r.code,200);assert.equal(json(r).canciones,1)});
prueba('22 enlace simbólico fuera de listas',async()=>{fs.symlinkSync(path.join(w.root,'www','index.html'),path.join(w.listas,'Fuera.json'));assert.equal((await w.pet('/listas/Fuera')).code,404)});
prueba('23 búsqueda inválida, id no UUID real',async()=>assert.equal((await w.pet('/api/v0/searches',{method:'POST',body:JSON.stringify({id:'-'.repeat(36),searchText:'X'})})).code,400));
prueba('24 búsqueda con objeto como consulta',async()=>assert.equal((await w.pet('/api/v0/searches',{method:'POST',body:JSON.stringify({id:crypto.randomUUID(),searchText:{a:'x'}})})).code,400));
prueba('25 transferencia inválida no llega al motor',async()=>assert.equal((await w.pet('/api/v0/transfers/downloads/usuario',{method:'POST',body:'[{"filename":"x","size":-1}]'})).code,400));
prueba('26 ETag: segunda consulta sin cuerpo',async()=>{const a=await w.pet('/listas/Grande'),b=await w.pet('/listas/Grande',{headers:{'if-none-match':a.headers.etag}});assert.equal(b.code,304);assert.equal(b.body.length,0)});
prueba('27 compresión q=0 respetada',async()=>{const r=await w.pet('/listas/Grande',{headers:{'accept-encoding':'gzip;q=0, br;q=0'}});assert.equal(r.headers['content-encoding'],undefined)});
prueba('28 100 solicitudes simultáneas, una sola compresión',async()=>{const n=w.comp(),t=performance.now(),rs=await Promise.all(Array.from({length:100},()=>w.pet('/listas/Grande',{headers:{'accept-encoding':'br'}})));const ms=performance.now()-t;assert.equal(w.comp()-n,1);assert(rs.every(r=>r.code===200&&r.body.equals(rs[0].body)));assert.equal(JSON.parse(zlib.brotliDecompressSync(rs[0].body)).length,3000);console.log('   100 consultas:',ms.toFixed(1),'ms; compresiones:',w.comp()-n)});
prueba('29 varias escrituras a la misma lista sin corrupción',async()=>{const rs=await Promise.all(Array.from({length:40},(_,i)=>w.pet('/listas/Choque',{method:'POST',body:JSON.stringify([{a:'A',t:String(i)}])})));assert(rs.every(r=>r.code===200));assert.equal(json(await w.pet('/listas/Choque')).length,1);assert(!fs.readdirSync(w.listas).some(x=>x.endsWith('.tmp')))});
prueba('30 JSON excesivo sin Content-Length',async()=>assert.equal((await w.pet('/listas/Prueba',{method:'POST',body:'a'.repeat(2*1048576+1)})).code,413));
prueba('31 acceso IPv6 loopback',async()=>assert.equal((await w.pet('/listas',{remote:'::1',headers:{host:'[::1]:8765'}})).code,200));
prueba('32 IPv4 mapeada a IPv6',async()=>assert.equal((await w.pet('/listas',{remote:'::ffff:192.168.0.2'})).code,200));
prueba('49 petición same-site desde otra app sin Origin',async()=>assert.equal((await w.pet('/listas',{headers:{'sec-fetch-site':'same-site'}})).code,403));
prueba('50 proxy local con reenvío a Host no autorizado',async()=>assert.equal((await w.pet('/listas',{headers:{'x-forwarded-host':'public.example.com'}})).code,403));
prueba('51 UUID repetido con distinta consulta no pisa el trabajo',async()=>{const id=crypto.randomUUID();const req=searchText=>w.pet('/api/v0/searches',{method:'POST',body:JSON.stringify({id,searchText})});assert.equal((await req('A')).code,200);assert.equal((await req('A')).code,200);assert.equal((await req('B')).code,409)});


const fakeDeezer={isServiceAvailable:async()=>true,searchDeezer:async()=>[]};
const pp=cargar('p2p.js',{mods:{'./deezer-api':fakeDeezer},extras:'globalThis.test={nueva,vista,descargarRes,busquedas,descargasTodas};'}), p=pp.ctx.test;
const api=pp.mod({log(){},root:TMP}),red=api.REDES.deezer;
for(const r of Object.values(api.REDES))r.configurado=()=>r===red;
red.pausa=0;red.buscar=async b=>{b.res=[{k:'test',n:'Resultado sintético',ext:'flac',_idDeezer:'privado'}]};
prueba('33 búsquedas repetidas comparten id',async()=>{const a=p.nueva(red,'Consulta A'),b=p.nueva(red,'consulta a');assert.equal(a.obj.id,b.obj.id);await wait(0)});
prueba('34 campo interno nunca sale en resultados',async()=>{const r=p.nueva(red,'Consulta A');const x=p.vista(p.busquedas.get(r.obj.id));assert.equal(x.res[0]._idDeezer,undefined)});
prueba('35 dos clics simultáneos no duplican solicitudes',async()=>{let n=0;red.descargar=async()=>{n++;await wait(2);return {}};const b={red:'deezer'},r={k:'sintetico',n:'Prueba'};const rs=await Promise.all(Array.from({length:50},()=>p.descargarRes(b,r)));assert(rs.every(x=>x.code===200));assert.equal(n,1)});
prueba('36 100 consultas de descargas comparten una lectura',async()=>{let n=0;red.descargas=async()=>{n++;await wait(2);return [{id:'fake'}]};const rs=await Promise.all(Array.from({length:100},()=>p.descargasTodas()));assert.equal(n,1);assert(rs.every(x=>x[0].id==='fake'))});
prueba('37 fallo de red no congela la respuesta',async()=>{for(const r of Object.values(api.REDES))r.configurado=()=>r===api.REDES.qbt;api.REDES.qbt.descargas=async()=>{throw Error('caído')};/* nueva instancia sin caché */const x=cargar('p2p.js',{mods:{'./deezer-api':fakeDeezer}}).mod({log(){},root:TMP});for(const r of Object.values(x.REDES))r.configurado=()=>r===x.REDES.qbt;x.REDES.qbt.descargas=async()=>{throw Error('caído')};assert.equal((await x.descargasTodas()).length,0)});

const crear=require('../buscartodas');
const oldInterval=global.setInterval;let tickMap=new Map(),buscar=0;
global.setInterval=(fn,ms)=>{tickMap.set(ms,fn);return {unref(){}}};
let batch;try{batch=crear({root:TMP,log(){},nuevaSlsk:()=>({code:429}),p2pRedes:()=>[],p2pNueva:()=>{buscar++;return {code:429}},p2pEstado:()=>null,enviarJson:(_,code,obj)=>({code,obj}),leerCuerpo:async req=>{if(req.body==='413')throw Object.assign(Error(),{code413:true});return Buffer.from(req.body)},slskBajar:()=>assert.fail('No descargar'),p2pBajar:()=>assert.fail('No descargar')})}finally{global.setInterval=oldInterval}
const call=(ruta,b,method='POST')=>batch.atender({method,body:typeof b==='string'?b:JSON.stringify(b)},null,new URL('http://localhost/api/buscartodas/'+ruta));
prueba('38 lote: JSON roto',async()=>assert.equal((await call('deezer-busquedas','{')).code,400));
prueba('39 lote: cuerpo demasiado grande conserva 413',async()=>assert.rejects(()=>call('deezer-busquedas','413'),e=>e.code413));
prueba('40 lote: artista/consulta objeto rechazado',async()=>assert.equal((await call('deezer-busquedas',{lista:'A',canciones:[{k:{},q:{}}]})).code,400));
prueba('41 lote: nombre de lista arbitrario',async()=>assert.equal((await call('deezer-busquedas',{lista:'../privado',canciones:[{k:'a',q:'b'}]})).code,400));
prueba('42 lote: resultado inventado rechazado',async()=>assert.equal((await call('bajar',{lista:'A',items:[{red:'deezer',sid:'fake',k:'fake',c:'fake'}]})).code,400));
prueba('43 búsqueda saturada persiste antes de responder',async()=>{const x=await call('deezer-busquedas',{lista:'A',canciones:[{k:'a',q:'b'}]});assert.equal(x.code,200);assert.equal(x.obj.activo,true);assert.equal(JSON.parse(fs.readFileSync(path.join(TMP,'deezer-busquedas.json')))[0].items.length,1)});
prueba('44 doble inicio de búsqueda general no pierde cola activa',async()=>{const a=await call('empezar',{lista:'B',canciones:[{k:'one',q:'A'},{k:'two',q:'B'}]});const b=await call('empezar',{lista:'B',canciones:[{k:'other',q:'C'}]});assert.equal(a.obj.total,2);assert.equal(b.obj.total,2);assert.equal(b.obj.cola,2)});

const cover=cargar('portadas.js',{env:{TV_ROOT:TMP},timers:true}),fakeUrl='https://e-cdns-images.dzcdn.net/images/cover/demo.jpg';let portadaN=0;
const portada=cover.mod({log(){},jsonWeb:async()=>{portadaN++;await wait(2);return {data:[{artist:{name:'A'},title:'T',album:{cover_medium:fakeUrl}}]}}});
prueba('45 portada: 40 clientes comparten una sola búsqueda',async()=>{const rs=await Promise.all(Array.from({length:40},()=>new Promise(ok=>portada.atender({method:'GET'},new Res(ok),new URL('http://localhost/api/portada?a=A&t=T')))));assert.equal(portadaN,1);assert(rs.every(r=>json(r).url===fakeUrl))});
prueba('46 portada: protocolo o dominio ajeno rechazado',async()=>{const cx=cargar('portadas.js',{env:{TV_ROOT:TMP},extras:'globalThis.test=urlSegura;'}).ctx.test;assert.equal(cx('javascript:alert(1)'),null);assert.equal(cx('https://dzcdn.net.evil.example/x'),null);assert.equal(cx('http://dzcdn.net/x'),null)});

function panel(dir=ROOT,n=3000){
  const h=read(dir===ROOT?'www/index.html':'index.html',dir);
  const cut=(a,b)=>h.slice(h.indexOf(a),h.indexOf(b,h.indexOf(a)));
  const ctx={LIST:Array.from({length:n},(_,i)=>({a:'A',t:'Pista '+i,k:'k'+i})),LISTA:'Prueba',VA:null,
    keyOf(s){ctx.llamadas++;return s.k},llamadas:0,OP:{}};
  Object.assign(ctx,{document:{hidden:false},$:()=>ctx.el,el:{innerHTML:'',scrollTop:0},
    esc:String,opcionesVA:i=>[{k:'r'+i}],opcionVA:i=>({k:'r'+i}),candidata:()=>true,lista4VA:()=>true,
    bitsDe:()=>16,resumenRes:()=>'',avisoSlsk:()=>'',MINE:{},VA_MODOS:{deezer:'Deezer',b16:'16 bits'},observarPortadas(){}});
  ctx.VA={lista:'Prueba',modo:'deezer',orden:ctx.LIST.map(x=>x.k),limite:150,marc:new Set(),deezerDatos:new Map(),deezerEstado:new Map(),deezerProgreso:{total:n,hechas:n}};
  vm.createContext(ctx);const indice=h.includes('function indiceLista()')?cut('let INDICE_LISTA_REF','function urlPortada'):'';
  vm.runInContext(indice+cut('function pintarVarias()','async function buscarDeezerVA')+'\nglobalThis.render=pintarVarias;',ctx);
  const t=performance.now();ctx.render();return {ms:performance.now()-t,llamadas:ctx.llamadas,html:ctx.el.innerHTML};
}
prueba('47 panel Deezer 3000 canciones: 150 filas visibles, selección global',()=>{const x=panel();assert.equal((x.html.match(/data-va="/g)||[]).length,150);assert.match(x.html,/Marcar todas \(3000\)/);assert(x.llamadas<=6100);console.log('   Bajar varias:',x.ms.toFixed(1),'ms;',x.llamadas,'consultas de clave')});
prueba('48 navegador: script completo compila',()=>{const h=read('www/index.html');for(const m of h.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))new vm.Script(m[1])});
(async()=>{
  let ok=0;for(const [n,f] of pruebas.filter(([n])=>!process.env.TV_BASELINE_HTTP||(Number(n.slice(0,2))<=32&&Number(n.slice(0,2))!==30)||Number(n.slice(0,2))>=49)){try{await f();ok++;console.log('OK',n)}catch(e){console.error('FALLÓ',n,e.stack||e)}}
  if(process.argv[2]){const base=path.resolve(process.argv[2]);const a=panel(base),b=panel();console.log('MEDICIÓN panel 3000:',JSON.stringify({antes:a.ms,despues:b.ms,ratio:a.ms/b.ms,clavesAntes:a.llamadas,clavesDespues:b.llamadas}));
    const old=web(base);const t=performance.now();await Promise.all(Array.from({length:100},()=>old.pet('/listas/Grande',{headers:{'accept-encoding':'br'}})));console.log('MEDICIÓN compresión antes 100 consultas:',(performance.now()-t).toFixed(1),'ms;',old.comp(),'compresiones') }
  await wait(1200);const total=pruebas.filter(([n])=>!process.env.TV_BASELINE_HTTP||(Number(n.slice(0,2))<=32&&Number(n.slice(0,2))!==30)||Number(n.slice(0,2))>=49).length;console.log('RESULTADO',ok+'/'+total);if(ok!==total)process.exitCode=1
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(TMP,{recursive:true,force:true}));
