'use strict';
// Read-only check of the locally installed API. Never prints access credentials.
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
async function main(){
  require('dotenv').config();const db=new URL(process.env.DATABASE_URL);
  if(!['localhost','127.0.0.1'].includes(db.hostname)||!/test|teste/i.test(db.pathname))throw Error('Esta verificação exige banco local de testes.');
  const access=JSON.parse(await fs.readFile(path.resolve(__dirname,'../.local/acesso-teste.json'),'utf8'));
  const base='http://127.0.0.1:3000',login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:access.email,senha:access.senha})});assert.equal(login.status,200);const {token}=await login.json();
  const headers={Authorization:'Bearer '+token},contracts=await (await fetch(base+'/api/contratos',{headers})).json();
  const contract=contracts.data.find(c=>c.id_vale==='4800001236');assert.ok(contract,'contrato local não encontrado');
  const prefix=base+`/api/contratos/${contract.id}/apropriacoes`,list=await (await fetch(prefix,{headers})).json(),record=list.apropriacoes.find(a=>a.numero==='27');assert.ok(record,'BM 27 não encontrado');
  const row=await (await fetch(prefix+'/'+record.id,{headers})).json();assert.equal(row.calculo.comparacao.divergencias.length,0);assert.equal(row.calculo.comparacao.linhas,1693);assert.equal(Number(row.calculo.resumo.total).toFixed(2),'811892.07');
  for(const section of ['','lancamentos','importacoes','ponto','efetivo','calendario','qqp','conferencia','arquivos']){const response=await fetch(base+'/medicao/apropriacao'+(section?'/'+section:''));assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/text\/html/);}
  console.log(JSON.stringify({url:'http://localhost:3000/medicao/apropriacao',contrato:contract.id_vale,bm:record.numero,lancamentos:row.calculo.comparacao.linhas,total:'811892.07',divergencias:0,pendencias:row.calculo.resumo.erros,rotas:9}));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
