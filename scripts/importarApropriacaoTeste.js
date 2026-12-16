'use strict';
require('dotenv').config();
const fs=require('node:fs/promises'),path=require('node:path');
const prisma=require('../src/config/prisma'),service=require('../src/services/apropriacaoService');
async function main(){
  const url=new URL(process.env.DATABASE_URL);
  if(!['localhost','127.0.0.1'].includes(url.hostname)||!/test|teste/i.test(url.pathname))throw Error('Use somente o banco LOCAL de testes.');
  const options=Object.fromEntries(process.argv.slice(2).map(v=>{const i=v.indexOf('=');return [v.slice(0,i),v.slice(i+1)];}));
  const contract=Number(options['--contrato']),userId=Number(options['--usuario']),file=options['--arquivo'];
  if(!contract||!userId||!file)throw Error('Informe --contrato=ID --usuario=ID --arquivo=CAMINHO.xlsx');
  const user=await prisma.usuario.findUnique({where:{id:userId}});if(!user||user.perfil!=='ADMIN'||user.ativo===false||user.excluido_em)throw Error('Informe um administrador ativo do banco local.');
  const context=await service.authorize(contract,user);
  const row=await service.importFile(contract,{originalname:path.basename(file),buffer:await fs.readFile(file)},user);
  console.log(JSON.stringify({contrato:context.id_vale,id:row.id,bm:row.numero,total:row.calculo.resumo.total,lancamentos:row.calculo.resumo.lancamentos,divergencias:row.calculo.comparacao.divergencias.length,pendencias:row.calculo.resumo.erros}));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>prisma.$disconnect());
