'use strict';
const AppError=require('../errors/AppError'),{serviceUrl,readJson}=require('./medicaoApiClient');
const connections=new Map();
const baseUrl=()=>serviceUrl(process.env.TRACK_API_URL,'Omega-Track',/\/(?:inicio|login|partes-diarias)\/?$/i);
const key=user=>String(user.id)+'|'+baseUrl().href;
function connection(user){const k=key(user),value=connections.get(k);if(value&&value.expires>Date.now())return value;connections.delete(k);return null;}
function status(user){try{const c=connection(user);return {configurado:true,conectado:!!c,...(c?{nome:c.nome}:{})};}catch{return {configurado:false,conectado:false};}}
function disconnect(user){connections.delete(key(user));return status(user);}
async function connect(user,body){
  const matricula=String(body.matricula||'').trim(),senha=String(body.senha||'');if(!matricula||!senha||matricula.length>100||senha.length>500)throw new AppError(400,'Informe a matrícula e a senha do seu acesso administrativo ao Track.');
  const payload=await readJson(new URL('api/login',baseUrl()),{name:'Omega-Track',method:'POST',body:{matricula,senha},authStatus:422,authCodes:[400,401,403,404,422],authMessage:'Matrícula ou senha do Track incorretas.'}),data=payload.data||payload;
  if(!data.token||!data.usuario)throw new AppError(502,'O Track não retornou uma sessão válida.');
  if(data.usuario.tipo!=='ADMINISTRADOR')throw new AppError(422,'Use um acesso administrativo do Track para consultar as partes diárias de toda a equipe.');
  let expiration;try{expiration=Number(JSON.parse(Buffer.from(data.token.split('.')[1],'base64url')).exp)*1000;}catch{}
  connections.set(key(user),{token:String(data.token),nome:String(data.usuario.nome||matricula),expires:Number.isFinite(expiration)?Math.min(expiration,Date.now()+12*3600000):Date.now()+3600000});
  return status(user);
}
async function partes(inicio,fim,user){
  const c=connection(user);if(!c)throw new AppError(428,'Conecte seu acesso ao Omega-Track para buscar as partes diárias.');
  const records=[],ids=new Set();let total;
  for(let page=1;page<=150;page++){
    const url=new URL('api/partes-diarias',baseUrl());for(const [k,v]of Object.entries({data_inicio:inicio,data_fim:fim,page,limit:200}))url.searchParams.set(k,String(v));
    let payload;try{payload=await readJson(url,{name:'Omega-Track',headers:{Authorization:'Bearer '+c.token},authStatus:428,authMessage:'A sessão do Track expirou. Conecte novamente.'});}catch(error){if(error.status===428)disconnect(user);throw error;}
    if(!Array.isArray(payload.data)||!payload.pagination||!Number.isSafeInteger(payload.pagination.total)||!Number.isSafeInteger(payload.pagination.pages)||payload.pagination.total<0||payload.pagination.pages<0)throw new AppError(502,'O Track devolveu uma lista de partes diárias inválida.');
    if(total===undefined)total=payload.pagination.total;else if(total!==payload.pagination.total)throw new AppError(409,'As partes diárias mudaram durante a consulta. Busque novamente.');
    if(total>30000)throw new AppError(422,'Consulte até 30 mil partes diárias por vez. Reduza o período.');
    for(const record of payload.data){if(!record.id||ids.has(record.id))throw new AppError(409,'A lista de partes diárias mudou durante a consulta. Busque novamente.');ids.add(record.id);records.push(record);}
    if(page>=payload.pagination.pages){if(records.length!==total)throw new AppError(502,'O Track devolveu uma lista incompleta de partes diárias.');return {registros:records,origem:baseUrl().origin};}
  }
  throw new AppError(422,'Consulte um período menor de partes diárias.');
}
module.exports={status,connect,disconnect,partes};
