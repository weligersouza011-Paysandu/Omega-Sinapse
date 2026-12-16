import {D,normalize} from './core.mjs';

export const APPROPRIATION_DUPLICATE_POLICY='identical-lines-v1';
const columns=['H','I','J','K','P','Q','R','S','T','U','X'];
const numeric=c=>c&&c.t!=='e'&&String(c.v??'').trim()!==''&&Number.isFinite(Number(c.v));
const cellKey=(column,cell)=>{
  const text=String(cell?.v??'').trim();
  if(['H','I','J'].includes(column)){
    const match=text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if(match&&+match[1]<24&&+match[2]<60&&+(match[3]||0)<60)return ['time',+match[1]*3600+ +match[2]*60+ +(match[3]||0)];
    if(numeric(cell)&&D(cell.v).gte(0))return ['time',D(cell.v).mod(1).mul(86400).toDecimalPlaces(0).toNumber()%86400];
  }
  if(['P','Q','R','S'].includes(column)){
    if(cell?.t!=='e'&&!text&&(!cell?.formula||cell.t==='str'))return ['number','0'];
    if(numeric(cell))return ['number',D(cell.v).toString()];
  }
  return [cell?.t==='e'?'error':numeric(cell)?D(cell.v).toString():normalize(text),!!cell?.formula];
};

// Private source identifiers live only in this transient import key. Saved
// records retain an anonymous integer, never names or registration numbers.
export function sourceDuplicateIdentity(sheet,row){
  const value=column=>String(sheet[column+row]?.v??'').trim();
  if(!value('C')&&!value('D'))return 'row:'+row;
  return JSON.stringify(['C','D','E','F','AD','AE','AF'].map(column=>normalize(value(column))));
}

export function appropriationDuplicateKey(record){
  const identity=record.dedupGroup??record.group;
  if(identity===undefined||identity===null||!record.date||!record.ssId||!record.itemId)return null;
  return JSON.stringify([identity,record.date,normalize(record.ssId),normalize(record.sourceSs||record.ssId),record.itemId,normalize(record.type),normalize(record.sourceFunction||''),normalize(record.busTag||''),columns.map(col=>cellKey(col,record.fields?.[col]))]);
}

export function sourceDuplicateKey(sheet,row){
  return appropriationDuplicateKey({dedupGroup:sourceDuplicateIdentity(sheet,row),date:String(sheet['F'+row]?.v??''),ssId:String(sheet['L'+row]?.v??''),itemId:String(sheet['AD'+row]?.v??''),type:String(sheet['AF'+row]?.v??''),fields:Object.fromEntries(columns.map(col=>[col,sheet[col+row]]))});
}

export function uniqueAppropriationRecords(records){
  const seen=new Map(),unique=[],duplicates=[];
  for(const record of records){const key=appropriationDuplicateKey(record),first=key===null?null:seen.get(key);
    if(first){duplicates.push({record,original:first});continue;}
    if(key!==null)seen.set(key,record);unique.push(record);
  }
  return {records:unique,duplicates};
}
