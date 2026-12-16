import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {normalizeBmmHash,listenForSinapseNavigation} from '../client/sinapse-navigation.mjs';
import {SECOES_GERADOR_BM,ROTA_GERADOR_BM,navegacaoDoGerador,rotaDoGeradorHash} from '../../../frontend/src/config/geradorBm.js';
import {encontrarSecaoAtiva,MODULOS} from '../../../frontend/src/config/modulos.js';

test('as nove telas do gerador têm destino nativo e conversão reversível',()=>{
  assert.equal(SECOES_GERADOR_BM.length,9);
  for(const section of SECOES_GERADOR_BM){
    const navigation=navegacaoDoGerador(section.rota);
    assert.equal(navigation.secao,section.id);
    assert.equal(normalizeBmmHash(navigation.hash),navigation.hash);
    assert.equal(rotaDoGeradorHash(navigation.hash),section.rota);
    assert.equal(encontrarSecaoAtiva(MODULOS,section.rota).id,section.id);
  }
  assert.equal(encontrarSecaoAtiva(MODULOS,'/medicao').id,'gestao-medicao');
  assert.ok(!SECOES_GERADOR_BM.some(s=>s.id==='imports'));
  assert.equal(navegacaoDoGerador(ROTA_GERADOR_BM+'/enviar-apropriacao').hash,'#/imports');
  assert.equal(rotaDoGeradorHash('#/imports'),ROTA_GERADOR_BM+'/enviar-apropriacao');
});

test('o detalhe de SS é preservado e pode voltar à lista pelo submenu',()=>{
  for(const section of ['ss','manual']){
    const hash=`#/${section}/SS113%2F24`;
    const native=rotaDoGeradorHash(hash);
    assert.equal(navegacaoDoGerador(native).hash,hash);
    assert.equal(encontrarSecaoAtiva(MODULOS,native).id,section);
  }
  for(const value of ['#/settings/998','#/ss/%00','#/ss/%zz','javascript:alert(1)','#/outside','#/ss/998/other']){
    assert.equal(normalizeBmmHash(value),null);assert.equal(rotaDoGeradorHash(value),null);
  }
  assert.equal(navegacaoDoGerador(ROTA_GERADOR_BM+'/inexistente'),null);
});

test('a navegação do menu muda somente o fragmento e preserva os campos em edição',()=>{
  const win=new Window({url:'https://sinapse.test/gerador-bm/?contrato=4#/overview'});
  win.document.body.innerHTML='<input name="quantidade"><dialog open></dialog>';
  const input=win.document.querySelector('input');input.value='1,5';
  const stop=listenForSinapseNavigation(win,{parentOrigin:'https://sinapse.test',navegacaoExterna:true,rotaInicial:'#/manual'});
  assert.equal(win.location.hash,'#/manual');
  assert.equal(win.document.documentElement.classList.contains('sinapse-external-nav'),true);
  assert.equal(win.document.querySelector('input'),input);assert.equal(input.value,'1,5');
  assert.equal(win.document.querySelector('dialog').open,false);
  const event=(hash,origin='https://sinapse.test',source=win.parent)=>new win.MessageEvent('message',{origin,source,data:{type:'sinapse:bmm-navigate',hash}});
  win.dispatchEvent(event('#/settings','https://untrusted.test'));
  win.dispatchEvent(event('#/settings','https://sinapse.test',{}));
  win.dispatchEvent(event('https://untrusted.test'));
  assert.equal(win.location.hash,'#/manual');
  win.dispatchEvent(event('#/settings'));
  assert.equal(win.location.hash,'#/settings');assert.equal(input.value,'1,5');
  assert.equal(win.location.origin,'https://sinapse.test');
  stop();win.happyDOM.abort();
});

test('a navegação interna informa o destino ao Sinapse e o modo autônomo mantém seu menu',()=>{
  const win=new Window({url:'https://sinapse.test/gerador-bm/#/ss/998'}),sent=[];
  const original=win.postMessage;
  win.postMessage=(...args)=>sent.push(args);
  const stop=listenForSinapseNavigation(win,{parentOrigin:'https://sinapse.test',navegacaoExterna:true,rotaInicial:'#/ss/998'});
  win.dispatchEvent(new win.HashChangeEvent('hashchange'));
  assert.deepEqual(sent.at(-1),[{type:'bmm:route-changed',hash:'#/ss/998'},'https://sinapse.test']);
  stop();win.postMessage=original;win.happyDOM.abort();
  const standalone=new Window({url:'https://sinapse.test/gerador-bm/#/overview'});
  listenForSinapseNavigation(standalone,{parentOrigin:'https://sinapse.test'});
  assert.equal(standalone.document.documentElement.classList.contains('sinapse-external-nav'),false);
  standalone.happyDOM.abort();
});

test('a confirmação de uma navegação solicitada pelo menu não volta como nova seleção',()=>{
  const win=new Window({url:'https://sinapse.test/gerador-bm/#/overview'}),sent=[];
  win.postMessage=(...args)=>sent.push(args);
  const stop=listenForSinapseNavigation(win,{parentOrigin:'https://sinapse.test',navegacaoExterna:true,rotaInicial:'#/overview'});
  win.dispatchEvent(new win.MessageEvent('message',{origin:'https://sinapse.test',source:win.parent,data:{type:'sinapse:bmm-navigate',hash:'#/settings'}}));
  win.dispatchEvent(new win.HashChangeEvent('hashchange'));
  assert.equal(sent.length,0);
  win.location.hash='#/manual';win.dispatchEvent(new win.HashChangeEvent('hashchange'));
  assert.equal(sent.at(-1)[0].hash,'#/manual');
  stop();win.happyDOM.abort();
});
