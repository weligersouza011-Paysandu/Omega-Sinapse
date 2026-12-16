import {D,sum,clone,normalize} from './core.mjs';

export function adjustmentScopeMatches(p,a){const s=a.scope;return s&&s.workspaceId===p.id&&s.contract===p.settings.contract&&s.measurement===String(p.settings.measurement)&&s.start===p.settings.start&&s.end===p.settings.end;}

export function createHistoricalAdjustment(p,{id,ssId,reason,source,entries}){
  if(!p.appropriation||!p.ss.some(s=>s.id===ssId))throw Error('Apropriação ou SS não encontrada para o ajuste histórico.');
  if(!id||!reason?.trim()||!entries?.length)throw Error('Identifique o ajuste histórico e seus itens.');
  const seen=new Set(),items=new Map(p.items.map(i=>[i.id,i]));
  const normalized=entries.map(entry=>{
    const item=items.get(entry.itemId),q=D(entry.quantity);
    if(!item||seen.has(item.id)||item.id==='2.1.1.1.1.20'||!/^(1\.1\.4\.|2\.1\.|2\.2\.1\.)/.test(item.id)||/\bONIBUS\b/.test(normalize(item.description)))throw Error('Item automático inválido ou repetido no ajuste histórico.');
    if(!q.isFinite()||!q.lt(0))throw Error('Informe uma redução de quantidade por item.');
    if(p.ss.find(s=>s.id===ssId).origins[item.id]?.kind==='manual')throw Error('O item '+item.id+' já possui lançamento manual.');
    seen.add(item.id);return {itemId:item.id,quantity:q.toString(),priceAtApproval:item.price,sourceCell:String(entry.sourceCell||'')};
  });
  return {id,kind:'historical-one-off',scope:{workspaceId:p.id,contract:p.settings.contract,measurement:String(p.settings.measurement),start:p.settings.start,end:p.settings.end,ssId},reason:reason.trim(),source:clone(source),entries:normalized,createdAt:new Date().toISOString()};
}

export function addHistoricalAdjustment(p,adjustment){
  if(!adjustmentScopeMatches(p,adjustment))throw Error('O ajuste histórico pertence a outra medição ou período.');
  const existing=p.measurementAdjustments?.find(a=>a.id===adjustment.id);
  if(existing){for(const key of ['kind','scope','reason','source','entries'])if(JSON.stringify(existing[key])!==JSON.stringify(adjustment[key]))throw Error('O identificador desse ajuste já está registrado com outros dados.');return false;}
  p.measurementAdjustments??=[];p.measurementAdjustments.push(clone(adjustment));return true;
}

export function adjustedAppropriationTotals(p,baseTotals){
  const active=(p.measurementAdjustments||[]).filter(a=>adjustmentScopeMatches(p,a)),totals=clone(baseTotals),origins={},amounts=[];
  for(const adjustment of active){
    const ssId=adjustment.scope.ssId;if(!p.ss.some(s=>s.id===ssId))throw Error('SS do ajuste histórico não encontrada.');totals[ssId]??={};
    for(const entry of adjustment.entries){
      const item=p.items.find(i=>i.id===entry.itemId);if(!item)throw Error('Item do ajuste histórico não encontrado.');
      const after=D(totals[ssId][entry.itemId]).plus(entry.quantity);
      if(after.lt(0))throw Error('A redução histórica do item '+entry.itemId+' na '+ssId+' supera a quantidade calculada. Confira o ajuste antes de reimportar.');
      totals[ssId][entry.itemId]=after.toString();amounts.push(D(entry.quantity).mul(item.price));origins[ssId]??={};const previous=origins[ssId][entry.itemId],delta=D(previous?.adjustmentQuantity).plus(entry.quantity);
      origins[ssId][entry.itemId]={kind:'measurement-adjustment',adjustmentIds:[...(previous?.adjustmentIds||[]),adjustment.id],measurement:adjustment.scope.measurement,file:adjustment.source.file,sheet:adjustment.source.sheet,cell:entry.sourceCell,
        baseQuantity:D(baseTotals[ssId]?.[entry.itemId]).toString(),adjustmentQuantity:delta.toString(),
        note:`Ajuste histórico exclusivo do BM ${adjustment.scope.measurement}: ${adjustment.reason} Quantidade calculada ${D(baseTotals[ssId]?.[entry.itemId]).toString()}; redução ${delta.toString()}; quantidade final ${after.toString()}.`};
    }
  }
  return {totals,origins,amount:sum(amounts),count:active.reduce((n,a)=>n+a.entries.length,0),adjustments:active};
}
