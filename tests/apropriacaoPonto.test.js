'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url');
const load=file=>import(pathToFileURL(path.resolve(__dirname,'..',file)).href);
async function fixture(){
 const {emptyDocument}=await load('modules/apropriacao/calculos.mjs');
 const doc=emptyDocument({numero:'27',inicio:'2026-11-16',fim:'2026-12-15'});doc.configuracao.diasBase='21';doc.itens=[{codigo:'base',descricao:'Mecânico',unidade:'Homemxmês',preco:'2100',quantidade:'10',tipo:'MOI'}];
 doc.recursos=[1,2,3,4].map(n=>({id:'m'+n,matricula:'m'+n,nome:n===1?'João Mecânico':'Pessoa '+n,tipo:'MOI',codigoItem:'base'}));
 const point=(id,matricula,extra={})=>({id,matricula,data:'2026-11-26',entrada1:'07:00',saida1:'12:00',entrada2:'13:00',saida2:'17:00',justificativa:'PRESENTE',departamento:'Montagem',...extra});
 doc.pontos=[point('p1','m1'),point('p2','m2',{saida2:'',saida1:'',entrada2:''}),point('p3','m3',{entrada1:'',saida1:'',entrada2:'',saida2:'',justificativa:'ATESTADO MEDICO',departamento:'Manutenção'}),point('p4','m4',{entrada1:'22:00',saida1:'',entrada2:'',saida2:'06:00',origemMetrics:{sistema:'omega-metrics'}})];
 doc.lancamentos=['m1','m4'].map((matricula,i)=>({id:'l'+i,matricula,data:'2026-11-26',ss:'SS016/26',entrada:i===0?'07:00':'22:00',saida:i===0?'17:00':'06:00',intervalo:'01:00',usarPonto:true,proporcional:null,adicionais:{},aprovado:true}));
 return {doc,point};
}
test('Ponto: horários incompletos geram pendência; ausência justificada e virada de dia não geram falso erro',async()=>{
 const {doc}=await fixture(),{calculateDocument}=await load('modules/apropriacao/calculos.mjs'),{conferirPontos,filtrarPontos}=await load('frontend/src/utils/apropriacaoPonto.js');
 const before=JSON.stringify(doc),rows=conferirPontos(doc,calculateDocument(doc));assert.equal(JSON.stringify(doc),before);
 assert.equal(rows[0].estado,'approved');assert.equal(rows[0].temPendencias,false);assert.ok(rows[1].tags.includes('clock'));assert.ok(rows[1].tags.includes('unallocated'));assert.equal(rows[2].estado,'control');assert.equal(rows[2].temPendencias,false);assert.equal(rows[3].temPendencias,false,'Metrics aceita virada do dia e não exige batidas intermediárias.');
 assert.deepEqual(filtrarPontos(rows,{pendencia:'pending'}).map(r=>r.id),['p2']);assert.deepEqual(filtrarPontos(rows,{pendencia:'noclock'}).map(r=>r.id),['p3']);
});
test('Ponto: identifica matrícula/QQP, duplicidade, calendário e horário inválido com seus motivos',async()=>{
 const {doc,point}=await fixture(),{calculateDocument}=await load('modules/apropriacao/calculos.mjs'),{conferirPontos,filtrarPontos}=await load('frontend/src/utils/apropriacaoPonto.js');
 doc.pontos.push(point('dup','m1'),point('unknown','METRICS:NOM_X',{nome:'Sem vínculo'}),point('outside','m2',{data:'2026-12-20',entrada1:'25:00'}));doc.recursos[1].codigoItem='inexistente';
 const rows=conferirPontos(doc,calculateDocument(doc));assert.equal(filtrarPontos(rows,{pendencia:'duplicate'}).length,2);assert.ok(rows.find(r=>r.id==='unknown').pendencias.some(p=>/efetivo/.test(p)));
 const outside=rows.find(r=>r.id==='outside');assert.ok(outside.tags.includes('calendar'));assert.ok(outside.tags.includes('clock'));assert.ok(outside.tags.includes('identity'));assert.ok(outside.pendencias.some(p=>/fora da competência/.test(p)));
});
test('Ponto: filtros combinam data, nome sem acento, departamento, justificativa e situação',async()=>{
 const {doc}=await fixture(),{calculateDocument}=await load('modules/apropriacao/calculos.mjs'),{conferirPontos,filtrarPontos}=await load('frontend/src/utils/apropriacaoPonto.js'),rows=conferirPontos(doc,calculateDocument(doc));
 assert.deepEqual(filtrarPontos(rows,{busca:'joao',data:'2026-11-26',departamento:'Montagem',justificativa:'PRESENTE',situacao:'approved',pendencia:'ok'}).map(r=>r.id),['p1']);
 assert.equal(filtrarPontos(rows,{busca:'SS016/26',departamento:'Manutenção'}).length,0);assert.deepEqual(filtrarPontos(rows,{justificativa:'ATESTADO MEDICO',situacao:'control'}).map(r=>r.id),['p3']);assert.equal(filtrarPontos(rows,{data:'2026-11-27'}).length,0);
});
test('Ponto: totais importados inválidos continuam disponíveis para conferência',async()=>{
 const {doc}=await fixture(),{calculateDocument}=await load('modules/apropriacao/calculos.mjs'),{conferirPontos}=await load('frontend/src/utils/apropriacaoPonto.js'),calc=calculateDocument(doc);
 doc.pontos[0].normais='valor inválido';doc.pontos[0].noturno='erro';const rows=conferirPontos(doc,calc);assert.equal(rows[0].temPendencias,true);assert.ok(rows[0].pendencias.some(p=>/horas normais inválido/.test(p)));assert.ok(rows[0].pendencias.some(p=>/noturno inválido/.test(p)));assert.equal(doc.pontos[0].normais,'valor inválido');
});
test('Ponto: aprovação pendente e erros de cálculo continuam visíveis; exclusão não vira falta de apropriação',async()=>{
 const {doc}=await fixture(),{calculateDocument}=await load('modules/apropriacao/calculos.mjs'),{conferirPontos,filtrarPontos}=await load('frontend/src/utils/apropriacaoPonto.js'),{excluirRegistrosDoDia,modeloDiario}=await load('modules/apropriacao/fluxo-diario.mjs');
 doc.lancamentos[0].aprovado=false;let rows=conferirPontos(doc,calculateDocument(doc));assert.ok(filtrarPontos(rows,{pendencia:'review'}).some(r=>r.id==='p1'));assert.ok(rows[0].tags.includes('calculation'));
 const excluded=excluirRegistrosDoDia(doc,[modeloDiario(doc,'2026-11-26').pessoas.find(r=>r.matricula==='m1')]);rows=conferirPontos(excluded,calculateDocument(excluded));assert.equal(rows[0].estado,'excluded');assert.equal(rows[0].temPendencias,false);assert.equal(rows[0].tags.includes('unallocated'),false);
});
