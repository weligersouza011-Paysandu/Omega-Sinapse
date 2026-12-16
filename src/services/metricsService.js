'use strict';
const AppError=require('../errors/AppError'),{serviceUrl,readJson}=require('./medicaoApiClient');
const baseUrl=()=>serviceUrl(process.env.METRICS_API_URL,'Omega-Metrics',/\/(?:login(?:\.html)?|dashboard\.html)\/?$/i);
function status(){try{baseUrl();return {configurado:true};}catch{return {configurado:false};}}
async function pontos(inicio,fim){
  const base=baseUrl(),url=new URL('api/dados/checar',base);url.searchParams.set('data',inicio);url.searchParams.set('dataFim',fim);
  const payload=await readJson(url,{name:'Omega-Metrics'});if(payload.success!==true||!Array.isArray(payload.registros))throw new AppError(502,'O Metrics devolveu uma resposta inválida para o ponto.');
  return {registros:payload.registros,origem:base.origin,unidade:process.env.METRICS_HORAS_UNIDADE==='decimal'?'decimal':'excel'};
}
module.exports={status,pontos};
