import {D,audit,clone,activeClosure,touchSs} from './core.mjs';
import {repriceManualAmounts} from './manual.mjs';

export function applyContractContext(project,context,{initial=false}={}){
  const p=clone(project),contract=context.contrato;
  if(p.settings.contract&&p.settings.contract!==contract.id_vale)throw Error('A medição pertence a outro contrato. Abra o contrato correspondente no Sinapse.');
  if(!initial&&activeClosure(p))throw Error('Esta composição está fechada. Preserve o fechamento antes de atualizar seus dados contratuais.');
  const previousTac=p.sinapse?.tac??p.items.find(i=>i.pricingSource?.kind==='sinapse')?.pricingSource?.tac;
  if(previousTac!==undefined&&previousTac!==context.tac){
    const hasValues=p.closures.length||Object.values(p.previousQuantities).some(q=>!D(q).isZero())||p.ss.some(s=>Object.values(s.quantities).some(q=>!D(q).isZero()));
    if(hasValues)throw Error('Esta medição já tem valores de outro TAC. Crie uma medição vazia antes de trocar o escopo da QQP.');
    for(const item of p.items)if(item.pricingSource?.kind==='sinapse'){item.price='0';item.contractQty='0';delete item.pricingSource;delete item.quantitySource;}
  }
  const changed=new Set();
  for(const row of context.itens){
    let item=p.items.find(i=>i.id===row.id);
    if(!item){item={...row};p.items.push(item);}
    if(!D(item.price).eq(row.price)||!D(item.contractQty).eq(row.contractQty))changed.add(row.id);
    Object.assign(item,row,{pricingSource:{kind:'sinapse',contratoId:contract.id,tac:context.tac,revisao:context.qqpRevisao},quantitySource:{kind:'sinapse'}});
  }
  for(const ss of p.ss)if(Object.keys(ss.quantities).some(id=>changed.has(id)))touchSs(p,ss,'QQP do Sinapse atualizada',ss.id);
  repriceManualAmounts(p);
  for(const obra of contract.obras){
    if(!obra.ss)continue;
    const existing=p.ss.find(s=>s.id===obra.ss||s.aliases.includes(obra.ss));
    if(existing){existing.sinapseObraId=obra.id;continue;}
    p.ss.push({id:obra.ss,name:obra.descricao||obra.ss,aliases:[obra.ss],included:true,revision:1,approved:false,quantities:{},origins:{},sourcePrices:{},sinapseObraId:obra.id,source:'Cadastro de obras do Sinapse'});
  }
  p.settings.contract=contract.id_vale;
  p.settings.contractValue=String(contract.consolidado.teto_atual);
  p.settings.contractValueSource='sinapse';
  p.settings.qqpVersion=`Sinapse · ${context.tac?contract.aditivos.find(t=>t.id===context.tac)?.numero_tac:'TAC0'} · revisão ${context.qqpRevisao}`;
  if(initial)p.settings.measurement=context.proximaMedicao;
  p.sinapse={contratoId:contract.id,tac:context.tac,qqpRevisao:context.qqpRevisao,at:new Date().toISOString()};
  audit(p,'Cadastros do Sinapse carregados',`${contract.id_vale} · ${context.itens.length} itens QQP · ${contract.obras.length} obras · TAC ${context.tac}`);
  return p;
}
