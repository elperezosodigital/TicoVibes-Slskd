'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),create=require('../deezer');
test('Deezer expone solo metadatos y enlaces oficiales',async()=>{
  const red=create({env:{},fetcher:async (url,opts)=>{
    assert.equal(url.hostname,'api.deezer.com');assert.equal(url.pathname,'/search');
    assert.equal(url.searchParams.get('q'),'Pista & artista');assert.equal(opts.redirect,'error');
    return {ok:true,json:async()=>({data:[{id:123,title:'Pista',artist:{name:'Artista'},album:{title:'Álbum'},duration:201,preview:'https://example.invalid/audio',link:'https://example.invalid'}, {id:'bad',title:'No',artist:{name:'X'}}]})};
  }});
  const b={q:'Pista & artista'};await red.buscar(b);
  assert.deepEqual(b.res,[{k:'123',n:'Artista - Pista',dir:'Álbum',len:201,sitio:'https://www.deezer.com/track/123',metadata:true}]);
  assert.equal(red.descargar,undefined);assert.equal(red.configurado(),true);
  assert.equal(create({env:{TV_PRUEBA:'1'}}).configurado(),false);
  const bad=create({env:{},fetcher:async()=>({ok:true,json:async()=>({error:{code:4}})})});
  await assert.rejects(bad.buscar({q:'x'}),/no disponible/);
});
