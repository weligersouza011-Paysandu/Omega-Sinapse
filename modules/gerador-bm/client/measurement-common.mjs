import Decimal from './vendor/decimal.mjs';

// One precision policy for appropriation, daily allocation and BMM composition.
Decimal.set({precision:40,rounding:Decimal.ROUND_HALF_UP,toExpNeg:-30,toExpPos:40});
export {Decimal};
export const D=value=>new Decimal(value==null||value===''?'0':value);
export const sum=values=>values.reduce((total,value)=>total.plus(D(value)),D(0));
export const normalize=value=>String(value??'').trim().toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ');
export const ADDITIONAL_KINDS=['20','30','50','100'];
export const ADDITIONAL_SUFFIX={20:'ADICIONAL NOTURNO',30:'ADICIONAL 30% DE PERICULOSIDADE',50:'50%',100:'100%'};
export const itemCode=item=>String(item?.codigo??item?.id??'');
export const itemDescription=item=>String(item?.descricao??item?.description??'');
export const itemPrice=item=>item?.preco??item?.price;

/** A description can have more than one contractual code. Ambiguities never
 * silently select the last row of a workbook. Explicit existing links survive. */
export function additionalItemIndex(items){
  const index=new Map();
  for(const item of items){
    if(!itemCode(item).startsWith('2.2.1.2'))continue;
    const match=normalize(itemDescription(item)).match(/^(.*?)\s*-\s*(ADICIONAL NOTURNO|ADICIONAL 30% DE PERICULOSIDADE|(?:HORA )?(?:50|100)%)$/);
    if(!match)continue;
    const suffix=match[2].replace(/^HORA /,'');
    const kind=ADDITIONAL_KINDS.find(k=>ADDITIONAL_SUFFIX[k]===suffix),key=match[1].trim()+':'+kind;
    if(!index.has(key))index.set(key,[]);index.get(key).push(item);
  }
  return index;
}
export function findAdditionalItem(index,base,kind){
  const items=index.get(normalize(itemDescription(base))+':'+kind);
  return items?.length===1?items[0]:null;
}
export function additionalCodes(items){
  const index=additionalItemIndex(items),result={};
  for(const base of items){const codes={};for(const kind of ADDITIONAL_KINDS){const extra=findAdditionalItem(index,base,kind);if(extra)codes[kind]=itemCode(extra);}if(Object.keys(codes).length)result[itemCode(base)]=codes;}
  return result;
}

export const isDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')&&!Number.isNaN(Date.parse(value))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
export const serialDate=value=>Math.round((Date.parse(value+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000);
export function excelDate(value,{coerce=false}={}){
  if((!coerce&&typeof value!=='number')||!Number.isFinite(Number(value))||Number(value)<=0)return '';
  return new Date(Date.UTC(1899,11,30)+Math.floor(Number(value))*86400000).toISOString().slice(0,10);
}
export function timeSeconds(value,{excel=false,trim=false}={}){
  if(value==null||value==='')return null;
  const text=trim?String(value).trim():String(value),match=text.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if(match){const [h,m,s]=match.slice(1).map(v=>Number(v||0));return h<24&&m<60&&s<60?h*3600+m*60+s:null;}
  return excel&&Number.isFinite(Number(value))&&Number(value)>=0?D(value).mod(1).mul(86400).toDecimalPlaces(0).toNumber()%86400:null;
}
export function timeText(value){
  if(value==null||value==='')return '';
  if(typeof value==='string'&&timeSeconds(value)!==null)return value.length===5?value:value.slice(0,8);
  if(typeof value!=='number'||!Number.isFinite(value))return '';
  const seconds=Math.round(((value%1)+1)%1*86400)%86400;
  return [Math.floor(seconds/3600),Math.floor(seconds%3600/60),seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
}
export function sourceClock(value){
  const match=typeof value==='string'?value.match(/^(\d{1,2}:\d{2}(?::\d{2})?)/):null;
  return timeText(typeof value==='string'?(match?.[1]||''):value);
}
export function nightSeconds(start,end,from,to){
  let result=0;for(let day=-1;day<=1;day++){const a=from+day*86400,b=to+day*86400+(to<=from?86400:0);result+=Math.max(0,Math.min(end,b)-Math.max(start,a));}return result;
}
export function workDuration(start,exit,interval){
  if(start===null||exit===null||interval===null)return {end:null,hours:null};
  const end=exit+(exit<start?86400:0),seconds=end-start-interval;
  return {end,hours:seconds>=0?D(seconds).div(3600):null};
}
export function additionalHours({kind,worked,normal,equipment=false,extraOnly=false,night=0,nightEnabled=true,periculosidade=false}){
  const w=D(worked),n=D(normal),after=Decimal.max(0,w.minus(extraOnly?0:n));
  return {
    '20':equipment||!nightEnabled?D(0):Decimal.min(w,D(night)),
    '30':!equipment&&periculosidade?w:D(0),
    '50':equipment?D(0):kind==='SAB'?w:kind==='DN'?(after.gt(18)?D(2):after):D(0),
    '100':!equipment&&['DOM','FER'].includes(kind)?w:D(0),
  };
}
/** Allocate once; the last destination receives the exact remaining quantity. */
export function allocateDecimal(total,weights){
  const value=D(total),weight=sum(weights),result=[];let used=D(0);
  for(let i=0;i<weights.length;i++){const part=i===weights.length-1?value.minus(used):weight.gt(0)?value.mul(weights[i]).div(weight):value.div(weights.length);result.push(part);used=used.plus(part);}return result;
}
