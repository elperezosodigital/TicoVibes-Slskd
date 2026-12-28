'use strict';
// Catálogo público de Deezer: metadatos exclusivamente. Nunca se consulta audio,
// preview ni credenciales, y no se proporciona un método de descarga.
module.exports = function createDeezer({ fetcher = globalThis.fetch, env = process.env } = {}) {
  return {
    id:'deezer', nombre:'Deezer', programa:'Deezer (catálogo)', activas:1, pausa:1500,
    configurado(){return env.TV_PRUEBA !== '1' && env.TV_DEEZER_CATALOGO !== '0';},
    async estado(){return {ok:true,nota:'Consulta de metadatos, sin descarga'};},
    async buscar(b){
      const url=new URL('https://api.deezer.com/search');
      url.searchParams.set('q',String(b.q||'').trim().slice(0,150));
      url.searchParams.set('limit','25');
      const resp=await fetcher(url,{signal:AbortSignal.timeout(12000),redirect:'error',headers:{Accept:'application/json'}});
      if(!resp.ok)throw new Error('Deezer no respondió: HTTP '+resp.status);
      const body=await resp.json();
      if(!Array.isArray(body.data)||body.error)throw new Error('Respuesta de catálogo de Deezer no disponible');
      const out=new Map();
      for(const t of body.data){
        if(!t||!/^\d+$/.test(String(t.id))||typeof t.title!=='string'||typeof t.artist?.name!=='string')continue;
        const k=String(t.id), n=t.artist.name.slice(0,300)+' - '+t.title.slice(0,300);
        out.set(k,{k,n,dir:typeof t.album?.title==='string'?t.album.title.slice(0,300):'',len:Number.isFinite(t.duration)&&t.duration>0?Math.round(t.duration):0,
          sitio:'https://www.deezer.com/track/'+k,metadata:true});
      }
      b.res=[...out.values()];
    }
  };
};
