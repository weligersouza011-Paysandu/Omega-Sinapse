'use strict';
const AppError=require('../errors/AppError');
function serviceUrl(value,name,suffixes){
  if(!value)throw new AppError(503,`A conexão com o ${name} ainda não foi configurada no Sinapse.`);
  try{const url=new URL(value);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error();url.pathname=url.pathname.replace(suffixes,'').replace(/\/$/,'')+'/';url.search='';url.hash='';return url;}
  catch{throw new AppError(503,`O endereço do ${name} configurado no Sinapse é inválido.`);}
}
async function readJson(url,{name,headers={},method='GET',body,authStatus=502,authMessage,authCodes=[401,403]}={}){
  try{
    const response=await fetch(url,{method,headers:{Accept:'application/json',...headers,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(60000),redirect:'error'});
    if(!response.ok)throw new AppError(authCodes.includes(response.status)?authStatus:502,authMessage&&authCodes.includes(response.status)?authMessage:`O ${name} não conseguiu fornecer os dados (HTTP ${response.status}). Tente novamente.`);
    const chunks=[];let size=0;for await(const chunk of response.body){size+=chunk.length;if(size>32*1024*1024)throw new AppError(502,`A resposta do ${name} é muito grande. Consulte um período menor.`);chunks.push(chunk);}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }catch(error){if(error.status)throw error;if(['TimeoutError','AbortError'].includes(error.name))throw new AppError(504,`O ${name} demorou para responder. Tente novamente.`);throw new AppError(502,`Não foi possível consultar o ${name}. Os dados da apropriação foram preservados.`);}
}
module.exports={serviceUrl,readJson};
