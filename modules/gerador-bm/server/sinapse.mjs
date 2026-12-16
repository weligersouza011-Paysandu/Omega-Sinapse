import {createApi} from './api.mjs';
import {activeClosure,consolidated,D,included,ssTotal,validateProject} from '../client/core.mjs';

export const ownerForContract=id=>`sinapse-contrato-${id}`;
export const rootForContract=id=>`sinapse-contrato-${id}-bm`;
const fail=(status,message)=>Object.assign(Error(message),{status});
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
const ssKey=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]/g,'').replace(/^SS(?=\d)/,'');

/** Only the authenticated Express adapter supplies the contract and the identity. */
export function createSinapseApi({database,context,user}){
  const ownerId=ownerForContract(context.contrato.id);
  const root=context.workspaceId||rootForContract(context.contrato.id);
  const api=createApi({database,userId:ownerId,workspaceId:root});
  return async request=>{
    try{
      if(!user?.id)throw fail(401,'Usuário não autenticado.');
      if(!['ADMIN','SUPERVISOR'].includes(user.perfil))throw fail(403,'A geração de BM exige perfil Supervisor ou Administrador.');
      const url=new URL(request.url);
      if(url.pathname==='/api/contexto'&&request.method==='GET')return json(context);
      if(url.pathname==='/api/publicar'&&request.method==='POST'){
        if(request.headers.get('x-bmm-request')!=='1')throw fail(403,'Origem da gravação não autorizada.');
        const payload=await request.json();
        const {workspaceId,expectedRevision,closureId}=payload;
        return json(await publishClosure({database,context,user,workspaceId,expectedRevision,closureId}));
      }
      if(url.pathname==='/api/workspace'&&request.method==='PUT'){
        const payload=await request.clone().json();
        if(payload.project?.settings?.contract!==context.contrato.id_vale)throw fail(422,'O backup ou a medição pertence a outro contrato. Abra o contrato correspondente no Sinapse.');
      }
      if(url.pathname==='/api/measurements')url.searchParams.set('contract',context.contrato.id_vale);
      // The BMM owner is shared by the contract, never taken from browser headers.
      if(url.pathname==='/api/storage/status'){
        const response=await api(request);
        if(!response.ok)return response;
        const status=await response.json();
        return json({...status,workspaceId:root});
      }
      return api(new Request(url,request));
    }catch(error){
      if(error.status)return json({error:error.message},error.status);
      if(error instanceof SyntaxError)return json({error:'Conteúdo JSON inválido.'},400);
      if(error.code==='40001')return json({error:'A medição mudou. Recarregue e confira o fechamento antes de enviar.'},409);
      if(error.code==='23505')return json({error:'Já existe um boletim com este número ou fechamento.'},409);
      console.error('[gerador-bm]',error.code||error.name);
      return json({error:'Não foi possível concluir a operação no banco de dados.'},503);
    }
  };
}

/** Reconcile the rounding bridge without changing the full precision BMM. */
export function closureItems(project,obras=[]){
  const total=consolidated(project).total.toDecimalPlaces(2);
  if(total.isNegative()||total.gte('1000000000000'))throw fail(422,'O total do BM excede os limites do histórico de medição.');
  const rows=included(project).map(ss=>{
    const matches=obras.filter(o=>ssKey(o.ss)===ssKey(ss.id));
    const obra=matches.length===1?matches[0]:null;
    const value=ssTotal(project,ss).toDecimalPlaces(2);
    if(value.isNegative()||String(ss.id).length>60)throw fail(422,`A SS ${ss.id} não pode ser registrada no histórico: confira o código e o valor.`);
    return {obra_id:obra?.id||null,ss_codigo:obra?null:ss.id,descricao:ss.name||ss.id,valor:value.toFixed(2)};
  });
  if(!rows.length)throw fail(422,'Inclua pelo menos uma SS no BM.');
  const difference=total.minus(rows.reduce((sum,row)=>sum.plus(row.valor),D(0)));
  if(!difference.isZero()){
    const target=rows.reduce((a,b)=>D(a.valor).gt(b.valor)?a:b);
    target.valor=D(target.valor).plus(difference).toFixed(2);
    target.descricao+=` · arredondamento do consolidado ${difference.toFixed(2)}`;
  }
  const obraIds=rows.filter(r=>r.obra_id).map(r=>r.obra_id);
  if(new Set(obraIds).size!==obraIds.length)throw fail(422,'Mais de uma SS aponta para a mesma obra. Confira os códigos antes de enviar.');
  return {total:total.toFixed(2),rows};
}

export async function publishClosure({database,context,user,workspaceId,expectedRevision,closureId}){
  if(typeof workspaceId!=='string'||workspaceId.length>120||!/^[1-9]\d{0,15}$/.test(String(expectedRevision))||typeof closureId!=='string')throw fail(400,'Informe a medição salva e o fechamento conferido.');
  const contractId=context.contrato.id,ownerId=ownerForContract(contractId);
  return database.transaction(async tx=>{
    // Serializes publications by contract, including first publication/overlap checks.
    await tx.query('SELECT pg_advisory_xact_lock($1::bigint)::text AS locked',[contractId]);
    const stored=await tx.query('SELECT coalesce(document_text::json,document::json) AS document,revision::text AS revision FROM bmm.workspaces WHERE owner_id=$1 AND workspace_id=$2 FOR UPDATE',[ownerId,workspaceId]);
    if(!stored.rows.length)throw fail(404,'Medição não encontrada neste contrato.');
    const {document:project,revision}=stored.rows[0];
    if(revision!==String(expectedRevision))throw fail(409,'A medição foi alterada. Confira novamente antes de enviar.');
    validateProject(project);
    if(project.settings.contract!==context.contrato.id_vale)throw fail(422,'A medição pertence a outro contrato.');
    const closure=activeClosure(project);
    if(!closure||closure.id!==closureId)throw fail(422,'Feche a composição atual e confira suas pendências antes de enviar ao histórico.');
    const prior=await tx.query('SELECT boletim_id FROM bmm.sinapse_publications WHERE owner_id=$1 AND workspace_id=$2 AND closure_id=$3',[ownerId,workspaceId,closureId]);
    if(prior.rows.length)return {boletimId:prior.rows[0].boletim_id,jaEnviado:true};
    const {validateMeasurementSettings}=await import('../client/measurements.mjs');
    try{validateMeasurementSettings(project.settings);}catch(error){throw fail(422,error.message);}
    const {total,rows}=closureItems(project,context.contrato.obras);
    const number=`BMM${project.settings.measurement}`;
    const existing=await tx.query('SELECT id,status FROM public.boletins_medicao WHERE contrato_id=$1 AND (numero_bmm=$2 OR (ciclo_inicio<=$4::date AND ciclo_fim>=$3::date)) FOR UPDATE',[contractId,number,project.settings.start,project.settings.end]);
    // Existing/manual/approved boletins are never overwritten by a generator send.
    if(existing.rows.length)throw fail(409,'Já existe um boletim para este número ou período. Confira o histórico antes de registrar outra revisão.');
    const note=`Gerador de BM · ambiente ${workspaceId} · fechamento ${closureId} · revisão ${closure.revision}`;
    const created=await tx.query("INSERT INTO public.boletins_medicao(contrato_id,numero_bmm,valor_medido,ciclo_inicio,ciclo_fim,status,observacao,usuario_id,updated_at) VALUES($1,$2,$3::numeric,$4::date,$5::date,'EM_ANALISE',$6,$7,now()) RETURNING id",[contractId,number,total,project.settings.start,project.settings.end,note,user.id]);
    const boletimId=created.rows[0].id;
    for(const row of rows)await tx.query('INSERT INTO public.boletim_medicao_itens(boletim_id,obra_id,ss_codigo,descricao,valor) VALUES($1,$2,$3,$4,$5::numeric)',[boletimId,row.obra_id,row.ss_codigo,row.descricao,row.valor]);
    await tx.query('INSERT INTO bmm.sinapse_publications(owner_id,workspace_id,closure_id,boletim_id,usuario_id) VALUES($1,$2,$3,$4,$5)',[ownerId,workspaceId,closureId,boletimId,user.id]);
    return {boletimId,numeroBmm:number,status:'EM_ANALISE',total,ss:rows.length};
  });
}
