'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url');
const load=file=>import(pathToFileURL(path.resolve(__dirname,'../modules/apropriacao',file)).href);
async function fixture(){const {emptyDocument}=await load('calculos.mjs');const doc=emptyDocument({numero:'27',inicio:'2026-11-16',fim:'2026-12-15'});doc.configuracao.diasBase='21';doc.itens=[{codigo:'2.2.1.1.99',descricao:'Mecânico',preco:'2100',quantidade:'10',unidade:'Homemxmês',tipo:'MOD'}];doc.tarifasAdicionais={'2.2.1.1.99':{20:'2',30:'3',50:'5',100:'10'}};doc.recursos=[{id:'1',matricula:'000123',nome:'João Teste',funcao:'Mecânico',codigoItem:doc.itens[0].codigo,tipo:'MOD'}];return doc;}
const raw=(date='2026-11-26',patch={})=>({id:1,data_registro:date,chave_funcionario:'NOM_JOAO_TESTE',nome_funcionario:'JOAO TESTE',cargo:'Mecânico',departamento:'Obra',entrada1:'07:00',saida2:'19:00',total_normais:9/24,adicional_noturno:1.5/24,extra50:99,status:'PRESENTE',lote_id:'lote-1',atualizado_em:'2026-11-27T00:00:00Z',...patch});
const options={inicio:'2026-11-16',fim:'2026-12-15'};

test('Metrics: conversão de horas do Excel e HH:mm preserva minutos e ruído de float',async()=>{
 const {horasMetrics}=await load('metrics.mjs');assert.equal(horasMetrics('02:30'),'2.5');assert.equal(horasMetrics(2.5/24),'2.5');assert.equal(horasMetrics('00:00'),'0');assert.equal(horasMetrics(0.020833334),'0.5');assert.equal(horasMetrics('2,5','decimal'),'2.5');for(const v of ['02:70','erro',-1])assert.throws(()=>horasMetrics(v));
});

test('Metrics: extras por calendário, uma hora de intervalo e noturno da origem',async()=>{
 const {pontosDoMetrics}=await load('metrics.mjs'),doc=await fixture();const rows=pontosDoMetrics([raw('2026-11-26'),raw('2026-11-27'),raw('2026-11-28'),raw('2026-11-29')],doc,options);
 assert.deepEqual(rows.map(r=>[r.extra50,r.extra100]),[['2','0'],['3','0'],['11','0'],['0','11']]);assert.ok(rows.every(r=>r.noturno==='1.5'&&r.intervalo==='01:00'));assert.equal(rows[0].matricula,'000123');
 doc.calendario.find(d=>d.data==='2026-11-26').feriado=true;const holiday=pontosDoMetrics([raw()],doc,options)[0];assert.equal(holiday.extra50,'0');assert.equal(holiday.extra100,'11');
 const night=pontosDoMetrics([raw('2026-11-26',{entrada1:'22:00',saida2:'06:00'})],doc,options)[0];assert.equal(night.jornada.horas,'7');
});

test('Metrics: cálculo e divisão entre SS seguem alterações do calendário sem duplicar horas',async()=>{
 const {pontosDoMetrics}=await load('metrics.mjs'),{calculateDocument,D,measurementWorkbook}=await load('calculos.mjs'),{modeloDiario,prepararDestinos,aplicarDecisao}=await load('fluxo-diario.mjs');let doc=await fixture();doc.pontos=pontosDoMetrics([raw()],doc,options);const row=modeloDiario(doc,'2026-11-26').pessoas[0],destinos=[{ss:'SS016/26',percentual:'70'},{ss:'SS042/24',percentual:'30'}];doc=aplicarDecisao(doc,row,{destinos},prepararDestinos(doc,row,{destinos},calculateDocument(doc)));let calc=calculateDocument(doc);assert.equal(calc.resumo.horas,'11');assert.equal(calc.resumo.adicionais['50'],'2');assert.equal(calc.resumo.adicionais['20'],'1.5');assert.equal(D(calc.resumo.total).toFixed(2),'113.00');assert.ok(calc.linhas.every(l=>l.intervalo==='01:00'));
 doc.calendario.find(d=>d.data==='2026-11-26').horasNormais='8';calc=calculateDocument(doc);assert.equal(calc.resumo.adicionais['50'],'3');
 doc.calendario.find(d=>d.data==='2026-11-26').feriado=true;calc=calculateDocument(doc);assert.equal(calc.resumo.adicionais['50'],'0');assert.equal(calc.resumo.adicionais['100'],'11');assert.equal(calc.resumo.proporcional,'0');assert.equal(measurementWorkbook(doc,calc).sheets['APROPRIAÇÃO'].J2.v,'01:00');
});

test('Metrics: homônimos e nomes novos ficam para conferência e correção de matrícula é reutilizada',async()=>{
 const {pontosDoMetrics}=await load('metrics.mjs'),doc=await fixture();doc.recursos.push({...doc.recursos[0],id:'2',matricula:'456'});let rows=pontosDoMetrics([raw()],doc,options);assert.match(rows[0].matricula,/^METRICS:/);assert.equal(rows[0].origemMetrics.identificacao,'pendente');assert.equal(rows[0].origemMetrics.candidatos.length,2);
 doc.pontos=[{...rows[0],matricula:'456'}];rows=pontosDoMetrics([raw()],doc,options);assert.equal(rows[0].matricula,'456');assert.equal(rows[0].origemMetrics.identificacao,'identificada');
 rows=pontosDoMetrics([raw('2026-11-26',{chave_funcionario:'MAT_123'})],doc,options);assert.equal(rows[0].matricula,'000123');assert.throws(()=>pontosDoMetrics([raw(),raw()],doc,options),/mais de um ponto/);
});

test('Metrics: correção de fonte pede confirmação, remoção é refletida e dia encerrado fica protegido',async()=>{
 const {pontosDoMetrics}=await load('metrics.mjs'),{aplicarFonteDiaria}=await load('fontes-diarias.mjs'),{calculateDocument}=await load('calculos.mjs');let doc=await fixture();const source={tipo:'ponto',origem:'metrics',nome:'API',sha256:'1',datas:['2026-11-26'],registros:pontosDoMetrics([raw()],doc,options)};doc=aplicarFonteDiaria(doc,source).documento;doc.lancamentos=[{id:'l1',matricula:'000123',data:'2026-11-26',ss:'SS016/26',usarPonto:true,pontoMetrics:true,entrada:'07:00',saida:'19:00',intervalo:'01:00',adicionais:{50:'2'},aprovado:true}];
 const removed={...source,registros:[]};assert.equal(aplicarFonteDiaria(doc,removed).confirmacaoNecessaria,true);const next=aplicarFonteDiaria(doc,removed,true).documento;assert.equal(next.pontos.length,0);assert.equal(next.lancamentos[0].aprovado,false);next.lancamentos[0].aprovado=true;assert.ok(calculateDocument(next).diagnosticos.some(d=>d.mensagem.includes('removido do Metrics')));
 doc.fluxoDiario.dias['2026-11-26'].encerrado=true;assert.throws(()=>aplicarFonteDiaria(doc,removed,true),/Reabra/);assert.deepEqual(aplicarFonteDiaria(doc,source).documento,doc);
});

test('Metrics: ausência de batidas e identificação pendente impedem aprovação automática',async()=>{
 const {pontosDoMetrics}=await load('metrics.mjs'),{modeloDiario,prepararDestinos}=await load('fluxo-diario.mjs'),{calculateDocument}=await load('calculos.mjs'),doc=await fixture();doc.pontos=pontosDoMetrics([raw('2026-11-26',{saida2:''})],doc,options);let row=modeloDiario(doc,'2026-11-26').pessoas[0];assert.equal(row.estado,'review');assert.throws(()=>prepararDestinos(doc,row,{destinos:[{ss:'SS016/26',percentual:'100'}]},calculateDocument(doc)),/Confirme/);
 doc.pontos=pontosDoMetrics([raw('2026-11-26',{chave_funcionario:'NOM_SEM_CADASTRO',nome_funcionario:'Sem cadastro'})],doc,options);row=modeloDiario(doc,'2026-11-26').pessoas[0];assert.equal(row.estado,'review');
});
