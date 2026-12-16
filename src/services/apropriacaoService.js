'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const { randomUUID, createHash } = require('node:crypto');
const prisma = require('../config/prisma');
const AppError = require('../errors/AppError');
const contratoService = require('./contratoService');
const load = file => import(pathToFileURL(path.join(__dirname, '../../modules', file)).href);
const domain = () => load('apropriacao/calculos.mjs');
const workbook = () => load('apropriacao/planilha.mjs');
const positive = value => { const n=Number(value); if(!Number.isSafeInteger(n)||n<1)throw new AppError(400,'Identificação inválida.'); return n; };
const header = row => ({ id:row.id, numero:row.numero, revisao:row.revisao, status:row.status, modelo_id:row.modelo_id, updated_at:row.updated_at });
async function authorize(id,user) {
  if(!['PLANEJADOR','SUPERVISOR','ADMIN'].includes(user?.perfil))throw new AppError(403,'A apropriação exige acesso de planejamento.');
  return contratoService.obterContrato(positive(id),user);
}
function normalizeError(error) {
  if(error.status)return error;
  if(error.code==='P2002')return new AppError(409,'Já existe uma apropriação com este número neste contrato.');
  if(error.code==='40001'||error.meta?.code==='40001')return new AppError(409,'O gerador foi alterado por outra pessoa. Atualize os destinos e confira novamente.');
  if(error.code==='LIMIT_FILE_SIZE')return new AppError(400,'Selecione um XLSX de até 30 MB.');
  return error;
}
async function calculate(documento) {
  try { const {validateDocument,calculateDocument}=await domain(); validateDocument(documento); return calculateDocument(documento); }
  catch(error){throw new AppError(400,error.message);}
}
async function find(contract,id,client=prisma) {
  const row=await client.apropriacao.findFirst({where:{id:positive(id),contrato_id:positive(contract)}});
  if(!row)throw new AppError(404,'Apropriação não encontrada neste contrato.'); return row;
}
async function response(row,calculo) {
  const conferencias=await prisma.conferenciaApropriacao.findMany({where:{apropriacao_id:row.id},select:{id:true,revisao:true,usuario_id:true,created_at:true,resumo:true},orderBy:{revisao:'desc'}});
  return {...header(row),documento:row.documento,calculo:calculo||await calculate(row.documento),conferencias};
}
async function list(contract) {
  const contrato_id=positive(contract);
  const [rows,modelos]=await Promise.all([
    prisma.apropriacao.findMany({where:{contrato_id},select:{id:true,numero:true,revisao:true,status:true,modelo_id:true,updated_at:true},orderBy:{id:'desc'}}),
    prisma.modeloApropriacao.findMany({where:{contrato_id},select:{id:true,nome:true,sha256:true,created_at:true},orderBy:{created_at:'desc'}})
  ]);return {apropriacoes:rows,modelos};
}
async function get(contract,id){return response(await find(contract,id));}
async function snapshot(contract,id,snapshotId){
  const row=await find(contract,id);
  const saved=await prisma.conferenciaApropriacao.findFirst({where:{id:positive(snapshotId),apropriacao_id:row.id}});
  if(!saved)throw new AppError(404,'Conferência não encontrada nesta apropriação.');
  return saved;
}
async function create(contract,body,user) {
  const {emptyDocument,isExcluded}=await domain();const contrato_id=positive(contract);let base,modelo_id=null;
  if(body.baseId){const previous=await find(contract,body.baseId);base=previous.documento;modelo_id=previous.modelo_id;}
  else if(body.modeloId){const model=await prisma.modeloApropriacao.findFirst({where:{id:body.modeloId,contrato_id},select:{id:true,base:true}});if(!model)throw new AppError(404,'Modelo não encontrado neste contrato.');base=model.base;modelo_id=model.id;}
  const documento=emptyDocument({numero:String(body.numero||''),inicio:body.inicio,fim:body.fim,itens:base?.itens||[],recursos:base?.recursos||[],ss:base?.ss||[]});
  if(base?.integracoes?.metrics){const {vinculosMetrics}=await load('apropriacao/metrics.mjs');documento.integracoes={metrics:{vinculos:vinculosMetrics(base)}};}
  if(base){const ultimasSs={...(base.fluxoDiario?.ultimasSs||{})};for(const l of [...(base.lancamentos||[])].sort((a,b)=>a.data.localeCompare(b.data)))if(l.ss&&!l.controle&&l.aprovado!==false&&!isExcluded(l.ss))ultimasSs[l.matricula]=l.ss;documento.fluxoDiario={dias:{},ultimasSs};}
  if(base){documento.tarifasAdicionais=base.tarifasAdicionais;for(const key of ['empresa','noturnoInicio','noturnoFim','horasDia','horasSexta'])documento.configuracao[key]=base.configuracao[key];documento.calendario.forEach(day=>{const weekday=new Date(day.data+'T12:00:00Z').getUTCDay();day.horasNormais=weekday===0||weekday===6?'0':weekday===5?documento.configuracao.horasSexta:documento.configuracao.horasDia;});}
  await calculate(documento);
  return response(await prisma.apropriacao.create({data:{contrato_id,modelo_id,numero:documento.configuracao.numero,documento,criado_por:user.id,atualizado_por:user.id}}));
}
async function importFile(contract,file,user) {
  if(!file?.buffer||!file.originalname.toLowerCase().endsWith('.xlsx'))throw new AppError(400,'Selecione a apropriação original em XLSX.');
  let parsed;try {parsed=(await workbook()).importAppropriation(file.buffer,file.originalname);}catch(error){throw new AppError(400,error.message);}
  const documento=parsed.documento,contrato_id=positive(contract);await calculate(documento);
  const base=structuredClone(documento);base.lancamentos=[];base.pontos=[];base.origem=null;
  const row=await prisma.$transaction(async tx=>{
    const model=await tx.modeloApropriacao.upsert({where:{contrato_id_sha256:{contrato_id,sha256:documento.origem.sha256}},create:{contrato_id,nome:file.originalname,sha256:documento.origem.sha256,arquivo:file.buffer,base,criado_por:user.id},update:{},select:{id:true}});
    const previous=await tx.apropriacao.findUnique({where:{contrato_id_numero:{contrato_id,numero:documento.configuracao.numero}}});
    if(previous){if(previous.documento.origem?.sha256===documento.origem.sha256)return previous;throw new AppError(409,'Este número já está cadastrado. Abra a apropriação existente para continuar.');}
    return tx.apropriacao.create({data:{contrato_id,modelo_id:model.id,numero:documento.configuracao.numero,documento,criado_por:user.id,atualizado_por:user.id}});
  },{timeout:30000});return response(row);
}
async function save(contract,id,body,user) {
  const before=await find(contract,id);if(String(body.documento?.configuracao?.numero)!==before.numero)throw new AppError(400,'Crie outra apropriação para usar um novo número.');
  const calculo=await calculate(body.documento);
  await validateDays(before.documento,body.documento,calculo);
  const row=await prisma.$transaction(async tx=>{
    const saved=await tx.apropriacao.updateMany({where:{id:before.id,contrato_id:before.contrato_id,revisao:positive(body.expectedRevision)},data:{documento:body.documento,revisao:{increment:1},status:'RASCUNHO',atualizado_por:user.id}});
    if(!saved.count)throw new AppError(409,'Esta apropriação foi alterada em outra sessão. Seu rascunho foi mantido; baixe-o antes de recarregar.');
    return tx.apropriacao.findUnique({where:{id:before.id}});
  });return response(row,calculo);
}
async function validateDays(before,next,calc){
  if(!Object.values(next.fluxoDiario?.dias||{}).some(d=>d.encerrado))return;
  const {modeloDiario}=await load('apropriacao/fluxo-diario.mjs');
  const content=(doc,date)=>JSON.stringify({config:doc.configuracao,itens:doc.itens,recursos:doc.recursos,tarifas:doc.tarifasAdicionais,lancamentos:doc.lancamentos.filter(l=>l.data===date),pontos:doc.pontos.filter(l=>l.data===date),fontes:doc.fluxoDiario?.dias?.[date]?.fontes,decisoes:doc.fluxoDiario?.dias?.[date]?.decisoes});
  for(const [date,day]of Object.entries(next.fluxoDiario?.dias||{}))if(day.encerrado){
    if(before.fluxoDiario?.dias?.[date]?.encerrado){if(content(before,date)!==content(next,date))throw new AppError(422,'Reabra o dia '+date+' antes de alterar seus lançamentos, fontes ou cadastros de cálculo.');continue;}
    const model=modeloDiario(next,date,calc);
    if(!['ponto','rdo','partes'].every(k=>day.fontes?.[k])||model.pendentes.length||!model.todos.some(r=>r.estado==='approved')||calc.diagnosticos.some(d=>d.tipo==='erro'&&(!d.data||d.data===date)))throw new AppError(422,'Para encerrar o dia, importe as três fontes, aprove os lançamentos e resolva as pendências.');
  }
}
async function importDaily(contract,id,tipo,file,body,user){
  if(!file?.buffer||!file.originalname.toLowerCase().endsWith('.xlsx'))throw new AppError(400,'Selecione a fonte diária em XLSX.');
  const row=await find(contract,id);if(row.revisao!==positive(body.expectedRevision))throw new AppError(409,'A apropriação mudou. Atualize antes de importar.');
  try{
    const {importarFonteDiaria,aplicarFonteDiaria}=await load('apropriacao/fontes-diarias.mjs');
    const source=importarFonteDiaria(file.buffer,tipo,file.originalname),result=aplicarFonteDiaria(row.documento,source,body.confirmar==='true');
    if(result.confirmacaoNecessaria)return result;
    const saved=await save(contract,id,{documento:result.documento,expectedRevision:row.revisao},user);
    return {...saved,importacao:{datas:result.datas,registros:result.registros,duplicados:source.duplicados||0,aprovacoesReabertas:result.aprovacoesReabertas}};
  }catch(error){if(error.status)throw error;throw new AppError(400,error.message);}
}
function metricsStatus(){return require('./metricsService').status();}
function trackStatus(user){return require('./trackService').status(user);}
function connectTrack(body,user){return require('./trackService').connect(user,body);}
function disconnectTrack(user){return require('./trackService').disconnect(user);}
function importMetrics(...args){return importApiSource('metrics',...args);}
function importTrack(...args){return importApiSource('track',...args);}
async function importApiSource(provider,contract,id,body,user){
  const metrics=provider==='metrics',tipo=metrics?'ponto':'partes',label=metrics?'Metrics':'Track';
  const row=await find(contract,id);if(row.revisao!==positive(body.expectedRevision))throw new AppError(409,'A apropriação mudou. Salve e consulte novamente.');
  const {isDate,defaultCalendar}=await domain(),inicio=body.inicio||body.data,fim=body.fim||inicio;
  if(!isDate(inicio)||!isDate(fim)||inicio>fim||inicio<row.documento.configuracao.inicio||fim>row.documento.configuracao.fim)throw new AppError(400,'Selecione datas dentro da competência desta apropriação.');
  const periodo=defaultCalendar(inicio,fim).map(d=>d.data);if(!periodo.length)throw new AppError(400,'Consulte um período de até 93 dias.');
  const payload=metrics?await require('./metricsService').pontos(inicio,fim):await require('./trackService').partes(inicio,fim,user);
  const {pontosDoMetrics,vinculosMetrics}=await load('apropriacao/metrics.mjs');let registros;
  try{registros=metrics?pontosDoMetrics(payload.registros,row.documento,{inicio,fim,unidade:payload.unidade}):(await load('apropriacao/track.mjs')).partesDoTrack(payload.registros,row.documento,{inicio,fim});}catch(error){throw new AppError(422,error.message);}
  const {aplicarFonteDiaria,sameDocument}=await load('apropriacao/fontes-diarias.mjs');
  // Days not yet published by RH must not erase an existing spreadsheet source.
  // Empty days previously synchronized from Metrics still reflect removals.
  const publicadas=new Set(registros.map(p=>p.data)),datas=periodo.filter(d=>publicadas.has(d)||row.documento.fluxoDiario?.dias?.[d]?.fontes?.[tipo]?.origem===provider);
  if(!datas.length)throw new AppError(422,metrics?'O Metrics ainda não tem ponto publicado para o período selecionado.':'O Track ainda não tem partes diárias para o período selecionado.');
  const source={tipo,origem:provider,nome:'Omega-'+label+' · API',datas,registros};
  source.sha256=createHash('sha256').update(JSON.stringify({origem:payload.origem,inicio,fim,registros})).digest('hex');
  const preview={fonteHash:source.sha256,datas,registros:registros.length,pendenciasIdentificacao:metrics?registros.filter(p=>p.origemMetrics.identificacao==='pendente').length:0,pendenciasTrack:metrics?0:registros.filter(p=>p.pendenteRevisao).length};
  const previousUnchanged=datas.every(d=>sameDocument(row.documento.fluxoDiario?.dias?.[d]?.fontes?.[tipo]?.registros,registros.filter(p=>p.data===d)));
  if(previousUnchanged)return {...await response(row),importacao:{...preview,semAlteracoes:true}};
  const confirmar=body.confirmar===true&&body.fonteHash===source.sha256;
  let result;try{result=aplicarFonteDiaria(row.documento,source,confirmar);}catch(error){throw new AppError(422,error.message);}
  if(result.confirmacaoNecessaria)return {...result,...preview};
  if(metrics){result.documento.integracoes??={};result.documento.integracoes.metrics={vinculos:vinculosMetrics(result.documento)};}
  const saved=await save(contract,id,{documento:result.documento,expectedRevision:row.revisao},user);
  return {...saved,importacao:{...preview,aprovacoesReabertas:result.aprovacoesReabertas}};
}

async function importComparison(contract,id,file,body,user){
  if(!file?.buffer||!file.originalname.toLowerCase().endsWith('.xlsx'))throw new AppError(400,'Selecione a apropriação de referência em XLSX.');
  const row=await find(contract,id);if(row.revisao!==positive(body.expectedRevision))throw new AppError(409,'A apropriação mudou. Atualize antes de comparar.');
  if(body.data<row.documento.configuracao.inicio||body.data>row.documento.configuracao.fim)throw new AppError(400,'Data fora da competência selecionada.');
  try{const {importarComparacaoDiaria}=await load('apropriacao/fontes-diarias.mjs');const comparison=importarComparacaoDiaria(file.buffer,file.originalname,body.data);const doc=structuredClone(row.documento);doc.fluxoDiario??={dias:{}};doc.fluxoDiario.dias??={};doc.fluxoDiario.dias[body.data]??={fontes:{},decisoes:{},encerrado:false};doc.fluxoDiario.dias[body.data].comparacao=comparison;return save(contract,id,{documento:doc,expectedRevision:row.revisao},user);}catch(error){if(error.status)throw error;throw new AppError(400,error.message);}
}
async function check(contract,id,body,user) {
  const before=await find(contract,id);if(before.revisao!==positive(body.expectedRevision))throw new AppError(409,'Salve e atualize a apropriação antes de conferir.');
  const result=await calculate(before.documento);if(result.resumo.erros)throw new AppError(422,'Resolva as pendências de cálculo antes de concluir a conferência.',result.diagnosticos);
  await prisma.$transaction(async tx=>{
    const changed=await tx.apropriacao.updateMany({where:{id:before.id,revisao:before.revisao},data:{status:'CONFERIDA',revisao:{increment:1},atualizado_por:user.id}});
    if(!changed.count)throw new AppError(409,'A apropriação mudou. Confira novamente.');
    await tx.conferenciaApropriacao.create({data:{apropriacao_id:before.id,revisao:before.revisao+1,documento:before.documento,resumo:result.resumo,usuario_id:user.id}});
  });return get(contract,id);
}
async function exportFile(contract,id){
  const row=await find(contract,id),model=row.modelo_id?await prisma.modeloApropriacao.findFirst({where:{id:row.modelo_id,contrato_id:row.contrato_id},select:{arquivo:true}}):null;
  return {numero:row.numero,bytes:Buffer.from((await workbook()).exportAppropriation(row.documento,await calculate(row.documento),model?.arquivo))};
}
function canSend(user){if(!['SUPERVISOR','ADMIN'].includes(user?.perfil))throw new AppError(403,'O envio ao gerador exige Supervisor ou Administrador.');}
async function destinations(contract,id,user){
  canSend(user);const row=await find(contract,id);const owner='sinapse-contrato-'+row.contrato_id;
  const rows=await prisma.$queryRawUnsafe("SELECT workspace_id AS id,revision::text AS revisao,document->'settings' AS settings FROM bmm.workspaces WHERE owner_id=$1 ORDER BY updated_at DESC",owner);
  return {destinos:rows.filter(r=>String(r.settings.measurement).replace(/^0+/,'')===row.numero.replace(/^0+/,''))};
}
async function sendGenerator(contract,id,body,user){
  canSend(user);const row=await find(contract,id);if(row.revisao!==positive(body.expectedRevision))throw new AppError(409,'A apropriação mudou. Salve e confira novamente.');
  const {ate}=body,{documento}=row;
  const {measurementWorkbook,measurementCatalog,D,isDate}=await domain();
  const {inicio,fim}=documento.configuracao;
  if(ate!==undefined&&(typeof ate!=='string'||!isDate(ate)||ate<inicio||ate>fim))throw new AppError(400,'Selecione uma data dentro da competência.');
  const calc=await calculate(documento);
  let planilha, origem={id:row.id,revisao:row.revisao};
  if(ate){
    const {resumoAprovadoPorDia}=await load('apropriacao/fluxo-diario.mjs');
    const dias=resumoAprovadoPorDia(documento,calc,ate);
    const ids=new Set(dias.flatMap(dia=>dia.ids));
    if(!ids.size)throw new AppError(422,'Aprove lançamentos na Apropriação antes de enviar o acumulado.');
    const lancamentos=documento.lancamentos.filter(linha=>ids.has(linha.id));
    const linhas=calc.linhas.filter(linha=>ids.has(linha.id));
    planilha=measurementWorkbook({...documento,lancamentos},{...calc,linhas});
    origem={...origem,ate,totalAprovado:dias.reduce((total,dia)=>total.plus(dia.total),D(0)).toFixed(2)};
  }else{
    if(calc.resumo.erros)throw new AppError(422,'Resolva as pendências de cálculo antes de enviar ao gerador.');
    planilha=measurementWorkbook(documento,calc);
  }
  const owner='sinapse-contrato-'+row.contrato_id,contrato=await contratoService.obterContrato(row.contrato_id,user);
  const {importWorkbook}=await load('gerador-bm/client/xlsx.mjs');const {validateProject}=await load('gerador-bm/client/core.mjs');const {measurementId}=await load('gerador-bm/client/measurements.mjs');
  const digest=createHash('sha256').update(JSON.stringify(ate?{ate,planilha}:documento)).digest('hex');
  return prisma.$transaction(async tx=>{
    // Locks cover the appropriation and target simultaneously; no stale handoff.
    await tx.$queryRawUnsafe('SELECT id FROM apropriacoes WHERE id=$1 FOR UPDATE',row.id);
    const current=await tx.apropriacao.findUnique({where:{id:row.id}});if(current.revisao!==row.revisao)throw new AppError(409,'A apropriação mudou durante o envio.');
    await tx.$executeRawUnsafe('INSERT INTO bmm.sinapse_contracts(contrato_id,owner_id) VALUES($1,$2) ON CONFLICT DO NOTHING',row.contrato_id,owner);
    const matches=await tx.$queryRawUnsafe("SELECT workspace_id,revision::text AS revision,coalesce(document_text,document::text) AS text FROM bmm.workspaces WHERE owner_id=$1 AND ltrim(document->'settings'->>'measurement','0')=$2 FOR UPDATE",owner,row.numero.replace(/^0+/,''));
    if(matches.length&&!body.workspaceId)throw new AppError(409,'Selecione a medição de destino antes de enviar.');
    const target=matches.find(r=>r.workspace_id===body.workspaceId);if(body.workspaceId&&!target)throw new AppError(404,'Destino não encontrado para este contrato e BM.');
    if(target&&target.revision!==String(body.targetRevision))throw new AppError(409,'O destino mudou. Atualize a lista e confira novamente.');
    let project;
    if(target)project=JSON.parse(target.text);
    else {
      const {blankProject}=await load('gerador-bm/client/project-data.mjs');
      project=blankProject(JSON.parse(await fs.readFile(path.join(__dirname,'../../modules/gerador-bm/client/reference.json'),'utf8')));
      project.id=await measurementId(contrato.id_vale,row.numero);
      project.settings={...project.settings,contract:contrato.id_vale,measurement:row.numero,start:row.documento.configuracao.inicio,end:row.documento.configuracao.fim};
    }
    if(project.settings.start!==row.documento.configuracao.inicio||project.settings.end!==row.documento.configuracao.fim)throw new AppError(422,'O período da medição de destino difere da apropriação.');
    const basis=project.busRateio?.basis;
    if(ate&&[...(project.appropriation?.records||[]),...(basis?.functions||[]),...(basis?.buses||[])].some(record=>record.date>ate)){
      throw new AppError(409,'O Gerador já tem apontamentos depois desta data. Selecione uma data que inclua o período já enviado.');
    }
    const mesmaFonte=project.appropriation?.source.hash===digest&&!project.modelDataCleanup?.needsSourceRefresh;
    if(mesmaFonte&&project.sinapse?.apropriacao?.id===row.id)return {workspaceId:project.id,jaEnviado:true};
    if(!mesmaFonte){
      // Preserve conflicting manual prices for the existing contractual diagnostic.
      const catalog=new Map(measurementCatalog(documento).map(i=>[i.codigo,i]));
      for(const item of project.items){const native=catalog.get(item.id);if(!native)continue;
        if(item.pricingSource?.kind==='manual'&&D(item.price).eq(native.preco))delete item.pricingSource;
        delete item.quantitySource;
      }
    }
    try {
      if(!mesmaFonte)project=importWorkbook(project,planilha,`Apropriação Sinapse BM ${row.numero}`,digest,{reenviarApropriacao:true});
      validateProject(project);
    }
    catch(error){throw new AppError(422,error.message);}
    const blocking=(project.appropriation?.diagnostics||[]).filter(d=>d.severity==='blocking');
    if(blocking.length)throw new AppError(422,'O gerador encontrou pendências contratuais: '+[...new Set(blocking.map(d=>d.detail))].slice(0,3).join(' '),blocking);
    project.sinapse={...project.sinapse,apropriacao:origem};
    const text=JSON.stringify(project),hash=createHash('sha256').update(text).digest('hex');
    const saved=await tx.$queryRawUnsafe('SELECT bmm.save_workspace($1,$2,$3::bigint,$4::uuid,$5,$6::text)::text AS revision',owner,project.id,target?.revision||'0',randomUUID(),hash,text);
    return {workspaceId:project.id,revisao:saved[0].revision,ss:project.ss.length};
  },{timeout:30000});
}
module.exports={authorize,normalizeError,list,get,snapshot,create,importFile,importDaily,importMetrics,metricsStatus,importTrack,trackStatus,connectTrack,disconnectTrack,importComparison,save,check,exportFile,destinations,sendGenerator};
