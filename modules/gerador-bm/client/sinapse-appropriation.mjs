// Validate the only destinations accepted by the host/iframe handoff.
export function nativeAppropriationDestination({secao='',measurement}={}){
  const numero=String(measurement??'').trim();
  if(!['','arquivos','calendario','qqp','conferencia'].includes(secao)||!/^0*[1-9]\d{0,5}$/.test(numero))return null;
  return {numero:String(Number(numero)),rota:'/medicao/apropriacao'+(secao?'/'+secao:'')};
}
