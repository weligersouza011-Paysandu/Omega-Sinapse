'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises');
const {pathToFileURL}=require('node:url'),{randomUUID}=require('node:crypto');
const url=process.env.TEST_DATABASE_URL||'';
const safe=(()=>{try{const u=new URL(url);return ['localhost','127.0.0.1'].includes(u.hostname)&&/test|teste/i.test(u.pathname);}catch{return false;}})();
const load=file=>import(pathToFileURL(path.resolve(__dirname,'../modules',file)).href);
test('Apropriação: autorização, persistência, conflito, conferência, XLSX e envio ao gerador', {skip:!safe&&'exige TEST_DATABASE_URL local'},async t=>{
  process.env.DATABASE_URL=url;process.env.AUTH_BYPASS='false';
  const prisma=require('../src/config/prisma'),app=require('../src/app'),jwt=require('jsonwebtoken'),{obterJwtSecret}=require('../src/config/jwtSecret');
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));let contract,user,other;
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));if(contract)await prisma.contrato.delete({where:{id:contract.id}});if(other)await prisma.contrato.delete({where:{id:other.id}});if(user)await prisma.usuario.delete({where:{id:user.id}});await prisma.$disconnect();});
  user=await prisma.usuario.create({data:{nome:'Teste apropriação',email:`apropriacao.${randomUUID()}@teste.local`,senha_hash:'nao-utilizavel',perfil:'ADMIN'}});
  const data={descricao:'Teste de apropriação',valor_inicial:100000,data_inicio:new Date('2026-01-01'),data_fim:new Date('2027-12-31')};
  contract=await prisma.contrato.create({data:{...data,id_vale:'APR-'+randomUUID().slice(0,8)}});other=await prisma.contrato.create({data:{...data,id_vale:'APR-'+randomUUID().slice(0,8)}});
  const token=jwt.sign({sub:String(user.id),perfil:'ADMIN'},await obterJwtSecret(),{expiresIn:'5m'}),base=`http://127.0.0.1:${server.address().port}`,prefix=`/api/contratos/${contract.id}/apropriacoes`;
  async function request(route,method='GET',body,authorization=token){return fetch(base+route,{method,headers:{Authorization:'Bearer '+authorization,'X-BMM-Request':'1',...(body instanceof FormData?{}:body?{'Content-Type':'application/json'}:{})},...(body?{body:body instanceof FormData?body:JSON.stringify(body)}:{})});}
  async function ok(route,method,body,status=200){const r=await request(route,method,body);assert.equal(r.status,status,await r.clone().text());return r.json();}
  assert.equal((await fetch(base+prefix)).status,401);
  const denied=jwt.sign({sub:String(user.id),perfil:'ORCAMENTISTA'},await obterJwtSecret(),{expiresIn:'5m'});assert.equal((await request(prefix,'GET',null,denied)).status,403);
  let row=await ok(prefix,'POST',{numero:'1',inicio:'2026-11-16',fim:'2026-12-15'},201);const id=row.id;
  assert.equal((await request(`/api/contratos/${other.id}/apropriacoes/${id}`)).status,404);
  const doc=row.documento;doc.configuracao.diasBase='21';doc.itens=[{codigo:'2.2.1.1.99.99',descricao:'Mecânico de teste',unidade:'mês',preco:'2100',quantidade:'10',tipo:'MOD'},{codigo:'2.2.1.2.99.99.1',descricao:'Mecânico de teste - 50%',unidade:'h',preco:'4',quantidade:'100',tipo:'ADICIONAL'}];doc.recursos=[{id:'m1',matricula:'m1',nome:'Recurso de teste',funcao:'Mecânico',tipo:'MOD',codigoItem:'2.2.1.1.99.99'}];doc.tarifasAdicionais={'2.2.1.1.99.99':{20:'1',30:'2',50:'5',100:'10'}};
  doc.lancamentos=[{id:'l1',matricula:'m1',ss:'SS016/26',data:'2026-11-16',entrada:'07:00',saida:'19:00',intervalo:'01:00',adicionais:{20:'0',30:'0',50:'2',100:'0'},proporcional:'0.04761904761904761904761904761904761904762'}];
  row=await ok(prefix+'/'+id,'PUT',{documento:doc,expectedRevision:row.revisao});assert.equal(row.calculo.resumo.total,'110');
  assert.equal((await request(prefix+'/'+id,'PUT',{documento:doc,expectedRevision:1})).status,409);
  const invalid=structuredClone(doc);invalid.itens=[];const invalidRow=await ok(prefix+'/'+id,'PUT',{documento:invalid,expectedRevision:row.revisao});assert.ok(invalidRow.calculo.resumo.erros);assert.equal((await request(prefix+'/'+id+'/conferir','POST',{expectedRevision:invalidRow.revisao})).status,422);
  row=await ok(prefix+'/'+id,'PUT',{documento:doc,expectedRevision:invalidRow.revisao});row=await ok(prefix+'/'+id+'/conferir','POST',{expectedRevision:row.revisao});assert.equal(row.status,'CONFERIDA');assert.equal(row.conferencias.length,1);const snapshot=await prisma.conferenciaApropriacao.findFirst({where:{apropriacao_id:id}});assert.deepEqual((await ok(prefix+'/'+id+'/conferencias/'+snapshot.id)).documento,snapshot.documento);
  row=await ok(prefix+'/'+id,'PUT',{documento:doc,expectedRevision:row.revisao});assert.equal(row.status,'RASCUNHO');assert.deepEqual((await prisma.conferenciaApropriacao.findUnique({where:{id:snapshot.id}})).documento,snapshot.documento);
  const output=await request(prefix+'/'+id+'/exportar');assert.equal(output.status,200);const {importAppropriation}=await load('apropriacao/planilha.mjs'),{calculateDocument,D}=await load('apropriacao/calculos.mjs');assert.equal(D(calculateDocument(importAppropriation(Buffer.from(await output.arrayBuffer()),'APROPRIAÇÃO BMM 1.xlsx').documento).resumo.total).toFixed(2),'110.00');
  const next=await ok(prefix,'POST',{numero:'2',inicio:'2026-12-16',fim:'2027-01-15',baseId:id},201);assert.equal(next.documento.lancamentos.length,0);assert.equal(next.documento.recursos.length,1);assert.equal(next.documento.itens[0].preco,'2100');
  const missing=structuredClone(doc);missing.itens=missing.itens.slice(0,1);row=await ok(prefix+'/'+id,'PUT',{documento:missing,expectedRevision:row.revisao});assert.equal((await request(prefix+'/'+id+'/gerador','POST',{expectedRevision:row.revisao})).status,422);row=await ok(prefix+'/'+id,'PUT',{documento:doc,expectedRevision:row.revisao});
  const sent=await ok(prefix+'/'+id+'/gerador','POST',{expectedRevision:row.revisao});assert.ok(sent.workspaceId);let destinations=await ok(prefix+'/'+id+'/gerador');assert.equal(destinations.destinos.length,1);
  // Add a manual quantity through the generator's real API before re-importing.
  const gp=`/api/contratos/${contract.id}/gerador-bm`,stored=await ok(gp+'/workspace?workspace='+sent.workspaceId);const {setQuantity}=await load('gerador-bm/client/core.mjs');const p=stored.project;assert.deepEqual(p.sinapse.apropriacao,{id,revisao:row.revisao});assert.ok(p.appropriation.records.length);assert.equal(p.appropriation.diagnostics.filter(d=>d.severity==='blocking').length,0);assert.equal(p.items.find(i=>i.id==='2.2.1.2.99.99.1').price,'5');assert.equal(p.appropriation.summary.amount,'110');setQuantity(p,p.ss[0].id,'2.2.1.1.99.99','3');p.items.find(i=>i.id==='2.2.1.1.99.99').pricingSource={kind:'manual'};
  await ok(gp+'/workspace?workspace='+sent.workspaceId,'PUT',{project:p,expectedRevision:stored.revision,writeId:randomUUID()});
  doc.lancamentos[0].adicionais['50']='3';doc.itens[0].quantidade='12';row=await ok(prefix+'/'+id,'PUT',{documento:doc,expectedRevision:row.revisao});
  assert.equal((await request(prefix+'/'+id+'/gerador','POST',{expectedRevision:row.revisao,workspaceId:sent.workspaceId,targetRevision:'1'})).status,409);
  destinations=await ok(prefix+'/'+id+'/gerador');const target=destinations.destinos[0];await ok(prefix+'/'+id+'/gerador','POST',{expectedRevision:row.revisao,workspaceId:target.id,targetRevision:target.revisao});
  const after=await ok(gp+'/workspace?workspace='+sent.workspaceId);assert.equal(after.project.ss[0].quantities['2.2.1.1.99.99'],'3');assert.equal(after.project.items.find(i=>i.id==='2.2.1.1.99.99').contractQty,'12');assert.equal(after.project.sinapse.apropriacao.revisao,row.revisao);
  destinations=await ok(prefix+'/'+id+'/gerador');assert.equal((await ok(prefix+'/'+id+'/gerador','POST',{expectedRevision:row.revisao,workspaceId:target.id,targetRevision:destinations.destinos[0].revisao})).jaEnviado,true);
  doc.itens[0].preco='2200';row=await ok(prefix+'/'+id,'PUT',{documento:doc,expectedRevision:row.revisao});
  destinations=await ok(prefix+'/'+id+'/gerador');await ok(prefix+'/'+id+'/gerador','POST',{expectedRevision:row.revisao,workspaceId:sent.workspaceId,targetRevision:destinations.destinos[0].revisao});
  const repriced=await ok(gp+'/workspace?workspace='+sent.workspaceId);assert.equal(repriced.project.items.find(i=>i.id==='2.2.1.1.99.99').price,'2200');assert.equal(repriced.project.ss[0].quantities['2.2.1.1.99.99'],'3');
  const parcial=structuredClone(doc);
  parcial.lancamentos.push(
    {...doc.lancamentos[0],id:'em-revisao',data:'2026-11-17',aprovado:false},
    {...doc.lancamentos[0],id:'aprovado-depois-do-corte',data:'2026-11-19',aprovado:true}
  );
  row=await ok(prefix+'/'+id,'PUT',{documento:parcial,expectedRevision:row.revisao});
  const transferir=async (ate,status=200)=>{
    const {destinos:[destino]}=await ok(prefix+'/'+id+'/gerador');
    return ok(prefix+'/'+id+'/gerador','POST',{
      expectedRevision:row.revisao,workspaceId:destino.id,targetRevision:destino.revisao,ate
    },status);
  };
  await transferir(undefined,422);
  await transferir('2026-12-16',400);
  await transferir('2026-11-18');
  const acumulado=await ok(gp+'/workspace?workspace='+sent.workspaceId);
  assert.deepEqual(acumulado.project.appropriation.records.map(r=>r.date),['2026-11-16']);
  assert.equal(acumulado.project.sinapse.apropriacao.ate,'2026-11-18');
  assert.equal(acumulado.project.sinapse.apropriacao.totalAprovado,'119.76');
  assert.equal(acumulado.project.ss[0].quantities['2.2.1.1.99.99'],'3');
  assert.equal((await transferir('2026-11-18')).jaEnviado,true);
  await transferir('2026-11-19');
  await transferir('2026-11-18',409);
  const ampliado=await ok(gp+'/workspace?workspace='+sent.workspaceId);
  assert.deepEqual(ampliado.project.appropriation.records.map(r=>r.date),['2026-11-16','2026-11-19']);
  const planner=jwt.sign({sub:String(user.id),perfil:'PLANEJADOR'},await obterJwtSecret(),{expiresIn:'5m'});assert.equal((await request(prefix+'/'+id+'/gerador','GET',null,planner)).status,403);
  // The recovered daily pilot now uses the same authenticated persistence and CAS.
  const XLSX=require('xlsx');const bytes=(rows,name)=>{const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),name);return XLSX.write(wb,{type:'buffer',bookType:'xlsx'});};
  const pointHead=['MAT','Nome do funcionário','Nome do cargo','Nome do departamento','Dia','Entrada 1','Saída 1','Entrada 2','Saída 2','Total Normais','Adicional Noturno','','','','','HE50','Justificativa'];
  const pointFile=extra=>bytes([pointHead,['m1','Teste','Mecânico','Planejamento','16/12/2026','07:00','12:00','13:00',extra?'19:00':'17:00','09:00','00:00','','','','',extra?'02:00':'00:00','PRESENTE']],'Ponto');
  let daily=await ok(prefix+'/'+next.id);assert.equal(daily.documento.fluxoDiario.ultimasSs.m1,'SS016/26');
  const dailyPrefix=prefix+'/'+next.id;
  async function source(kind,file,confirmar=false){const form=new FormData();form.append('arquivo',new Blob([file]),kind+'.xlsx');form.append('expectedRevision',String(daily.revisao));form.append('confirmar',String(confirmar));return ok(dailyPrefix+'/fontes/'+kind,'POST',form);}
  daily=await source('ponto',pointFile(false));assert.ok(daily.calculo.resumo.erros>0);
  daily=await source('rdo',bytes([['','Data','Matrícula','','Nome','','Entrada','Saída','','Frente de Serviço','SS','Encarregado'],['','16/12/2026','m1','','Teste','','07:00','17:00','','SS016/26 - Obra','SS016/26','Chefe']],'Vinculado a Frente'));
  const partsFile=bytes([['Matrícula do Operador','Nome','TAG do Veículo','Descrição','Data','Obra','SS'],['m1','Teste','JI-TESTE','JI-TESTE','16/12/2026','SS016/26 - Obra','SS016/26']],'Partes');daily=await source('partes',partsFile);
  const {modeloDiario,prepararDestinos,aplicarDecisao}=await load('apropriacao/fluxo-diario.mjs');let model=modeloDiario(daily.documento,'2026-12-16',daily.calculo);assert.equal(model.pessoas[0].estado,'suggested');
  const allocations=[{ss:'SS016/26',percentual:'100'}];let dailyDoc=aplicarDecisao(daily.documento,model.pessoas[0],{destinos:allocations},prepararDestinos(daily.documento,model.pessoas[0],{destinos:allocations},daily.calculo));dailyDoc=aplicarDecisao(dailyDoc,model.equipamentos[0],{controle:true,motivo:'Sem operação'},[]);
  daily=await ok(dailyPrefix,'PUT',{documento:dailyDoc,expectedRevision:daily.revisao});const dailyBase=D(2100).div(daily.documento.configuracao.diasBase);assert.equal(D(daily.calculo.resumo.total).toFixed(2),dailyBase.toFixed(2));assert.equal(daily.calculo.resumo.erros,0);
  dailyDoc=structuredClone(daily.documento);dailyDoc.fluxoDiario.dias['2026-12-16'].encerrado=true;daily=await ok(dailyPrefix,'PUT',{documento:dailyDoc,expectedRevision:daily.revisao});
  const referenceForm=new FormData();referenceForm.append('arquivo',new Blob([bytes([['DATA','SS','SOMA TOTAL (R$)'],['16/12/2026','SS016/26',123.45]],'APROPRIAÇÃO')]),'referencia.xlsx');referenceForm.append('data','2026-12-16');referenceForm.append('expectedRevision',String(daily.revisao));daily=await ok(dailyPrefix+'/comparacao','POST',referenceForm);assert.equal(daily.documento.fluxoDiario.dias['2026-12-16'].comparacao.porSs['SS016/26'],'123.45');assert.equal(daily.documento.fluxoDiario.dias['2026-12-16'].encerrado,true);assert.equal(D(daily.calculo.resumo.total).toFixed(2),dailyBase.toFixed(2));
  const closedChange=structuredClone(daily.documento);closedChange.lancamentos[0].ss='SS042/24';assert.equal((await request(dailyPrefix,'PUT',{documento:closedChange,expectedRevision:daily.revisao})).status,422);
  const closedForm=new FormData();closedForm.append('arquivo',new Blob([pointFile(true)]),'ponto.xlsx');closedForm.append('expectedRevision',String(daily.revisao));assert.equal((await request(dailyPrefix+'/fontes/ponto','POST',closedForm)).status,400);
  dailyDoc=structuredClone(daily.documento);dailyDoc.fluxoDiario.dias['2026-12-16'].encerrado=false;daily=await ok(dailyPrefix,'PUT',{documento:dailyDoc,expectedRevision:daily.revisao});
  const revisionBeforePreview=daily.revisao;assert.equal((await source('ponto',pointFile(true))).confirmacaoNecessaria,true);assert.equal((await ok(dailyPrefix)).revisao,revisionBeforePreview);
  daily=await source('ponto',pointFile(true),true);assert.equal(daily.documento.lancamentos.find(l=>l.matricula==='m1').aprovado,false);assert.equal(daily.calculo.resumo.total,'0');
  model=modeloDiario(daily.documento,'2026-12-16',daily.calculo);const freshCalc=calculateDocument({...daily.documento,fluxoDiario:undefined,lancamentos:daily.documento.lancamentos.filter(l=>l.matricula==='m1').map(l=>({...l,aprovado:true}))});dailyDoc=aplicarDecisao(daily.documento,model.pessoas[0],{destinos:allocations},prepararDestinos(daily.documento,model.pessoas[0],{destinos:allocations},freshCalc));daily=await ok(dailyPrefix,'PUT',{documento:dailyDoc,expectedRevision:daily.revisao});assert.equal(D(daily.calculo.resumo.total).toFixed(2),dailyBase.plus(10).toFixed(2));
  const {excluirRegistrosDoDia}=await load('apropriacao/fluxo-diario.mjs'),beforeDeletion=structuredClone(daily.documento),excludedRow=modeloDiario(daily.documento,'2026-12-16',daily.calculo).pessoas[0],remainingDiagnostics=daily.calculo.diagnosticos.filter(d=>d.matricula!=='m1');
  daily=await ok(dailyPrefix,'PUT',{documento:excluirRegistrosDoDia(daily.documento,[excludedRow]),expectedRevision:daily.revisao});
  daily=await ok(dailyPrefix);assert.equal(daily.documento.lancamentos.some(l=>l.matricula==='m1'),false);assert.deepEqual(daily.documento.pontos,beforeDeletion.pontos);assert.deepEqual(daily.documento.fluxoDiario.dias['2026-12-16'].fontes,beforeDeletion.fluxoDiario.dias['2026-12-16'].fontes);assert.equal(modeloDiario(daily.documento,'2026-12-16',daily.calculo).pessoas.length,0);assert.equal(daily.calculo.resumo.total,'0');assert.deepEqual(daily.calculo.diagnosticos,remainingDiagnostics,'Pendências de outros registros continuam para revisão.');
  if(process.env.APROPRIACAO_BM27_FIXTURE){const form=new FormData();form.append('arquivo',new Blob([await fs.readFile(process.env.APROPRIACAO_BM27_FIXTURE)]),'APROPRIAÇÃO BMM 27.xlsx');const imported=await ok(prefix+'/importar','POST',form,201);assert.equal(imported.calculo.comparacao.linhas,1693);assert.equal(imported.calculo.comparacao.divergencias.length,0);assert.equal(D(imported.calculo.resumo.total).toFixed(2),'811892.07');const repeat=await ok(prefix+'/importar','POST',form,201);assert.equal(repeat.id,imported.id);}
  const del=await request('/api/contratos/'+contract.id,'DELETE');assert.equal(del.status,409);assert.ok((await del.json()).detalhes.apropriacoes>=1);
});
