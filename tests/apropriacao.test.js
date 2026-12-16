'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const fs=require('node:fs/promises');
const load=file=>import(pathToFileURL(path.resolve(__dirname,'../modules/apropriacao',file)).href);
async function fixture(){
  const {emptyDocument}=await load('calculos.mjs');
  const doc=emptyDocument({numero:'1',inicio:'2026-11-16',fim:'2026-12-15'});doc.configuracao.diasBase='21';
  doc.itens=[{codigo:'base',descricao:'Mecânico',preco:'2100',quantidade:'10',unidade:'mês',tipo:'MOD'}];
  doc.recursos=[{id:'mat1',matricula:'mat1',nome:'Pessoa de teste',funcao:'Mecânico',codigoItem:'base',tipo:'MOD'}];
  doc.tarifasAdicionais={base:{20:'2',30:'3',50:'5',100:'10'}};
  return doc;
}
const entry=(extra={})=>({id:'linha1',matricula:'mat1',data:'2026-11-16',ss:'SS016/26',entrada:'07:00',saida:'17:00',intervalo:'01:00',proporcional:null,adicionais:{20:null,30:null,50:null,100:null},...extra});
test('Apropriação: divisor contratual, divisão entre SS e zero explícito',async()=>{
  const {calculateDocument,D}=await load('calculos.mjs');const doc=await fixture();doc.lancamentos=[entry()];let calc=calculateDocument(doc);assert.equal(calc.resumo.total,'100');
  doc.lancamentos=[entry({saida:'11:00',intervalo:'00:00'}),entry({id:'linha2',ss:'SS042/24',entrada:'12:00',saida:'17:00',intervalo:'00:00'})];calc=calculateDocument(doc);assert.ok(D(calc.resumo.total).minus(100).abs().lt('1e-30'));assert.ok(D(calc.linhas[0].proporcional).mul(2100).minus(D(400).div(9)).abs().lt('1e-30'));
  doc.lancamentos=[entry({proporcional:'0',adicionais:{50:'0'}})];assert.equal(calculateDocument(doc).resumo.total,'0');
});
test('Apropriação: sábados, domingos, feriados, noturno e ajustes explícitos',async()=>{
  const {calculateDocument}=await load('calculos.mjs');const doc=await fixture();doc.lancamentos=[entry({data:'2026-11-21'})];let c=calculateDocument(doc);assert.equal(c.resumo.total,'45');assert.equal(c.resumo.adicionais['50'],'9');
  doc.lancamentos=[entry({data:'2026-11-22'})];assert.equal(calculateDocument(doc).resumo.total,'90');
  doc.calendario.find(d=>d.data==='2026-11-16').feriado=true;doc.lancamentos=[entry()];assert.equal(calculateDocument(doc).resumo.total,'90');
  doc.calendario.find(d=>d.data==='2026-11-16').feriado=false;doc.lancamentos=[entry({entrada:'22:00',saida:'05:00',intervalo:'00:00',noturno:true,periculosidade:true})];c=calculateDocument(doc);assert.equal(c.resumo.adicionais['20'],'7');assert.equal(c.resumo.adicionais['30'],'7');
  doc.lancamentos[0].adicionais={20:'0',30:'0',50:'0',100:'0'};assert.equal(calculateDocument(doc).resumo.total,'100');
});
test('Apropriação: ponto vinculado, equipamento sem ponto e tarifas ausentes',async()=>{
  const {calculateDocument}=await load('calculos.mjs');const doc=await fixture();doc.lancamentos=[entry({usarPonto:true})];doc.pontos=[{id:'p1',matricula:'mat1',data:'2026-11-16',entrada1:'07:00',saida2:'19:00'}];let c=calculateDocument(doc);assert.equal(c.resumo.total,'110');assert.equal(c.linhas[0].saida,'19:00');
  delete doc.tarifasAdicionais.base['50'];c=calculateDocument(doc);assert.equal(c.resumo.erros,1);assert.match(c.diagnosticos[0].mensagem,/tarifa/);
  doc.recursos[0].tipo='EQUIPAMENTOS';doc.lancamentos=[entry({entrada:'',saida:''})];c=calculateDocument(doc);assert.equal(c.resumo.total,'100');assert.equal(c.resumo.erros,0);
});
test('Apropriação: cálculos puros, rejeição de valores inválidos e períodos excessivos',async()=>{
  const {calculateDocument,validateDocument,defaultCalendar}=await load('calculos.mjs');const doc=await fixture();doc.lancamentos=[entry()];const before=JSON.stringify(doc);calculateDocument(doc);assert.equal(JSON.stringify(doc),before);validateDocument(doc);
  doc.lancamentos[0].proporcional='-1';assert.throws(()=>validateDocument(doc));assert.deepEqual(defaultCalendar('2020-01-01','9999-12-31'),[]);
});
test('Apropriação: exportação sem modelo permite reimportar o mesmo total',async()=>{
  const {calculateDocument,D}=await load('calculos.mjs'),{exportAppropriation,importAppropriation}=await load('planilha.mjs');const doc=await fixture();doc.lancamentos=[entry({adicionais:{50:'2'}})];const first=calculateDocument(doc);const bytes=exportAppropriation(doc,first);const again=importAppropriation(bytes,'APROPRIAÇÃO BMM 1.xlsx').documento;assert.ok(D(calculateDocument(again).resumo.total).minus(first.resumo.total).abs().lt('.01'));
});
test('Apropriação: BM27 completo reproduz cada linha e preserva o pacote original', {skip:!process.env.APROPRIACAO_BM27_FIXTURE&&'defina APROPRIACAO_BM27_FIXTURE para conferir o arquivo real'},async()=>{
  const {calculateDocument,D}=await load('calculos.mjs'),{importAppropriation,exportAppropriation,unzipSync,strFromU8}=await load('planilha.mjs');
  const bytes=await fs.readFile(process.env.APROPRIACAO_BM27_FIXTURE),{documento:doc}=importAppropriation(bytes,'APROPRIAÇÃO BMM 27.xlsx');const calc=calculateDocument(doc);
  assert.equal(calc.comparacao.linhas,1693);assert.equal(calc.comparacao.divergencias.length,0);assert.equal(D(calc.resumo.total).toFixed(2),'811892.07');assert.equal(calc.resumo.erros,10);
  const exported=exportAppropriation(doc,calc,bytes),again=importAppropriation(exported,'APROPRIAÇÃO BMM 27.xlsx').documento;const roundtrip=calculateDocument(again);assert.equal(D(roundtrip.resumo.total).toFixed(2),'811892.07');assert.equal(roundtrip.comparacao.divergencias.length,0);
  const zipA=unzipSync(bytes),zipB=unzipSync(exported);assert.deepEqual(zipB['xl/styles.xml'],zipA['xl/styles.xml']);
  for(const file of Object.keys(zipA).filter(f=>f.startsWith('xl/media/')||f.startsWith('xl/drawings/')))assert.deepEqual(zipB[file],zipA[file]);
  assert.match(strFromU8(zipB['xl/workbook.xml']),/SINAPSE RESUMO/);assert.equal(Object.keys(zipB).filter(f=>/^xl\/tables\/table\d+\.xml$/.test(f)).length,Object.keys(zipA).filter(f=>/^xl\/tables\/table\d+\.xml$/.test(f)).length);
  for(const file of Object.keys(zipB).filter(f=>/^xl\/tables\/table\d+\.xml$/.test(f))){const xml=strFromU8(zipB[file]),range=xml.match(/\bref="([A-Z]+)\d+:([A-Z]+)\d+"/),count=Number(xml.match(/<tableColumns count="(\d+)"/)?.[1]);const index=col=>[...col].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);if(range&&count)assert.equal(index(range[2])-index(range[1])+1,count,file);}
});
test('Apropriação: exportar após excluir um item não restaura preços antigos nem duplica códigos',async()=>{
  const {calculateDocument,D}=await load('calculos.mjs'),{exportAppropriation,importAppropriation}=await load('planilha.mjs');const doc=await fixture();doc.lancamentos=[entry()];doc.itens.push({codigo:'removido',descricao:'Item que será removido',preco:'200',quantidade:'1',unidade:'un',tipo:'OUTROS'});
  const template=exportAppropriation(doc,calculateDocument(doc));doc.itens=doc.itens.slice(0,1);doc.itens[0].preco='4200';const result=importAppropriation(exportAppropriation(doc,calculateDocument(doc),template),'APROPRIAÇÃO BMM 1.xlsx').documento;
  assert.equal(result.itens.length,1);assert.equal(result.itens[0].preco,'4200');assert.equal(D(calculateDocument(result).resumo.total).toFixed(2),'200.00');
});
