'use strict';
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),{createRequire}=require('node:module'),{pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'..'),frontendRequire=createRequire(path.join(root,'frontend/package.json'));
async function main(){
 const {Window}=await import('happy-dom'),win=new Window({url:'http://sinapse.test',settings:{disableIframePageLoading:true}});
 for(const name of ['window','document','navigator','HTMLElement','HTMLInputElement','HTMLSelectElement','Node','Event','MouseEvent','sessionStorage','MutationObserver'])Object.defineProperty(globalThis,name,{configurable:true,writable:true,value:name==='window'?win:win[name]});globalThis.requestAnimationFrame=win.requestAnimationFrame.bind(win);globalThis.cancelAnimationFrame=win.cancelAnimationFrame.bind(win);globalThis.getComputedStyle=win.getComputedStyle.bind(win);globalThis.IS_REACT_ACT_ENVIRONMENT=true;
 const {emptyDocument,calculateDocument}=await import(pathToFileURL(path.join(root,'modules/apropriacao/calculos.mjs')).href),doc=emptyDocument({numero:'27',inicio:'2026-11-16',fim:'2026-12-15'}),day='2026-11-26';doc.configuracao.diasBase='21';doc.itens=[{codigo:'2.2.1.1.99',descricao:'Mecânico',unidade:'Homemxmês',preco:'2100',quantidade:'10',tipo:'MOI'}];doc.ss=['SS200/26'];doc.recursos=[1,2,3,4,5,6].map(n=>({id:'m'+n,matricula:'m'+n,nome:'Pessoa '+n,tipo:'MOI',codigoItem:doc.itens[0].codigo}));doc.pontos=doc.recursos.map(r=>({id:'p'+r.id,matricula:r.matricula,nome:r.nome,data:day,entrada1:'07:00',saida1:'12:00',entrada2:'13:00',saida2:'17:00',normais:'9',extra50:'0',noturno:'0',justificativa:'PRESENTE'}));doc.fluxoDiario={ultimasSs:{m2:'SS042/24',m4:'SS128/26'},dias:{[day]:{fontes:{ponto:{registros:doc.pontos},rdo:{registros:[{matricula:'m1',data:day,grupo:'frente',ss:'SS016/26'},{matricula:'m3',data:day,grupo:'frente',ss:'SS113/24'}]}},decisoes:{}}}};
 let serverRow={id:1,numero:'27',revisao:1,status:'RASCUNHO',documento:doc,calculo:calculateDocument(doc),conferencias:[]},inFlight=0,maxInFlight=0;const writes=[];
 globalThis.gridFixture=structuredClone(serverRow);globalThis.gridApi={get:async()=>({data:{configurado:false}}),put:async(route,body)=>{inFlight++;maxInFlight=Math.max(maxInFlight,inFlight);return new Promise((resolve,reject)=>writes.push({body:structuredClone(body),resolve:()=>{inFlight--;assert.equal(body.expectedRevision,serverRow.revisao);serverRow={...serverRow,revisao:serverRow.revisao+1,documento:structuredClone(body.documento),calculo:calculateDocument(body.documento)};resolve({data:structuredClone(serverRow)});},reject:()=>{inFlight--;reject(Error('Falha de rede simulada'));}}));}};
 const out=path.join(root,'.local/teste-concorrencia-apropriacao.cjs');await frontendRequire('esbuild').build({stdin:{contents:`import {act,useEffect} from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';import useApropriacao from './src/hooks/useApropriacao.js';import {ToastProvider} from './src/context/ToastContext.jsx';import ApropriacaoDiaria from './src/components/medicao/ApropriacaoDiaria.jsx';import {calculateDocument} from '../modules/apropriacao/calculos.mjs';
 function Scenario(){const editor=useApropriacao('4');globalThis.gridEditor=editor;useEffect(()=>editor.abrir(globalThis.gridFixture),[]);return editor.documento?<><output id="save-status">{editor.estado}</output><ApropriacaoDiaria documento={editor.documento} calculo={calculateDocument(editor.documento)} dia="2026-11-26" setDia={()=>{}} onAlterar={editor.editar} onSalvar={editor.salvar} onReceber={editor.abrir} onErro={editor.setErro} prefix="/contratos/4/apropriacoes/1"/></>:null;}
 globalThis.gridAct=act;globalThis.gridMount=node=>{const r=createRoot(node);r.render(<MemoryRouter future={{v7_startTransition:true,v7_relativeSplatPath:true}}><ToastProvider><Scenario/></ToastProvider></MemoryRouter>);return r;};`,resolveDir:path.join(root,'frontend'),loader:'jsx'},outfile:out,bundle:true,platform:'node',format:'cjs',jsx:'automatic',loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"test"','import.meta.env':'{}'},plugins:[{name:'api-fixture',setup(build){build.onLoad({filter:/services[\\/]api\.js$/},()=>({contents:'export default globalThis.gridApi;',loader:'js'}));}}]});require(out);
 const act=globalThis.gridAct;document.body.innerHTML='<div id="root"></div>';let mounted;try{
 await act(async()=>{mounted=globalThis.gridMount(document.querySelector('#root'));});
 const toasts=()=>[...document.querySelectorAll('[aria-label="Fechar aviso"]')].map(b=>b.parentElement);
 const approve=n=>document.querySelector(`[aria-label="Aprovar lançamento m${n}"]`),previous=n=>[...document.querySelectorAll('.ad-last-ss')].find(b=>b.closest('tr').querySelector(`[aria-label="Ver lançamento m${n}"]`));
 const click=async el=>{assert.ok(el);await act(async()=>el.click());},settle=async()=>act(async()=>{await new Promise(r=>setTimeout(r,0));});
 const filter=document.querySelector('[aria-label="Situação"]');await act(async()=>{Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype,'value').set.call(filter,'all');filter.dispatchEvent(new win.Event('change',{bubbles:true}));});
 await click(approve(1));assert.equal(writes.length,1);assert.equal(approve(1).disabled,true);assert.equal(previous(2).disabled,false,'Aprovar uma pessoa não deve bloquear a última SS de outra.');
 await click(previous(2));assert.equal(globalThis.gridEditor.documento.fluxoDiario.dias[day].decisoes.m2.ssEscolhida,'SS042/24');assert.equal(approve(3).disabled,false,'Selecionar a última SS não deve bloquear a aprovação de outra pessoa.');
 await click(approve(3));assert.equal(previous(4).disabled,false);
 const picker=n=>document.querySelector('[aria-label="Selecionar SS para m'+n+'"]');assert.equal(picker(5).disabled,false);await click(picker(5));const ssList=document.querySelector('[role="listbox"]');assert.ok(ssList);await click([...ssList.querySelectorAll('[role="option"]')].find(o=>o.textContent.trim()==='SS200/26'));assert.equal(globalThis.gridEditor.documento.fluxoDiario.dias[day].decisoes.m5.ssEscolhida,'SS200/26');assert.equal(picker(6).disabled,false,'Escolher SS não bloqueia as demais linhas.');assert.equal(globalThis.gridEditor.documento.lancamentos.length,2);assert.equal(writes.length,1,'As gravações no banco continuam em fila.');assert.equal(globalThis.gridEditor.documento.lancamentos.length,2);assert.equal(calculateDocument(globalThis.gridEditor.documento).resumo.total,'200');
 await act(async()=>writes[0].resolve());await settle();assert.equal(writes.length,2);assert.equal(writes[1].body.documento.lancamentos.length,2);assert.equal(writes[1].body.documento.fluxoDiario.dias[day].decisoes.m5.ssEscolhida,'SS200/26');assert.equal(writes[1].body.documento.fluxoDiario.dias[day].decisoes.m2.ssEscolhida,'SS042/24');await act(async()=>writes[1].resolve());await settle();assert.equal(document.querySelector('#save-status').textContent,'Salvo');assert.equal(approve(2).disabled,false);assert.equal(previous(4).disabled,false);assert.equal(maxInFlight,1);
 console.log('OK: aprovação e última SS de pessoas diferentes continuam disponíveis durante a gravação, sem perder alterações.');
 await click(previous(4));assert.equal(writes.length,3);
 const workbench=document.querySelector('.ad-workbench'),childrenBefore=[...workbench.children],tableBefore=document.querySelector('.ad-grid'),scroll=document.querySelector('.ad-table-scroll');scroll.scrollTop=60;approve(2).focus();const focused=document.activeElement;
 await act(async()=>writes[2].reject());await settle();assert.equal(approve(2).disabled,false);assert.equal(approve(4).disabled,false);assert.equal(toasts().filter(t=>/Falha de rede simulada/.test(t.textContent)).length,1,'Uma falha gera um único toast, mesmo ao passar pelo salvamento e pela ação.');assert.equal(document.querySelector('.ad-workbench .ap-alert'),null);assert.equal(document.querySelector('#save-status').textContent,'Não salvo');
 const failureToast=toasts().find(t=>/Falha de rede simulada/.test(t.textContent));assert.equal(failureToast.closest('.ad-workbench'),null);assert.ok(failureToast.parentElement.classList.contains('fixed'));assert.deepEqual([...workbench.children],childrenBefore);assert.equal(document.querySelector('.ad-grid'),tableBefore);assert.equal(scroll.scrollTop,60);assert.equal(document.activeElement,focused);assert.equal(filter.value,'all');
 console.log('OK: falha de gravação libera os botões e preserva o rascunho para tentar novamente.');
 await act(async()=>{approve(2).click();approve(2).click();approve(4).click();});assert.equal(writes.length,4);assert.equal(globalThis.gridEditor.documento.lancamentos.length,4);assert.equal(calculateDocument(globalThis.gridEditor.documento).resumo.total,'400');
 await act(async()=>writes[3].resolve());await settle();assert.equal(writes.length,5);assert.equal(writes[4].body.documento.lancamentos.length,4);await act(async()=>writes[4].resolve());await settle();assert.equal(serverRow.documento.lancamentos.length,4);assert.equal(serverRow.calculo.resumo.total,'400');assert.equal(maxInFlight,1);
 console.log('OK: cliques rápidos e repetidos não duplicam aprovações nem sobrescrevem outras linhas.');
 const successes=toasts().filter(t=>/Lançamento aprovado/.test(t.textContent));assert.ok(successes.length>0);assert.ok(successes.every(t=>!t.closest('.ad-workbench')));assert.deepEqual([...workbench.children],childrenBefore);
 await act(async()=>globalThis.gridEditor.editar(current=>({...current,configuracao:{...current.configuracao,empresa:'Teste do salvamento automático'}})));
 await act(async()=>new Promise(resolve=>setTimeout(resolve,1300)));assert.equal(writes.length,6,'A edição dispara o salvamento automático.');await act(async()=>writes[5].reject());await settle();assert.equal(toasts().filter(t=>/Falha de rede simulada/.test(t.textContent)).length,2,'A falha do salvamento automático também gera um toast.');assert.equal(document.querySelector('#save-status').textContent,'Não salvo');assert.ok(sessionStorage.getItem('sinapse.apropriacao.rascunho.4.1'));assert.deepEqual([...workbench.children],childrenBefore);
 console.log('OK: toasts de sucesso e erro ficam fora da lista, preservam seus elementos, rolagem, foco e filtros; falha no salvamento automático também notifica.');
 // Review selection is independent from approval eligibility. Deletion affects
 // only the daily appropriation and must survive saving/reopening/import evidence.
 await act(async()=>mounted.unmount());
 const reviewDoc=structuredClone(doc),entry=(id,matricula,data=day)=>({id,matricula,data,ss:'SS016/26',entrada:'07:00',saida:'17:00',intervalo:'01:00',proporcional:null,adicionais:{},aprovado:true});
 reviewDoc.lancamentos=[entry('approved-m2','m2'),entry('another-day','m1','2026-11-25')];
 reviewDoc.pontos.push({...reviewDoc.pontos[2],id:'duplicate-m3'});
 reviewDoc.fluxoDiario.dias[day].fontes.rdo.registros.push({matricula:'m1',data:day,grupo:'frente',ss:'SS042/24'});
 serverRow={...serverRow,id:2,revisao:1,documento:reviewDoc,calculo:calculateDocument(reviewDoc)};globalThis.gridFixture=structuredClone(serverRow);
 let deleteWrites=0;globalThis.gridApi.put=async(route,body)=>{assert.equal(body.expectedRevision,serverRow.revisao);deleteWrites++;serverRow={...serverRow,revisao:serverRow.revisao+1,documento:structuredClone(body.documento),calculo:calculateDocument(body.documento)};return {data:structuredClone(serverRow)};};
 document.body.innerHTML='<div id="root"></div>';await act(async()=>{mounted=globalThis.gridMount(document.querySelector('#root'));});
 const setFilter=async value=>act(async()=>{const el=document.querySelector('[aria-label="Situação"]');Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype,'value').set.call(el,value);el.dispatchEvent(new win.Event('change',{bubbles:true}));});
 const checkbox=n=>document.querySelector('[aria-label="Selecionar Pessoa '+n+'"]'),remove=n=>document.querySelector('[aria-label="Excluir registro m'+n+'"]'),dialogButton=label=>[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()===label);
 await setFilter('review');assert.ok(checkbox(1));assert.equal(checkbox(1).disabled,false,'Revisar permite marcar mesmo havendo conflito.');assert.equal(checkbox(3).disabled,false);assert.equal(approve(1).disabled,true,'O conflito continua exigindo conferência antes de aprovar.');
 const beforeDelete=JSON.stringify(serverRow.documento);await click(remove(1));assert.match(document.querySelector('[role="dialog"]').textContent,/Pessoa 1/);await click(dialogButton('Cancelar'));assert.equal(JSON.stringify(serverRow.documento),beforeDelete);assert.equal(deleteWrites,0);
 await click(document.querySelector('[aria-label="Selecionar lançamentos desta página"]'));assert.equal(checkbox(1).checked,true);assert.equal(checkbox(3).checked,true);
 await click([...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Excluir selecionados'));await act(async()=>{dialogButton('Excluir').click();dialogButton('Excluir')?.click();});
 assert.equal(deleteWrites,1,'Clique repetido não repete a exclusão.');assert.equal(checkbox(1),null);assert.equal(checkbox(3),null);assert.deepEqual(serverRow.documento.pontos,reviewDoc.pontos);assert.deepEqual(serverRow.documento.fluxoDiario.dias[day].fontes,reviewDoc.fluxoDiario.dias[day].fontes);assert.equal(serverRow.documento.lancamentos.length,2);
 globalThis.gridFixture=structuredClone(serverRow);await act(async()=>mounted.unmount());document.body.innerHTML='<div id="root"></div>';await act(async()=>{mounted=globalThis.gridMount(document.querySelector('#root'));});await setFilter('review');assert.equal(checkbox(1),null);assert.equal(checkbox(3),null);
 await setFilter('approved');assert.ok(remove(2));await click(remove(2));await click(dialogButton('Excluir'));assert.equal(deleteWrites,2);assert.deepEqual(serverRow.documento.lancamentos.map(l=>l.id),['another-day']);assert.equal(serverRow.calculo.resumo.total,'100');assert.equal(serverRow.documento.recursos.length,6);assert.ok(toasts().some(t=>/Registro excluído/.test(t.textContent)));assert.equal(document.querySelector('.ad-workbench .ap-alert'),null);
 console.log('OK: filtro Revisar permite seleção e seleção de página sem aprovar conflitos; exclusão individual/em lote pede confirmação, persiste e preserva ponto, fontes, cadastros e outros dias.');
 await act(async()=>mounted.unmount());
 const batchDoc = structuredClone(doc);
 batchDoc.fluxoDiario.dias[day].decisoes.m2 = {ssEscolhida:'SS042/24'};
 batchDoc.lancamentos = ['SS016/26','SS113/24'].map((ss,index)=>({
   ...entry('parcela-'+index,'m4'), ss, aprovado:false, proporcional:index ? '0.75' : '0.25'
 }));
 serverRow = {...serverRow,id:3,revisao:1,documento:batchDoc,calculo:calculateDocument(batchDoc)};
 globalThis.gridFixture = structuredClone(serverRow);
 document.body.innerHTML = '<div id="root"></div>';
 await act(async()=>{mounted=globalThis.gridMount(document.querySelector('#root'));});
 await setFilter('all');
 const batchApprove = () => [...document.querySelectorAll('.ad-batch button')].find(b=>b.textContent.includes('Aprovar selecionados'));
 await click(checkbox(6));
 assert.equal(batchApprove(),undefined,'Somente registros pendentes de SS estão marcados.');
 for (const n of [1,2,4]) await click(checkbox(n));
 assert.match(batchApprove().textContent,/\(3\)/);
 const beforeBatchWrites = deleteWrites;
 await act(async()=>{const button=batchApprove();button.click();button.click();});
 assert.equal(deleteWrites,beforeBatchWrites+1,'O lote inteiro usa uma única gravação.');
 const lines = serverRow.documento.lancamentos;
 assert.deepEqual(lines.filter(l=>l.matricula==='m4').map(l=>[l.ss,l.proporcional]),[['SS016/26','0.25'],['SS113/24','0.75']]);
 assert.deepEqual(lines.filter(l=>l.matricula!=='m4').map(l=>[l.matricula,l.ss]).sort(),[['m1','SS016/26'],['m2','SS042/24']]);
 assert.ok(lines.every(l=>l.aprovado));
 assert.equal(checkbox(6).checked,true);
 assert.equal(batchApprove(),undefined);
 console.log('OK: aprovação em lote respeita a seleção, a SS de cada pessoa e os percentuais de rateio.');
 }finally{if(mounted)await act(async()=>mounted.unmount());await win.happyDOM.abort();}
}
main().then(()=>process.exit(0)).catch(error=>{console.error(error);process.exit(1);});
