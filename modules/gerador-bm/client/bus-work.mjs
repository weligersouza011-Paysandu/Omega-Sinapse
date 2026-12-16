import {D,normalize} from './core.mjs';
const numeric=c=>c&&c.v!==''&&c.v!=null&&c.t!=='e'&&Number.isFinite(Number(c.v));
const literal=c=>numeric(c)&&!c.formula?D(c.v).toString():null;
function seconds(value){
  if(value===''||value==null)return null;
  const m=String(value).match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);if(m)return +m[1]<24&&+m[2]<60&&+(m[3]||0)<60?+m[1]*3600+(+m[2])*60+ +(m[3]||0):null;
  return Number.isFinite(Number(value))&&Number(value)>=0?D(value).mod(1).mul(86400).toDP(0).toNumber()%86400:null;
}
export function busWorkEvidence(fields){
  const manualQuantity=literal(fields.U),manualWorked=literal(fields.T);let worked=null;
  if(manualWorked!==null)worked=D(manualWorked).gt(0);
  else{const start=seconds(fields.H?.v),end=seconds(fields.I?.v),interval=fields.J?.v===''||fields.J?.v==null?0:seconds(fields.J?.v);if(start!==null&&end!==null&&interval!==null)worked=end+(end<start?86400:0)-start-interval>0;}
  if(manualQuantity!==null&&D(manualQuantity).gt(0))worked=true;
  return {worked,manualQuantity};
}
export function savedBusWorkEvidence(p,record){
  if(typeof record.worked==='boolean'||record.manualQuantity!=null)return {worked:record.worked??null,manualQuantity:record.manualQuantity??null};
  const matches=(p.appropriation?.records||[]).filter(r=>r.date===record.date&&r.itemId===record.itemId&&[r.ssId,r.sourceSs].some(ss=>ss&&normalize(ss)===normalize(record.ss))&&(!r.busTag||normalize(r.busTag)===normalize(record.tag)));
  if(matches.length){const evidence=matches.map(r=>busWorkEvidence(r.fields)),first=evidence[0];if(evidence.every(r=>r.worked===first.worked&&r.manualQuantity===first.manualQuantity))return first;}
  return {worked:null,manualQuantity:null};
}
export const isWeekend=date=>[0,6].includes(new Date(date+'T12:00:00Z').getUTCDay());
