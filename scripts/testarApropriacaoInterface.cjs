'use strict';
// DOM/React integration, without starting or driving a browser.
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const {createRequire}=require('node:module'),{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),frontendRequire=createRequire(path.join(root,'frontend/package.json'));
async function main(){
  const {Window}=await import('happy-dom'),win=new Window({url:'http://sinapse.test',settings:{disableIframePageLoading:true}});
  for(const name of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLSelectElement','Node','Event','MouseEvent','sessionStorage','MutationObserver'])Object.defineProperty(globalThis,name,{configurable:true,writable:true,value:name==='window'?win:win[name]});
  globalThis.requestAnimationFrame=win.requestAnimationFrame.bind(win);globalThis.cancelAnimationFrame=win.cancelAnimationFrame.bind(win);globalThis.getComputedStyle=win.getComputedStyle.bind(win);globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const {emptyDocument,calculateDocument}=await import(pathToFileURL(path.join(root,'modules/apropriacao/calculos.mjs')).href);
  const doc=emptyDocument({numero:'27',inicio:'2026-11-16',fim:'2026-12-15'});doc.configuracao.diasBase='21';
  doc.itens=[{codigo:'2.2.1.1.99.99',descricao:'Mecânico de teste',preco:'2100',quantidade:'10',unidade:'mês',tipo:'MOD'}];doc.tarifasAdicionais={'2.2.1.1.99.99':{20:'1',30:'2',50:'5',100:'10'}};
  doc.recursos=[{id:'m1',matricula:'m1',nome:'Pessoa de teste',funcao:'Mecânico',codigoItem:doc.itens[0].codigo,tipo:'MOD',ativo:true}];
  doc.pontos=[{id:'p1',matricula:'m1',data:'2026-11-16',entrada1:'07:00',saida1:'12:00',entrada2:'13:00',saida2:'17:00'}];
  doc.lancamentos=[{id:'l1',matricula:'m1',data:'2026-11-16',ss:'SS016/26',entrada:'07:00',saida:'17:00',intervalo:'01:00',usarPonto:true,proporcional:null,adicionais:{20:null,30:null,50:null,100:null}}];
  let row={id:1,numero:'27',revisao:1,status:'RASCUNHO',documento:structuredClone(doc),calculo:calculateDocument(doc),conferencias:[]};
  const calls=[],contract={id:4,id_vale:'CT-TESTE',descricao:'Contrato de teste',aditivos:[]};
  globalThis.apUser={id:10,perfil:'ADMIN',nome:'Teste'};
  globalThis.apApi={
    get:async route=>{
      calls.push(['GET',route]);if(route==='/contratos')return {data:{data:[contract]}};
      if(route.endsWith('/apropriacoes'))return {data:{apropriacoes:[{id:1,numero:'27',revisao:row.revisao}],modelos:[]}};
      if(route.endsWith('/integracoes/track'))return {data:{configurado:true,conectado:false}};
      if(route.endsWith('/integracoes/metrics'))return {data:{configurado:true}};
      if(route.endsWith('/gerador'))return {data:{destinos:[]}};
      return {data:structuredClone(row)};
    },
    put:async(route,body)=>{calls.push(['PUT',route,structuredClone(body)]);assert.equal(body.expectedRevision,row.revisao);row={...row,documento:structuredClone(body.documento),revisao:row.revisao+1,calculo:calculateDocument(body.documento)};return {data:structuredClone(row)};},
    post:async(route,body)=>{calls.push(['POST',route,body]);if(route.endsWith('/integracoes/track/conectar'))return {data:{configurado:true,conectado:true,nome:'Track Teste'}};if(route.endsWith('/partes-track')){if(!body.confirmar)return {data:{confirmacaoNecessaria:true,fonteHash:'track-snapshot',datasAlteradas:['2026-11-16']}};return {data:{...structuredClone(row),importacao:{registros:1,datas:['2026-11-16'],pendenciasTrack:1}}};}if(route.endsWith('/ponto-metrics')){if(!body.confirmar)return {data:{confirmacaoNecessaria:true,fonteHash:'metrics-snapshot',datasAlteradas:['2026-11-16']}};return {data:{...structuredClone(row),importacao:{registros:1,datas:['2026-11-16'],pendenciasIdentificacao:1}}};}if(route.endsWith('/gerador'))return {data:{workspaceId:'bm-test-target'}};return {data:structuredClone(row)};}
  };
  const out=path.join(root,'.local/teste-apropriacao-interface.cjs');await fs.mkdir(path.dirname(out),{recursive:true});
  await frontendRequire('esbuild').build({stdin:{contents:`
    import {act} from 'react';import {createRoot} from 'react-dom/client';
    import {MemoryRouter,useNavigate} from 'react-router-dom';
    import Apropriacao from './src/pages/Apropriacao.jsx';import Sidebar from './src/components/Sidebar.jsx';
    import useApropriacao from './src/hooks/useApropriacao.js';import {ToastProvider} from './src/context/ToastContext.jsx';
    function Page(){globalThis.apNavigate=useNavigate();return <><Sidebar recolhido={false} onToggle={()=>{}}/><Apropriacao/></>}
    function Hook(){globalThis.apHook=useApropriacao('4');return null;}
    globalThis.apMount=(node,hook=false)=>{const r=createRoot(node);r.render(hook?<ToastProvider><Hook/></ToastProvider>:<MemoryRouter initialEntries={['/medicao/apropriacao']} future={{v7_startTransition:true,v7_relativeSplatPath:true}}><ToastProvider><Page/></ToastProvider></MemoryRouter>);return r;};globalThis.apAct=act;
  `,resolveDir:path.join(root,'frontend'),loader:'jsx'},outfile:out,bundle:true,platform:'node',format:'cjs',jsx:'automatic',loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"test"','import.meta.env':'{}'},plugins:[{name:'fixtures',setup(build){
    build.onLoad({filter:/AuthContext\.jsx$/},()=>({contents:'export const useAuth=()=>({usuario:globalThis.apUser,logout:()=>{}});',loader:'js'}));
    build.onLoad({filter:/services[\\/]api\.js$/},()=>({contents:'export default globalThis.apApi;',loader:'js'}));
  }}]});
  require(out);const act=globalThis.apAct;document.body.innerHTML='<div id="root"></div>';let mounted;
  await act(async()=>{mounted=globalThis.apMount(document.querySelector('#root'));});
  const toasts=()=>[...document.querySelectorAll('[aria-label="Fechar aviso"]')].map(b=>b.parentElement);
  const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
  const click=async element=>{assert.ok(element,'elemento de clique não encontrado');await act(async()=>element.click());};
  const navigate=async section=>{await act(async()=>globalThis.apNavigate('/medicao/apropriacao'+(section?'/'+section:'')));};
  const input=async(name,value)=>{const el=document.querySelector(`[role="dialog"] [name="${name}"]`);assert.ok(el,'campo '+name);await act(async()=>{
    if(el.type==='checkbox'){if(el.checked!==value)el.click();return;}
    const prototype=el.tagName==='SELECT'?win.HTMLSelectElement.prototype:win.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype,'value').set.call(el,value);el.dispatchEvent(new win.Event('input',{bubbles:true}));el.dispatchEvent(new win.Event('change',{bubbles:true}));
  });};
  const submit=async()=>{const form=document.querySelector('[role="dialog"] form');assert.ok(form);await act(async()=>form.dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true})));};
  assert.match(document.querySelector('.ap-page').textContent,/BM 27/);assert.equal(document.querySelector('#submenu-apropriacao').querySelectorAll('a').length,9);
  for(const section of ['lancamentos','importacoes','ponto','efetivo','calendario','qqp','conferencia','arquivos','']){await navigate(section);assert.ok(document.querySelector('.ap-page h1'));}
  console.log('OK: nove seções nativas, carregamento do contrato e submenu.');
  await navigate('importacoes');assert.equal(document.querySelectorAll('.ad-files input[type="file"]').length,1);
  const range=document.querySelector('[aria-label="Período do ponto do Metrics"]');await act(async()=>{Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype,'value').set.call(range,'competencia');range.dispatchEvent(new win.Event('change',{bubbles:true}));});
  await click(button('Buscar ponto no Metrics'));assert.match(document.querySelector('[role="dialog"]').textContent,/Reiniciar as aprovações/);await click([...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent==='Confirmar'));
  const metricsCall=calls.filter(c=>c[1].endsWith('/ponto-metrics'));assert.equal(metricsCall.length,2);assert.equal(metricsCall[1][2].fonteHash,'metrics-snapshot');assert.equal(metricsCall[1][2].inicio,'2026-11-16');assert.equal(metricsCall[1][2].fim,'2026-12-15');assert.equal(metricsCall[1][2].confirmar,true);assert.ok(toasts().some(t=>/sem matrícula identificada/.test(t.textContent)));assert.equal(document.querySelector('.ad-workbench .ap-alert'),null);
  console.log('OK: busca direta do Metrics, competência, confirmação da fonte e matrículas pendentes.');
  await click(button('Conectar ao Omega-Track'));assert.ok(document.querySelector('[aria-label="Senha do Track"][type="password"]'));
  for(const [label,value]of [['Matrícula do Track','123'],['Senha do Track','fixture-password']])await act(async()=>{const el=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new win.Event('input',{bubbles:true}));});
  await submit();assert.equal(document.querySelector('[role="dialog"]'),null);assert.ok(button('Buscar partes no Track'));assert.ok(!JSON.stringify(row.documento).includes('fixture-password'));
  await click(button('Buscar partes no Track'));await click([...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent==='Confirmar'));const trackCall=calls.filter(c=>c[1].endsWith('/partes-track'));assert.equal(trackCall.length,2);assert.equal(trackCall[1][2].fonteHash,'track-snapshot');assert.equal(trackCall[1][2].confirmar,true);assert.ok(toasts().some(t=>/em rascunho/.test(t.textContent)));
  console.log('OK: conexão autenticada ao Track, importação por API e revisão de partes em rascunho.');
  await navigate('qqp');await click(button('Cadastrar item da QQP'));await input('codigo','2.1.99');await input('descricao','Equipamento de teste');await input('unidade','mês');await input('preco','-1');await submit();assert.ok(toasts().some(t=>/preço inválido/.test(t.textContent)));assert.ok(document.querySelector('[role="dialog"]'));assert.equal(document.querySelector('[role="dialog"] .ap-alert'),null);await input('preco','4200');await submit();assert.equal(document.querySelector('[role="dialog"]'),null);await click(button('Salvar'));
  assert.equal(row.documento.itens.length,2);assert.equal(row.documento.itens[1].preco,'4200');
  await click(document.querySelector('button[aria-label="Editar 2.1.99"]'));await input('preco','4300');await submit();await click(button('Salvar'));assert.equal(row.documento.itens.length,2);assert.equal(row.documento.itens[1].preco,'4300');
  console.log('OK: cadastro e edição da QQP, rejeição de preço negativo e salvamento.');
  await click(document.querySelector('button[aria-label="Editar 2.1.99"]'));await input('preco','-1');
  const errorsBefore=toasts().filter(t=>/preço inválido/.test(t.textContent)).length;
  await submit();await submit();assert.equal(toasts().filter(t=>/preço inválido/.test(t.textContent)).length,errorsBefore+2,'Uma nova tentativa com o mesmo erro continua notificando.');
  const errorToast=toasts().at(-1);assert.ok(errorToast.parentElement.classList.contains('fixed'));assert.ok(errorToast.parentElement.classList.contains('right-4'));assert.ok(errorToast.parentElement.classList.contains('top-20'));assert.equal(errorToast.closest('.ap-page'),null);assert.equal(document.querySelector('[role="dialog"] .ap-alert'),null);await click(errorToast.querySelector('[aria-label="Fechar aviso"]'));assert.equal(errorToast.isConnected,false);await click(document.querySelector('[aria-label="Fechar"]'));
  console.log('OK: erros do formulário aparecem em toasts fora da página, podem ser fechados e reaparecem em uma nova tentativa.');
  await navigate('lancamentos');await click(document.querySelector('button[aria-label="Editar m1"]'));await input('usarPonto',false);await input('saida','19:00');await submit();await click(button('Salvar'));assert.equal(calculateDocument(row.documento).resumo.total,'110');
  await navigate('ponto');await click(document.querySelector('button[aria-label="Editar m1"]'));await input('saida2','20:00');await submit();await click(button('Salvar'));assert.equal(calculateDocument(row.documento).resumo.total,'110');
  await navigate('lancamentos');await click(document.querySelector('button[aria-label="Editar m1"]'));await input('usarPonto',true);await submit();await click(button('Salvar'));assert.equal(calculateDocument(row.documento).resumo.total,'115');
  console.log('OK: horários manuais e vínculo ao ponto recalculam os adicionais.');
  await click(button('Lançar equipe / período'));await input('inicio','2026-11-17');await input('fim','2026-11-18');await input('ss','SS042/24');await click(document.querySelector('.ap-resource-list input'));await submit();await click(button('Salvar'));assert.equal(row.documento.lancamentos.length,3);
  await click(button('Lançar equipe / período'));await input('inicio','2026-11-17');await input('fim','2026-11-18');await input('ss','SS042/24');await click(document.querySelector('.ap-resource-list input'));await submit();await click(button('Salvar'));assert.equal(row.documento.lancamentos.length,3);
  console.log('OK: lançamento de equipe por período evita repetir matrícula/data/SS.');
  await navigate('conferencia');await click(button('Enviar ao gerador de BM'));await submit();assert.equal(sessionStorage.getItem('sinapse.gerador-bm.abrir.4'),'bm-test-target');assert.ok([...document.querySelectorAll('a')].some(a=>a.textContent.includes('Abrir esta medição')));
  console.log('OK: envio abre a medição correta no gerador.');
  // The daily grid follows the recovered pilot: last SS, batch approval and split.
  const setValue=async(selector,value)=>{const el=document.querySelector(selector);assert.ok(el,selector);await act(async()=>{const proto=el.tagName==='SELECT'?win.HTMLSelectElement.prototype:win.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);el.dispatchEvent(new win.Event('input',{bubbles:true}));el.dispatchEvent(new win.Event('change',{bubbles:true}));});};
  async function point(date,status='PRESENTE',present=true){await navigate('ponto');await click(button('Novo registro de ponto'));await input('matricula','m1');await input('data',date);await input('justificativa',status);if(present){await input('entrada1','07:00');await input('saida1','17:00');}await submit();await click(button('Salvar'));}
  await point('2026-11-19');await navigate('');await setValue('[aria-label="Data da apropriação"]','2026-11-19');await setValue('[aria-label="Tipo de efetivo"]','all');
  assert.equal(document.querySelector('button[aria-label="Aprovar lançamento m1"]').disabled,true);
  const beforePrevious=row.documento.lancamentos.length,beforeAmount=calculateDocument(row.documento).resumo.total;
  assert.ok(button('Última: SS042/24'));await click(button('Última: SS042/24'));
  assert.equal(row.documento.lancamentos.length,beforePrevious);assert.equal(calculateDocument(row.documento).resumo.total,beforeAmount);assert.equal(row.documento.fluxoDiario.dias['2026-11-19'].decisoes.m1.ssEscolhida,'SS042/24');assert.match(document.querySelector('.ad-grid').textContent,/SS selecionada/);assert.equal(document.querySelector('[role="dialog"]'),null);
  const approve=document.querySelector('button[aria-label="Aprovar lançamento m1"]');assert.equal(approve.disabled,false);await click(approve);assert.equal(document.querySelector('[role="dialog"]'),null);assert.equal(row.documento.lancamentos.find(l=>l.data==='2026-11-19').ss,'SS042/24');assert.equal(row.documento.lancamentos.find(l=>l.data==='2026-11-19').aprovado,true);
  console.log('OK: última SS seleciona e salva sem cobrar; aprovação direta confirma sem abrir edição.');
  await click([...document.querySelectorAll('.ad-metric')].find(b=>b.querySelector('small')?.textContent==='Aprovados'));
  await click(document.querySelector('button[aria-label="Ver lançamento m1"]'));await setValue('[aria-label="Percentual"]','50');await click(button('Adicionar destino'));
  const dest=document.querySelectorAll('[aria-label="SS do destino"]'),percent=document.querySelectorAll('[aria-label="Percentual"]');
  await act(async()=>{const set=(el,v)=>{Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new win.Event('input',{bubbles:true}));};set(dest[1],'SS128/26');set(percent[1],'50');});
  await submit();const split=row.documento.lancamentos.filter(l=>l.data==='2026-11-19');assert.equal(split.length,2);assert.equal(Number(calculateDocument({...row.documento,lancamentos:split}).resumo.total).toFixed(2),'100.00');
  await point('2026-11-20','ATESTADO',false);await navigate('');await setValue('[aria-label="Data da apropriação"]','2026-11-20');await click([...document.querySelectorAll('[role="tab"]')].find(b=>b.textContent.startsWith('Justificativas')));assert.match(document.querySelector('.ad-grid').textContent,/ATESTADO/);
  await click(document.querySelector('button[aria-label="Ver lançamento m1"]'));await click(button('Salvar como controle'));assert.equal(row.documento.lancamentos.find(l=>l.data==='2026-11-20').controle,true);
  await point('2026-11-21');await navigate('');await setValue('[aria-label="Data da apropriação"]','2026-11-21');await click([...document.querySelectorAll('[role="tab"]')].find(b=>b.textContent.startsWith('Pessoas')));await click(document.querySelector('input[aria-label="Selecionar Pessoa de teste"]'));await setValue('[aria-label="SS para o lote"]','SS043/25');await click(button('Aplicar SS e aprovar'));assert.equal(row.documento.lancamentos.find(l=>l.data==='2026-11-21').ss,'SS043/25');assert.equal(row.documento.lancamentos.find(l=>l.data==='2026-11-21').aprovado,true);
  console.log('OK: grade do piloto, última SS, divisão sem duplicar diária, justificativas e aprovação em lote.');
  await navigate('conferencia');
  const valorConferencia = label => {
    const titulo = [...document.querySelectorAll('.ad-workbench dt')].find(el => el.textContent === label);
    assert.ok(titulo, label);
    return Number(titulo.nextElementSibling.textContent.replace(/[^\d,]/g,'').replace(',','.'));
  };
  const conferirDia = async data => {
    await setValue('[aria-label="Data da apropriação"]', data);
    return {
      diario: valorConferencia('Total aprovado do dia'),
      acumulado: valorConferencia('Total acumulado do BM 27')
    };
  };
  assert.deepEqual(await conferirDia('2026-11-16'), {diario:115, acumulado:115});
  const dia17 = await conferirDia('2026-11-17');
  const dia18 = await conferirDia('2026-11-18');
  const acumulado19 = Number((115 + dia17.diario + dia18.diario + 100).toFixed(2));
  assert.deepEqual(await conferirDia('2026-11-19'), {diario:100, acumulado:acumulado19});
  assert.deepEqual(await conferirDia('2026-11-20'), {diario:0, acumulado:acumulado19});
  const dia21 = await conferirDia('2026-11-21');
  assert.ok(dia21.diario > 0);
  assert.equal(dia21.acumulado, Number((acumulado19 + dia21.diario).toFixed(2)));
  await click(button('Enviar acumulado ao Gerador de BM'));
  assert.match(document.querySelector('[role="dialog"]').textContent,/até 21\/11\/2026/);
  await submit();
  const envioAcumulado=calls.filter(c=>c[0]==='POST'&&c[1].endsWith('/gerador')).at(-1);
  assert.equal(envioAcumulado[2].ate,'2026-11-21');
  console.log('OK: conferência soma as diárias aprovadas até a data selecionada.');
  await point('2026-11-23');await navigate('');await setValue('[aria-label="Data da apropriação"]','2026-11-23');await setValue('[aria-label="Tipo de efetivo"]','all');
  const ssPicker=()=>document.querySelector('[aria-label="Selecionar SS para m1"]');
  assert.match(ssPicker().textContent,/SS a definir/);const beforeSsCount=row.documento.lancamentos.length,beforeSsTotal=calculateDocument(row.documento).resumo.total;
  await click(ssPicker());assert.equal(ssPicker().getAttribute('aria-expanded'),'true');const ssList=document.querySelector('[role="listbox"]');assert.ok(ssList,'lista de SS abre ao clicar na situação');assert.equal(document.querySelector('[role="dialog"]'),null);
  await click([...ssList.querySelectorAll('[role="option"]')].find(o=>o.textContent.trim()==='SS043/25'));
  assert.equal(row.documento.fluxoDiario.dias['2026-11-23'].decisoes.m1.ssEscolhida,'SS043/25');assert.equal(row.documento.lancamentos.length,beforeSsCount);assert.equal(calculateDocument(row.documento).resumo.total,beforeSsTotal);assert.equal(ssPicker().getAttribute('aria-expanded'),'false');assert.match(ssPicker().textContent,/SS043\/25/);
  await navigate('importacoes');await navigate('');await setValue('[aria-label="Data da apropriação"]','2026-11-23');await setValue('[aria-label="Tipo de efetivo"]','all');assert.match(ssPicker().textContent,/SS043\/25/);
  await click(document.querySelector('[aria-label="Aprovar lançamento m1"]'));const inlineEntries=row.documento.lancamentos.filter(l=>l.data==='2026-11-23');assert.equal(inlineEntries.length,1);assert.equal(inlineEntries[0].ss,'SS043/25');assert.equal(inlineEntries[0].aprovado,true);
  console.log('OK: clicar em SS a definir abre a lista, salva a escolha sem cobrar e permite aprovar direto após reabrir.');
  const beforePointFilters=structuredClone(row),filterDoc=structuredClone(row.documento);
  filterDoc.recursos.push({id:'mf',matricula:'mf',nome:'Pessoa com falha',tipo:'MOD',codigoItem:doc.itens[0].codigo},{id:'mj',matricula:'mj',nome:'Pessoa afastada',tipo:'MOD',codigoItem:doc.itens[0].codigo});
  filterDoc.pontos.push({id:'pf',matricula:'mf',nome:'Pessoa com falha',data:'2026-11-24',entrada1:'07:00',saida2:'',justificativa:'PRESENTE',departamento:'Andaimes',origemMetrics:{sistema:'omega-metrics'}},{id:'pj',matricula:'mj',data:'2026-11-24',entrada1:'',saida2:'',justificativa:'ATESTADO MEDICO',departamento:'Andaimes'},{...filterDoc.pontos[0],id:'duplicado'});
  filterDoc.fluxoDiario.dias['2026-11-24']={fontes:{ponto:{registros:[]}},decisoes:{}};
  row={...row,documento:filterDoc,calculo:calculateDocument(filterDoc)};
  await act(async()=>mounted.unmount());document.body.innerHTML='<div id="root"></div>';await act(async()=>{mounted=globalThis.apMount(document.querySelector('#root'));});await navigate('ponto');
  await navigate('');
  await setValue('[aria-label="Data da apropriação"]','2026-11-24');
  await setValue('[aria-label="Tipo de efetivo"]','all');
  await setValue('[aria-label="Situação"]','review');
  const reviewRow=document.querySelector('[aria-label="Ver lançamento mf"]').closest('tr');
  assert.match(reviewRow.textContent,/Entrada 1 e Saída 2/);
  const pointLink=reviewRow.querySelector('.ad-review-reasons a');
  await click(pointLink);
  assert.equal(document.querySelector('[aria-label="Pesquisar registros"]').value,'Pessoa com falha');
  assert.equal(document.querySelector('[aria-label="Filtrar data"]').value,'2026-11-24');
  assert.equal(document.querySelectorAll('.ap-table [title="Editar"]').length,1);
  await navigate('conferencia');
  const issueForMf=()=>[...document.querySelectorAll('.ap-table tbody tr')].find(r=>r.textContent.includes('mf')&&r.textContent.includes('Entrada 1'));
  assert.ok(issueForMf());
  await click(issueForMf().querySelector('[title="Editar"]'));
  assert.equal(document.querySelector('[aria-label="Pesquisar registros"]').value,'Pessoa com falha');
  await click(button('Limpar filtros do ponto'));
  const writesBeforeFilters=calls.filter(c=>c[0]==='PUT').length;
  await setValue('[aria-label="Filtrar pendências do ponto"]','clock');assert.ok(document.querySelector('[aria-label="Editar mf"]'));assert.equal(document.querySelector('[aria-label="Editar mj"]'),null);assert.match(document.querySelector('.ap-table tbody').textContent,/Confira Entrada 1 e Saída 2/);
  await setValue('[aria-label="Filtrar departamento do ponto"]','Andaimes');await setValue('[aria-label="Filtrar justificativa do ponto"]','PRESENTE');await setValue('[aria-label="Filtrar situação do ponto"]','review');await setValue('[aria-label="Pesquisar registros"]','com falha');assert.equal(document.querySelectorAll('.ap-table tbody [title="Editar"]').length,1);
  await setValue('[aria-label="Filtrar data"]','2026-11-25');assert.equal(document.querySelector('[aria-label="Editar mf"]'),null);await setValue('[aria-label="Filtrar data"]','2026-11-24');assert.ok(document.querySelector('[aria-label="Editar mf"]'));assert.equal(calls.filter(c=>c[0]==='PUT').length,writesBeforeFilters,'Filtrar não grava nem altera dados.');
  await click(document.querySelector('[aria-label="Editar mf"]'));await input('saida2','17:00');await submit();await click(button('Salvar'));assert.equal(document.querySelector('[aria-label="Filtrar pendências do ponto"]').value,'clock');assert.equal(document.querySelector('[aria-label="Editar mf"]'),null,'Corrigir a batida retira o registro do filtro de horário incorreto.');assert.equal(row.documento.pontos.find(p=>p.id==='pf').saida2,'17:00');assert.equal(calculateDocument(row.documento).resumo.total,beforePointFilters.calculo.resumo.total);
  await click(button('Limpar filtros do ponto'));assert.equal(document.querySelector('[aria-label="Pesquisar registros"]').value,'');assert.equal(document.querySelector('[aria-label="Filtrar data"]').value,'');assert.equal(document.querySelector('[aria-label="Filtrar departamento do ponto"]').value,'');
  await setValue('[aria-label="Filtrar pendências do ponto"]','duplicate');assert.equal(document.querySelectorAll('.ap-table tbody [title="Editar"]').length,2);
  await click(button('Limpar filtros do ponto'));await setValue('[aria-label="Filtrar justificativa do ponto"]','ATESTADO MEDICO');assert.ok(document.querySelector('[aria-label="Editar mj"]'));assert.match(document.querySelector('.ap-table tbody').textContent,/Sem pendências/);
  await navigate('conferencia');
  assert.equal(issueForMf(),undefined,'A correção remove a causa da lista da conferência.');
  const pendingMf=[...document.querySelectorAll('.ap-table tbody tr')].find(r=>r.textContent.includes('mf')&&r.textContent.includes('SS a definir'));
  assert.ok(pendingMf);
  await click(pendingMf.querySelector('[title="Editar"]'));
  assert.match(document.querySelector('[role="dialog"]').textContent,/Pessoa com falha/);
  console.log('OK: Revisar e Conferência abrem o ajuste da pessoa e da data; corrigir o ponto atualiza a pendência para a escolha da SS.');
  console.log('OK: Ponto e presença combina pendência, situação, departamento, justificativa, busca e data; mostra motivos, limpa filtros e retira a batida corrigida sem alterar valores.');
  await act(async()=>mounted.unmount());row=beforePointFilters;document.body.innerHTML='<div id="root"></div>';await act(async()=>{mounted=globalThis.apMount(document.querySelector('#root'));});
  await act(async()=>mounted.unmount());
  // Opening from another BM must not silently select the latest appropriation.
  sessionStorage.setItem('sinapse.apropriacao.abrir.4','26');document.body.innerHTML='<div id="root"></div>';
  await act(async()=>{mounted=globalThis.apMount(document.querySelector('#root'));});
  assert.ok(toasts().some(t=>/BM 26 ainda não tem apropriação/.test(t.textContent)));assert.equal(document.querySelector('.ad-grid'),null);await act(async()=>mounted.unmount());
  sessionStorage.setItem('sinapse.apropriacao.abrir.4','27');document.body.innerHTML='<div id="root"></div>';
  await act(async()=>{mounted=globalThis.apMount(document.querySelector('#root'));});assert.match(document.querySelector('.ap-context').textContent,/BM 27/);await act(async()=>mounted.unmount());
  console.log('OK: atalho do gerador abre o BM solicitado sem misturar competências.');
  // Exercise serialized writes while the first request is in flight.
  document.body.innerHTML='<div id="root"></div>';await act(async()=>{mounted=globalThis.apMount(document.querySelector('#root'),true);});
  let resolveFirst;const snapshots=[];globalThis.apApi.put=async(route,body)=>{snapshots.push(structuredClone(body));if(snapshots.length===1)await new Promise(resolve=>resolveFirst=resolve);return {data:{...row,revisao:body.expectedRevision+1,documento:structuredClone(body.documento)}};};
  await act(async()=>globalThis.apHook.abrir(structuredClone(row)));await act(async()=>globalThis.apHook.editar(next=>{next.configuracao.empresa='Primeira edição';return next;}));let saving;await act(async()=>{saving=globalThis.apHook.salvar();});
  await act(async()=>globalThis.apHook.editar(next=>{next.configuracao.empresa='Segunda edição';return next;}));await act(async()=>{resolveFirst();await saving;});
  assert.equal(snapshots.length,2);assert.equal(snapshots[1].expectedRevision,snapshots[0].expectedRevision+1);assert.equal(globalThis.apHook.documento.configuracao.empresa,'Segunda edição');assert.equal(globalThis.apHook.estado,'Salvo');
  // Old-revision drafts remain downloadable, without overwriting the server copy.
  sessionStorage.setItem('sinapse.apropriacao.rascunho.4.1',JSON.stringify({revisao:1,documento:doc}));await act(async()=>globalThis.apHook.abrir({...row,revisao:100}));assert.ok(sessionStorage.getItem('sinapse.apropriacao.rascunho.4.1.conflito'));assert.equal(globalThis.apHook.registro.revisao,100);
  console.log('OK: gravações concorrentes em fila e recuperação de rascunho em conflito.');
  // A deliberate reset clears older local drafts without reviving erased data.
  const resetDoc={...structuredClone(doc),lancamentos:[],pontos:[],fluxoDiario:{dias:{},ultimasSs:{}},origem:null,reinicio:{revisao:101,em:'2026-12-08T00:00:00Z'}};
  sessionStorage.setItem('sinapse.apropriacao.rascunho.4.1',JSON.stringify({revisao:100,documento:doc}));
  await act(async()=>globalThis.apHook.abrir({...row,revisao:101,documento:resetDoc}));
  assert.equal(globalThis.apHook.documento.lancamentos.length,0);assert.equal(globalThis.apHook.documento.pontos.length,0);assert.equal(sessionStorage.getItem('sinapse.apropriacao.rascunho.4.1'),null);assert.equal(sessionStorage.getItem('sinapse.apropriacao.rascunho.4.1.conflito'),null);assert.equal(globalThis.apHook.erro,'');
  // A newer conflict is still recoverable after the reset.
  sessionStorage.setItem('sinapse.apropriacao.rascunho.4.1',JSON.stringify({revisao:101,documento:{...resetDoc,configuracao:{...resetDoc.configuracao,empresa:'Edição após limpeza'}}}));
  await act(async()=>globalThis.apHook.abrir({...row,revisao:102,documento:resetDoc}));assert.ok(sessionStorage.getItem('sinapse.apropriacao.rascunho.4.1.conflito'));assert.match(globalThis.apHook.erro,/outra revisão/);
  console.log('OK: limpeza explícita descarta rascunhos antigos e mantém a recuperação de edições posteriores.');

  await act(async()=>mounted.unmount());await win.happyDOM.abort();assert.ok(calls.some(c=>c[0]==='PUT'));
}
main().then(()=>process.exit(0)).catch(error=>{console.error(error);process.exit(1);});
