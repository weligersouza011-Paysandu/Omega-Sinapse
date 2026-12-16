import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {applySinapseAppearance,listenForSinapseAppearance} from '../client/sinapse-appearance.mjs';
import {variaveis} from '../../../frontend/src/theme/paleta.js';
import {obterAparenciaGerador} from '../../../frontend/src/utils/geradorBmAparencia.js';

test('o gerador recebe a paleta real do Sinapse nos dois temas sem recriar os campos em edição',()=>{
  const host=new Window(),frame=new Window();
  const previous={document:globalThis.document,getComputedStyle:globalThis.getComputedStyle};
  globalThis.document=host.document;globalThis.getComputedStyle=host.getComputedStyle.bind(host);
  try{
    frame.document.body.innerHTML='<input name="quantidade"><p id="total">R$ 2.943.332,26</p>';
    const input=frame.document.querySelector('input');input.value='1,5';
    const style=host.document.createElement('style');
    const css=theme=>Object.entries(variaveis(theme)).map(([key,value])=>`${key}:${value}`).join(';');
    style.textContent=`:root{${css('claro')}}.dark{${css('escuro')}}body{font-family:Inter,"Segoe UI",sans-serif}`;
    host.document.head.append(style);
    for(const theme of ['claro','escuro']){
      host.document.documentElement.classList.toggle('dark',theme==='escuro');
      const appearance=obterAparenciaGerador();
      applySinapseAppearance(frame.document,appearance);
      assert.equal(frame.document.documentElement.style.getPropertyValue('--c-surface'),variaveis(theme)['--c-surface']);
      assert.equal(frame.document.documentElement.style.getPropertyValue('--b-omega-600'),variaveis(theme)['--b-omega-600']);
      assert.equal(frame.document.documentElement.classList.contains('dark'),theme==='escuro');
      assert.equal(frame.document.querySelector('input'),input);assert.equal(input.value,'1,5');
      assert.equal(frame.document.querySelector('#total').textContent,'R$ 2.943.332,26');
    }
  }finally{
    if(previous.document===undefined)delete globalThis.document;else globalThis.document=previous.document;
    if(previous.getComputedStyle===undefined)delete globalThis.getComputedStyle;else globalThis.getComputedStyle=previous.getComputedStyle;
    host.happyDOM.abort();frame.happyDOM.abort();
  }
});

test('mensagens de outra janela ou origem não conseguem alterar o tema',()=>{
  const frame=new Window(),other=new Window();
  const stop=listenForSinapseAppearance(frame,{parentOrigin:'https://sinapse.test',aparencia:{escuro:false,cores:{'--c-surface':'255 255 255'}}});
  const message={type:'sinapse:bmm-appearance',aparencia:{escuro:true,cores:{'--c-surface':'17 26 42'}}};
  frame.dispatchEvent(new frame.MessageEvent('message',{data:message,origin:'https://outro.test',source:frame.parent}));
  frame.dispatchEvent(new frame.MessageEvent('message',{data:message,origin:'https://sinapse.test',source:other}));
  assert.equal(frame.document.documentElement.style.getPropertyValue('--c-surface'),'255 255 255');
  assert.equal(frame.document.documentElement.classList.contains('dark'),false);
  frame.dispatchEvent(new frame.MessageEvent('message',{data:message,origin:'https://sinapse.test',source:frame.parent}));
  assert.equal(frame.document.documentElement.style.getPropertyValue('--c-surface'),'17 26 42');
  assert.equal(frame.document.documentElement.classList.contains('dark'),true);
  stop();frame.happyDOM.abort();other.happyDOM.abort();
});

test('a mensagem de aparência aceita somente canais RGB e variáveis da paleta',()=>{
  const frame=new Window();
  applySinapseAppearance(frame.document,{cores:{'--c-surface':'17 26 42','--c-slate-800':'url(https://untrusted.test)','--c-red-50':'999 0 0','--outra-variavel':'0 0 0'}});
  const style=frame.document.documentElement.style;
  assert.equal(style.getPropertyValue('--c-surface'),'17 26 42');
  assert.equal(style.getPropertyValue('--c-slate-800'),'');assert.equal(style.getPropertyValue('--c-red-50'),'');assert.equal(style.getPropertyValue('--outra-variavel'),'');
  frame.happyDOM.abort();
});
