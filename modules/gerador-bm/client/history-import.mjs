import {D,sum,clone,normalize,audit} from './core.mjs';

// The approved ANTERIOR column is an operational input. Registering a layout
// never calls this importer, and current/accumulated movement is never read.
const context=p=>JSON.stringify({contract:p.settings.contract,measurement:p.settings.measurement,items:p.items.map(i=>[i.id,i.price,i.unit,i.pricingSource]),previous:p.previousQuantities,amount:p.settings.previousAmount,historySource:p.historySource});
const number=(cell,label,{blankZero=false}={})=>{
  if(!cell||cell.v===''){if(blankZero&&!cell?.formula)return D(0);throw Error(`${label}: valor ausente. Recalcule e salve o BMM Geral no Excel antes de importar.`);}
  if(cell.t==='e'||!['n',undefined].includes(cell.t)||!D(cell.v).isFinite()||D(cell.v).abs().gt('1e12'))throw Error(`${label}: número inválido no histórico.`);
  return D(cell.v);
};
function canImport(p){if(p.historySource==='rollforward')throw Error('O anterior desta medição já foi transferido pelo fechamento da aplicação. Consulte o Histórico para conferir a base.');}

export function previewPreviousHistory(p,workbook,file,hash){
  canImport(p);
  const names=Object.keys(workbook.sheets).filter(n=>n.startsWith('NOVO BM'));
  if(names.length!==1||!workbook.names.includes('SSs ATIVAS NO PERIODO'))throw Error('Selecione o BMM Geral aprovado, com o detalhamento dos itens. Um BMM individual não contém a base geral.');
  const sheet=names[0],s=workbook.sheets[sheet];
  if(!normalize(s.T8?.v).includes('ANTERIOR')||!normalize(s.X8?.v).includes('ANTERIOR')||!normalize(s.R8?.v).includes('UNITARIO'))throw Error('Colunas do histórico não reconhecidas. Use o BMM Geral com quantidade anterior em T e preço unitário em R.');
  const contract=String(s.W3?.v??'').trim();
  if(!contract||!p.settings.contract||contract!==String(p.settings.contract).trim())throw Error(`Contrato do histórico (${contract||'ausente'}) diferente da configuração (${p.settings.contract||'não informado'}). Confira o contrato antes de importar.`);
  const map=new Map(p.items.map(i=>[i.id,i])),seen=new Set(),rows=[];
  for(const [address,cell] of Object.entries(s)){
    if(!/^A\d+$/.test(address))continue;
    const row=Number(address.slice(1)),id=String(cell.v).trim();
    if(row<9||!s['K'+row]?.v)continue;
    // Subheadings in the contractual layout may contain a unit but no tariff.
    if(!s['R'+row]){
      if(map.has(id)||s['T'+row]&&!number(s['T'+row],`${sheet}!T${row}`,{blankZero:true}).isZero()||s['X'+row]&&!number(s['X'+row],`${sheet}!X${row}`,{blankZero:true}).isZero())throw Error(`Item ${id}: preço unitário ausente no histórico.`);
      continue;
    }
    if(seen.has(id))throw Error(`Item ${id} duplicado no histórico.`);seen.add(id);
    const price=number(s['R'+row],`${sheet}!R${row}`),q=number(s['T'+row],`${sheet}!T${row}`,{blankZero:true}),cached=number(s['X'+row],`${sheet}!X${row}`),amount=q.mul(price),item=map.get(id);
    if(price.isNegative())throw Error(`Item ${id}: preço negativo no histórico.`);
    if(amount.minus(cached).abs().gt('.011'))throw Error(`Item ${id}: quantidade anterior × preço difere do valor anterior em X${row}. Recalcule e confira o arquivo aprovado.`);
    if(!item)throw Error(`Item ${id} do histórico não existe no catálogo contratual. Confira a QQP antes de importar.`);
    if(!q.isZero()&&(!item.pricingSource||D(item.price).minus(price).abs().gt('0.00000001')||normalize(item.unit)!==normalize(s['K'+row].v)))throw Error(`Item ${id}: preço ou unidade do histórico diferente da QQP atual. Envie a Apropriação com a QQP correspondente antes de importar o histórico.`);
    rows.push({id,description:item.description,unit:item.unit,quantity:q.toString(),price:price.toString(),amount:amount.toString(),row});
  }
  if(!rows.length)throw Error('Nenhum item contratual encontrado no detalhamento do histórico.');
  const missing=p.items.filter(i=>!seen.has(i.id));if(missing.length)throw Error(`Histórico incompleto: ${missing.length} itens do catálogo não estão no BMM Geral (${missing.slice(0,3).map(i=>i.id).join(', ')}).`);
  const total=sum(rows.map(r=>D(r.quantity).mul(map.get(r.id).price))).toString();
  let headerAmount=null;try{headerAmount=number(s.U4,`${sheet}!U4`).toString();}catch{/* Header is informational and never a source of history. */}
  return {version:1,context:context(p),file,hash,contract,measurement:String(p.settings.measurement),sourceMeasurement:String(s.Y3?.v??''),sourcePeriod:String(s.X6?.v??''),sheet,quantityColumn:'T',valueColumn:'X',rows,total,headerAmount,headerDiffers:headerAmount===null||D(total).minus(headerAmount).abs().gt('.02')};
}

export function applyPreviousHistory(p,preview){
  canImport(p);
  if(preview?.version!==1||preview.context!==context(p))throw Error('A base ou a QQP mudou desde a leitura. Selecione o histórico novamente para atualizar a prévia.');
  const next=clone(p),map=new Map(next.items.map(i=>[i.id,i]));
  // Replace the whole prior base; importing the same file cannot add it twice.
  next.previousQuantities=Object.fromEntries(preview.rows.filter(r=>!D(r.quantity).isZero()).map(r=>[r.id,r.quantity]));
  next.settings.previousAmount=sum(preview.rows.map(r=>D(r.quantity).mul(map.get(r.id).price))).toString();
  next.settings.historyVerified=true;
  next.historySource='approved-general';
  next.historyImport={file:preview.file,hash:preview.hash,at:new Date().toISOString(),sheet:preview.sheet,quantityColumn:'T',valueColumn:'X',measurement:preview.measurement,sourceMeasurement:preview.sourceMeasurement,sourcePeriod:preview.sourcePeriod,total:next.settings.previousAmount,sourceHeader:preview.headerAmount,items:preview.rows.length};
  for(const ss of next.ss)if(ss.approved){ss.approved=false;ss.revision++;delete ss.approvedAt;}
  audit(next,'Histórico anterior importado',`${preview.file} · ${preview.sheet}!T · ${preview.rows.length} itens · anterior ${next.settings.previousAmount} · cabeçalho recalculado pelos itens`);
  return next;
}
