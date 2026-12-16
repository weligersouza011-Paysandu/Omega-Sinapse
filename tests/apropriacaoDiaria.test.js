'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const load=file=>import(pathToFileURL(path.resolve(__dirname,'../modules/apropriacao',file)).href);
async function fixture(){const {emptyDocument}=await load('calculos.mjs');const doc=emptyDocument({numero:'27',inicio:'2026-11-16',fim:'2026-12-15'});doc.configuracao.diasBase='21';doc.itens=[{codigo:'2.2.1.1.99',descricao:'Mecânico',unidade:'Homemxmês',preco:'2100',quantidade:'10',tipo:'MOD'}];doc.tarifasAdicionais={'2.2.1.1.99':{20:'2',30:'3',50:'5',100:'10'}};doc.recursos=[{id:'1',matricula:'1',nome:'Pessoa de teste',funcao:'Mecânico',tipo:'MOI',codigoItem:'2.2.1.1.99'}];doc.pontos=[{id:'p1',matricula:'1',data:'2026-11-16',entrada1:'07:00',saida1:'12:00',entrada2:'13:00',saida2:'19:00',normais:'9',extra50:'2',noturno:'0',justificativa:'PRESENTE',departamento:'Planejamento'}];return doc;}
test('Diário: sugere RDO, mantém sem frente como SS a definir e não cobra antes da aprovação',async()=>{
 const {calculateDocument}=await load('calculos.mjs'),{modeloDiario}=await load('fluxo-diario.mjs');const doc=await fixture();let model=modeloDiario(doc,'2026-11-16',calculateDocument(doc));assert.equal(model.pessoas[0].estado,'missing');assert.equal(calculateDocument(doc).resumo.total,'0');
 doc.fluxoDiario={dias:{'2026-11-16':{fontes:{rdo:{registros:[{matricula:'1',grupo:'sem',data:'2026-11-16',descricao:'Ausente sem justificativa registrada'}]}}}}};model=modeloDiario(doc,'2026-11-16');assert.equal(model.pessoas[0].presente,true);assert.equal(model.pessoas[0].estado,'missing');
 doc.fluxoDiario.dias['2026-11-16'].fontes.rdo.registros=[{matricula:'1',grupo:'frente',data:'2026-11-16',ss:'SS016/26'}];assert.equal(modeloDiario(doc,'2026-11-16').pessoas[0].estado,'suggested');
});
test('Diário: rateio de uma diária e adicionais entre SS mantém o total e não duplica horas',async()=>{
 const {calculateDocument,validateDocument,D}=await load('calculos.mjs'),{modeloDiario,prepararDestinos,aplicarDecisao}=await load('fluxo-diario.mjs');const doc=await fixture(),row=modeloDiario(doc,'2026-11-16').pessoas[0],destinos=[{ss:'SS016/26',percentual:'70'},{ss:'SS042/24',percentual:'30'}];
 const entries=prepararDestinos(doc,row,{destinos},calculateDocument(doc)),next=aplicarDecisao(doc,row,{destinos},entries);validateDocument(next);const calc=calculateDocument(next);assert.equal(D(calc.resumo.total).toFixed(2),'110.00');assert.equal(D(calc.resumo.horas).toFixed(2),'11.00');assert.equal(calc.resumo.adicionais['50'],'2');assert.equal(D(calc.porSs.find(s=>s.chave==='SS016/26').total).toFixed(2),'77.00');assert.equal(modeloDiario(next,row.data,calc).pessoas[0].estado,'approved');
});
test('Diário: reaprovando valores explícitos preserva a apropriação original',async()=>{
 const {calculateDocument,D}=await load('calculos.mjs'),{modeloDiario,prepararDestinos}=await load('fluxo-diario.mjs');const doc=await fixture();doc.lancamentos=[{id:'l1',matricula:'1',data:'2026-11-16',ss:'SS016/26',entrada:'07:00',saida:'19:00',intervalo:'01:00',proporcional:'0.025',adicionais:{50:'3'}}];const calc=calculateDocument(doc),row=modeloDiario(doc,'2026-11-16',calc).pessoas[0];
 const entries=prepararDestinos(doc,row,{destinos:[{ss:'SS016/26',percentual:'100'}]},calc);assert.equal(entries[0].proporcional,'0.025');assert.equal(entries[0].adicionais['50'],'3');assert.equal(D(calculateDocument({...doc,lancamentos:entries}).resumo.total).toFixed(2),'67.50');
 const split=prepararDestinos(doc,row,{destinos:[{ss:'SS016/26',percentual:'40'},{ss:'SS128/26',percentual:'60'}]},calc);assert.equal(D(calculateDocument({...doc,lancamentos:split}).resumo.total).toFixed(2),'67.50');
});
test('Diário: controle sem cobrança, pendência não aprovada e dia encerrado protegido',async()=>{
 const {calculateDocument}=await load('calculos.mjs'),{modeloDiario,prepararDestinos,aplicarDecisao}=await load('fluxo-diario.mjs');const doc=await fixture(),row=modeloDiario(doc,'2026-11-16').pessoas[0];const control=aplicarDecisao(doc,row,{controle:true,motivo:'Atestado'},[]);assert.equal(calculateDocument(control).resumo.total,'0');assert.equal(calculateDocument(control).resumo.erros,0);
 const entries=prepararDestinos(doc,row,{destinos:[{ss:'SS016/26',percentual:'100'}]},calculateDocument(doc));entries[0].aprovado=false;const pending={...doc,lancamentos:entries};assert.equal(calculateDocument(pending).resumo.total,'0');assert.ok(calculateDocument(pending).resumo.erros>0);control.fluxoDiario.dias[row.data].encerrado=true;assert.throws(()=>aplicarDecisao(control,row,{controle:true,motivo:'Outro'},[]),/Reabra/);
});
test('Diário: importações nos formatos do piloto exigem confirmação para reabrir aprovações',async()=>{
 const XLSX=require('xlsx'),{importarFonteDiaria,aplicarFonteDiaria}=await load('fontes-diarias.mjs');const doc=await fixture();
 const make=(rows,name)=>{const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),name);return XLSX.write(wb,{type:'buffer',bookType:'xlsx'});};
 const header=['MAT','Nome do funcionário','Nome do cargo','Nome do departamento','Dia','Entrada 1','Saída 1','Entrada 2','Saída 2','Total Normais','Adicional Noturno','','','','','HE50','Justificativa'];
 const bytes=make([header,[1,'Teste','Mecânico','Planejamento','16/11/2026','07:00','12:00','13:00','19:00','09:00','00:00','','','','','02:00','PRESENTE']],'PONTO TRATADO');const source=importarFonteDiaria(bytes,'ponto','ponto.xlsx');assert.equal(source.registros[0].extra50,'2');assert.equal(source.registros[0].departamento,'Planejamento');
 let result=aplicarFonteDiaria(doc,source);assert.ok(result.documento);const next=result.documento;next.lancamentos=[{id:'l1',matricula:'1',data:'2026-11-16',ss:'SS016/26',entrada:'07:00',saida:'19:00',intervalo:'01:00',adicionais:{50:'2'}}];assert.equal(aplicarFonteDiaria(next,source).documento.lancamentos[0].aprovado,undefined);
 const changed={...source,registros:source.registros.map(r=>({...r,extra50:'3'}))};assert.equal(aplicarFonteDiaria(next,changed).confirmacaoNecessaria,true);result=aplicarFonteDiaria(next,changed,true);assert.equal(result.documento.lancamentos[0].aprovado,false);assert.equal(next.lancamentos[0].aprovado,undefined);
 const rdo=importarFonteDiaria(make([['Data medicao','Data','Matrícula','','Nome','','Entrada','Saída','','Frente de Serviço','SS','Encarregado'],['','16/11/2026',1,'','Teste','','07:00','17:00','','SS016/26 - Obra','SS016/26','Chefe']],'Vinculado a Frente'),'rdo','rdo.xlsx');assert.equal(rdo.registros[0].ss,'SS016/26');
 const parts=importarFonteDiaria(make([['Matrícula do Operador','Nome','TAG do Veículo','Descrição','Data','Obra','SS'],[1,'Teste','JI-1','JI-1','16/11/2026','SS016/26 - Obra','SS016/26']],'Partes'),'partes','partes.xlsx');assert.equal(parts.registros[0].tag,'JI-1');
 next.fluxoDiario.dias['2026-11-16'].encerrado=true;assert.throws(()=>aplicarFonteDiaria(next,changed,true),/Reabra/);
});
test('Diário: comparação diária lê totais tipados e ignora erros de fórmula',async()=>{
 const XLSX=require('xlsx'),{importarComparacaoDiaria}=await load('fontes-diarias.mjs');const wb=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([['DATA','SS','SOMA TOTAL (R$)','ITEM DA QQP','PROPORCIONAL','HN (R$)'],['16/11/2026','SS016/26',110,'base',0.05,100],['16/11/2026','SS016/26',0,'base',0,0],['17/11/2026','SS016/26',999,'base',1,999]]);sheet.C3={t:'e',v:42};XLSX.utils.book_append_sheet(wb,sheet,'APROPRIAÇÃO');const result=importarComparacaoDiaria(XLSX.write(wb,{type:'buffer',bookType:'xlsx'}),'final.xlsx','2026-11-16');assert.equal(result.registros,1);assert.equal(result.porSs['SS016/26'],'110');assert.equal(result.itens[0].total,'100');
});

test('Diário: selecionar última SS salva somente a escolha e a aprovação confirma o lançamento',async()=>{
 const {calculateDocument,validateDocument}=await load('calculos.mjs'),{modeloDiario,selecionarUltimaSs,destinosDoRegistro,prepararDestinos,aplicarDecisao}=await load('fluxo-diario.mjs');const doc=await fixture();doc.fluxoDiario={dias:{},ultimasSs:{'1':'SS042/24'}};const before=JSON.stringify(doc),row=modeloDiario(doc,'2026-11-16').pessoas[0],selected=selecionarUltimaSs(doc,row);validateDocument(selected);assert.equal(JSON.stringify(doc),before);assert.equal(selected.lancamentos.length,0);assert.equal(calculateDocument(selected).resumo.total,'0');
 const restored=JSON.parse(JSON.stringify(selected)),pending=modeloDiario(restored,row.data).pessoas[0];assert.equal(pending.estado,'selected');assert.equal(pending.ss,'SS042/24');assert.ok(calculateDocument(restored).resumo.erros>0);const destinations=destinosDoRegistro(pending,calculateDocument(restored));const approved=aplicarDecisao(restored,pending,{destinos:destinations},prepararDestinos(restored,pending,{destinos:destinations},calculateDocument(restored)));assert.equal(approved.lancamentos.length,1);assert.equal(approved.lancamentos[0].aprovado,true);assert.equal(calculateDocument(approved).resumo.total,'110');assert.equal(modeloDiario(approved,row.data,calculateDocument(approved)).pessoas[0].estado,'approved');assert.equal(approved.fluxoDiario.dias[row.data].decisoes['1'].ssEscolhida,undefined);
 selected.fluxoDiario.dias[row.data].encerrado=true;assert.throws(()=>selecionarUltimaSs(selected,pending),/Reabra/);
});

test('Diário: selecionar uma SS salva somente a escolha e respeita dia encerrado e aprovação',async()=>{
 const {calculateDocument,validateDocument}=await load('calculos.mjs'),{modeloDiario,selecionarSs}=await load('fluxo-diario.mjs');
 const doc=await fixture(),row=modeloDiario(doc,'2026-11-16').pessoas[0],original=JSON.stringify(doc);
 const selected=selecionarSs(doc,row,' SS016/26 ');validateDocument(selected);
 assert.equal(JSON.stringify(doc),original);assert.equal(selected.lancamentos.length,0);assert.equal(calculateDocument(selected).resumo.total,'0');
 const restored=JSON.parse(JSON.stringify(selected));assert.equal(modeloDiario(restored,row.data).pessoas[0].ssEscolhida,'SS016/26');
 assert.equal(selecionarSs(restored,row,'SS042/24').fluxoDiario.dias[row.data].decisoes[row.matricula].ssEscolhida,'SS042/24');
 assert.throws(()=>selecionarSs(doc,row,' '),/pendente/);assert.throws(()=>selecionarSs(doc,{...row,estado:'approved'},'SS016/26'),/pendente/);assert.throws(()=>selecionarSs(doc,{...row,estado:'control'},'SS016/26'),/pendente/);
 restored.fluxoDiario.dias[row.data].encerrado=true;assert.throws(()=>selecionarSs(restored,row,'SS042/24'),/Reabra/);
});

test('Diário: excluir revisão ou aprovação remove somente pessoa/data e preserva as fontes',async()=>{
 const {calculateDocument,validateDocument}=await load('calculos.mjs'),{modeloDiario,excluirRegistrosDoDia,prepararDestinos,aplicarDecisao}=await load('fluxo-diario.mjs');
 let doc=await fixture(),row=modeloDiario(doc,'2026-11-16').pessoas[0];
 const destinations=[{ss:'SS016/26',percentual:'60'},{ss:'SS042/24',percentual:'40'}];
 doc=aplicarDecisao(doc,row,{destinos:destinations},prepararDestinos(doc,row,{destinos:destinations},calculateDocument(doc)));
 const keep={...structuredClone(doc.lancamentos[0]),id:'outro-dia',data:'2026-11-17'};delete keep.rateioDiario;delete keep.origemDiaria;doc.lancamentos.push(keep);
 doc.fluxoDiario.dias[row.data].fontes={rdo:{registros:[{matricula:'1',data:row.data,grupo:'frente',ss:'SS016/26'},{matricula:'1',data:row.data,grupo:'frente',ss:'SS042/24'}]}};
 row=modeloDiario(doc,row.data,calculateDocument(doc)).pessoas[0];const before=JSON.stringify(doc),deleted=excluirRegistrosDoDia(doc,[row,row]);validateDocument(deleted);
 assert.equal(JSON.stringify(doc),before);assert.deepEqual(deleted.lancamentos,[keep]);assert.deepEqual(deleted.pontos,doc.pontos);assert.deepEqual(deleted.recursos,doc.recursos);assert.deepEqual(deleted.fluxoDiario.dias[row.data].fontes,doc.fluxoDiario.dias[row.data].fontes);
 assert.deepEqual(deleted.fluxoDiario.dias[row.data].decisoes['1'],{excluido:true});assert.equal(modeloDiario(JSON.parse(JSON.stringify(deleted)),row.data).todos.length,0);assert.equal(calculateDocument(deleted).diagnosticos.some(d=>d.data===row.data),false);
 assert.equal(modeloDiario(deleted,'2026-11-17').pessoas.length,1);assert.equal(calculateDocument(deleted).resumo.total,calculateDocument({...doc,lancamentos:[keep],fluxoDiario:undefined}).resumo.total);
 assert.deepEqual(excluirRegistrosDoDia(deleted,[row]),deleted);doc.fluxoDiario.dias[row.data].encerrado=true;assert.throws(()=>excluirRegistrosDoDia(doc,[row]),/Reabra/);assert.throws(()=>excluirRegistrosDoDia(doc,[]),/Selecione/);
 const restored=structuredClone(deleted);restored.lancamentos.push({...keep,id:'novo',data:row.data});assert.equal(modeloDiario(restored,row.data).todos.length,1,'Um lançamento manual novo pode incluir a pessoa novamente.');
});

test('Diário: exclusão de revisão permanece ao reimportar fonte igual e mudança exige confirmação',async()=>{
 const {modeloDiario,excluirRegistrosDoDia}=await load('fluxo-diario.mjs'),{aplicarFonteDiaria}=await load('fontes-diarias.mjs');
 const doc=await fixture(),date='2026-11-16',source={tipo:'rdo',nome:'rdo.xlsx',sha256:'teste',datas:[date],registros:[{matricula:'1',data:date,grupo:'frente',ss:'SS016/26'},{matricula:'1',data:date,grupo:'frente',ss:'SS042/24'}]};
 const imported=aplicarFonteDiaria(doc,source).documento,row=modeloDiario(imported,date).pessoas[0];assert.equal(row.estado,'review');assert.equal(row.conflito,true);
 const deleted=excluirRegistrosDoDia(imported,[row]);assert.equal(modeloDiario(aplicarFonteDiaria(deleted,source).documento,date).todos.length,0);
 const changed={...source,registros:source.registros.slice(0,1)};assert.equal(aplicarFonteDiaria(deleted,changed).confirmacaoNecessaria,true);assert.equal(modeloDiario(aplicarFonteDiaria(deleted,changed,true).documento,date).pessoas[0].estado,'suggested');
});

test('Diário: aprovação de registros pendentes preserva uma divisão de 70/30 entre SS',async()=>{
 const {calculateDocument,D}=await load('calculos.mjs'),{modeloDiario,destinosDoRegistro,prepararDestinos,aplicarDecisao}=await load('fluxo-diario.mjs');let doc=await fixture();let row=modeloDiario(doc,'2026-11-16').pessoas[0];const destinations=[{ss:'SS016/26',percentual:'70'},{ss:'SS042/24',percentual:'30'}];doc=aplicarDecisao(doc,row,{destinos:destinations},prepararDestinos(doc,row,{destinos:destinations},calculateDocument(doc)));doc.lancamentos.forEach(l=>{l.aprovado=false;});row=modeloDiario(doc,row.data,calculateDocument(doc)).pessoas[0];assert.deepEqual(destinosDoRegistro(row,calculateDocument(doc)),destinations);const approved=aplicarDecisao(doc,row,{destinos:destinations},prepararDestinos(doc,row,{destinos:destinations},calculateDocument({...doc,lancamentos:doc.lancamentos.map(l=>({...l,aprovado:true}))}))),calc=calculateDocument(approved);assert.equal(D(calc.porSs.find(s=>s.chave==='SS016/26').total).toFixed(2),'77.00');assert.equal(D(calc.porSs.find(s=>s.chave==='SS042/24').total).toFixed(2),'33.00');assert.equal(calc.resumo.adicionais['50'],'2');
});
