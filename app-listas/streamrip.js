'use strict';
// Streamrip: solo el catálogo local de pistas cuya descarga está autorizada.
// El cliente nunca envía una URL ni argumentos al ejecutable.
const fs = require('fs'), fsp = fs.promises, path = require('path'), crypto = require('crypto');
const { spawn } = require('child_process');
const norm = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const inside = (a,b) => { const r = path.relative(a,b); return !r || (!r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r)); };
const key = u => crypto.createHash('sha256').update(u).digest('hex');
const text = (s,max=300) => typeof s === 'string' && s.trim().length <= max && !/[\x00-\x1f]/.test(s) ? s.trim() : '';
const active = j => j.estado === 'cola' || j.estado === 'bajando';
const readJson = p => JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/, ''));
module.exports = function createStreamrip({ env = process.env, launch = spawn, timeout = 20 * 60e3 } = {}) {
  const cfgPath = path.join(env.TV_ROOT || 'C:\\TicoVibes\\recursos\\soulseek-movil', 'streamrip-local.json');
  const jobs = new Map();
  let current = null;
  function config() {
    if (env.TV_PRUEBA === '1' || !fs.existsSync(cfgPath)) return null;
    const c = readJson(cfgPath);
    if (!c || !c.enabled) return null;
    for (const k of ['executable','output','temp','catalog','configPath']) {
      if (typeof c[k] !== 'string' || !path.isAbsolute(c[k])) throw new Error('Configuración local incompleta: ' + k);
    }
    if (inside(c.output,c.temp) || inside(c.temp,c.output)) throw new Error('Las carpetas temporal y final deben ser independientes');
    return c;
  }
  function catalog(c) {
    const raw = readJson(c.catalog);
    if (!Array.isArray(raw)) throw new Error('Catálogo inválido');
    const rows = new Map();
    for (const t of raw) {
      if (!t || t.autorizado !== true || !text(t.permiso,1000) || !text(t.artista) || !text(t.titulo) ||
          typeof t.url !== 'string' || t.url.length > 2000 || /\s/.test(t.url)) continue;
      let u; try { u = new URL(t.url); } catch { continue; }
      if (u.protocol !== 'https:' || u.username || u.password || u.hash) continue;
      // No se aceptan álbumes, listas o búsquedas; cada registro debe identificar una sola pista.
      if (t.tipo !== 'pista' || t.formato !== 'flac') continue;
      const k = key(u.href);
      rows.set(k, { k, url:u.href, n:text(t.artista)+' - '+text(t.titulo)+'.flac', dir:text(t.album), ext:'flac', ll:true,
        bd:[16,24].includes(t.bits)?t.bits:0, sr:Number.isInteger(t.hz)&&t.hz>0?t.hz:0,
        len:Number.isFinite(t.segundos)&&t.segundos>0?Math.round(t.segundos):0, size:0, fuentes:1, libre:true,
        permiso:text(t.permiso,1000) });
    }
    return [...rows.values()];
  }
  function getConfig() { const c=config(); if(!c) throw new Error('Streamrip no está configurado'); return c; }
  function publicJob(j) { const { proc, cancelled, config:cfg, ...o }=j; return o; }
  async function audioFiles(dir) {
    const out=[];
    for(const d of await fsp.readdir(dir,{withFileTypes:true})) {
      const p=path.join(dir,d.name);
      if(d.isDirectory()) out.push(...await audioFiles(p));
      else if(d.isFile() && /\.(flac|wav|aiff?|alac|ape|mp3|m4a|aac|ogg|opus|wma)$/i.test(d.name)) out.push(p);
      else if(d.isSymbolicLink()) throw new Error('Salida con enlaces no admitida');
    }
    return out;
  }
  async function run(j) {
    let work;
    try {
      const c = getConfig();
      const t = catalog(c).find(x=>x.k===j.track);
      if(!t) throw new Error('La pista ya no está autorizada');
      await fsp.mkdir(c.temp,{recursive:true}); await fsp.mkdir(c.output,{recursive:true});
      const temp=await fsp.realpath(c.temp), output=await fsp.realpath(c.output);
      if(inside(output,temp)||inside(temp,output)) throw new Error('Carpetas temporal y final se solapan');
      work=await fsp.mkdtemp(path.join(temp,'tv-rip-'));
      if(j.cancelled) return;
      const result = await new Promise((resolve,reject)=>{
        // Configuración y ejecutable solo del administrador; sin shell ni secretos en los argumentos.
        const args=['--config-path',c.configPath,'--folder',work,'--no-progress','url',t.url];
        const proc=launch(c.executable,args,{shell:false,windowsHide:true,stdio:'ignore',env:Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^TV_/i.test(k)))});
        j.proc=proc;
        let timed=false;
        const timer=setTimeout(()=>{timed=true;proc.kill('SIGKILL');},timeout);
        proc.once('error',e=>{clearTimeout(timer);reject(new Error('No se pudo iniciar Streamrip: '+(e.code||'error')))});
        proc.once('close',code=>{clearTimeout(timer);j.proc=null;resolve({code,timed})});
        if(j.cancelled) proc.kill('SIGKILL');
      });
      if(j.cancelled) return;
      if(result.timed) throw new Error('Streamrip agotó el tiempo de espera');
      if(result.code!==0) throw new Error('Streamrip terminó con código '+result.code);
      const files=await audioFiles(work);
      if(files.length!==1 || path.extname(files[0]).toLowerCase()!=='.flac') throw new Error('Se esperaba exactamente un archivo FLAC');
      const f=await fsp.open(files[0],'r'); let size;
      try {
        size=(await f.stat()).size;
        const head=Buffer.alloc(4); await f.read(head,0,4,0);
        if(size<=4 || head.toString()!=='fLaC') throw new Error('El archivo no tiene cabecera FLAC válida');
      } finally { await f.close(); }
      if(j.cancelled) return;
      // Un nombre de carpeta único evita sobrescribir descargas previas. El archivo sólo aparece al finalizar.
      const dest=path.join(output,j.id);
      await fsp.mkdir(dest);
      if(j.cancelled) { await fsp.rmdir(dest); return; }
      try { await fsp.rename(files[0],path.join(dest,path.basename(files[0]))); }
      catch(e) { await fsp.rmdir(dest).catch(()=>{}); throw e; }
      j.estado='listo';j.pct=100;j.b=j.size=size;j.txt='Listo para Ordenar';
    } catch(e) {
      if(!j.cancelled) { j.estado='fallo';j.txt=String(e.message||'Error de Streamrip').slice(0,200); }
    } finally {
      if(work) await fsp.rm(work,{recursive:true,force:true}).catch(()=>{});
      if(j.cancelled) jobs.delete(j.id);
      current=null; pump();
    }
  }
  function pump(){
    if(current) return;
    const j=[...jobs.values()].find(x=>x.estado==='cola');
    if(!j) return;
    current=j;j.estado='bajando';j.txt='Procesando con Streamrip';
    void run(j);
  }
  return {
    id:'streamrip',nombre:'Streamrip',programa:'Streamrip',activas:1,pausa:0,
    configurado(){ try { return !!config(); } catch { return false; } },
    async estado(){
      const c=getConfig();
      await Promise.all([fsp.access(c.executable),fsp.access(c.configPath)]);
      catalog(c); return {ok:true,nota:'Catálogo local autorizado'};
    },
    async buscar(b){
      const c=getConfig(), words=norm(b.q).split(' ').filter(Boolean);
      b.res=words.length?catalog(c).filter(t=>words.every(w=>norm(t.n+' '+t.dir).includes(w))).map(({url,...r})=>r):[];
    },
    async descargar(r){
      const c=getConfig(), t=catalog(c).find(x=>x.k===r.k);
      if(!t) throw new Error('Resultado ya no autorizado');
      if([...jobs.values()].some(j=>j.track===t.k&&(active(j)||j.estado==='listo'))) return {ya:true};
      if([...jobs.values()].filter(active).length>=50) throw new Error('Cola de Streamrip llena');
      for(const [id,j] of jobs) if(j.track===t.k&&j.estado==='fallo') jobs.delete(id);
      for(const [id,j] of jobs) { if(jobs.size<500) break; if(!active(j)) jobs.delete(id); }
      const j={red:'streamrip',id:crypto.randomUUID(),track:t.k,n:t.n,size:0,b:0,pct:0,desde:Date.now(),estado:'cola',txt:'En espera'};
      jobs.set(j.id,j);pump(); return {};
    },
    async descargas(){ return [...jobs.values()].filter(j=>!j.cancelled).map(j=>{const {track,...o}=publicJob(j);return o;}); },
    async cancelar(id){
      const j=jobs.get(id);if(!j)return;
      if(j===current && active(j)){j.cancelled=true;if(j.proc)j.proc.kill('SIGKILL');}
      else jobs.delete(id);
    },
    async carpetas(){const c=getConfig();return {listas:[c.output],temp:[c.temp]};}
  };
};
