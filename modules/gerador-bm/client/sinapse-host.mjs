import {listenForSinapseAppearance} from './sinapse-appearance.mjs';
import {listenForSinapseNavigation} from './sinapse-navigation.mjs';
/** Credentials stay in memory; never in iframe URLs or BMM backups. */
async function connect(){
  if(typeof window==='undefined')return null;
  const id=new URL(window.location.href).searchParams.get('contrato');
  if(!id)return null; // The original standalone calculation tests still run unchanged.
  if(!/^\d+$/.test(id)||window.parent===window)throw Error('Abra o Gerador de BM na área de Medição do Sinapse.');
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{window.removeEventListener('message',receive);reject(Error('A sessão do Sinapse não respondeu. Reabra a aba Gerador de BM.'));},15000);
    function receive(event){
      if(event.source!==window.parent||event.data?.type!=='sinapse:bmm-session'||String(event.data.contratoId)!==id)return;
      if(event.origin!==new URL(document.referrer||window.location.href).origin)return;
      clearTimeout(timeout);window.removeEventListener('message',receive);
      resolve({...event.data,parentOrigin:event.origin});
    }
    window.addEventListener('message',receive);
    window.parent.postMessage({type:'bmm:ready',contratoId:id},new URL(document.referrer||window.location.href).origin);
  });
}
export const sinapse=await connect();
if(sinapse)listenForSinapseAppearance(window,sinapse);
if(sinapse)listenForSinapseNavigation(window,sinapse);
export async function sinapseFetch(path,options={}){
  if(!sinapse)return fetch(path,options);
  const url=new URL(sinapse.apiBase+path.replace(/^\/api/,''));
  url.searchParams.set('tac',String(sinapse.tac||0));
  const headers=new Headers(options.headers);
  if(sinapse.token)headers.set('Authorization',`Bearer ${sinapse.token}`);
  const response=await fetch(url,{...options,headers});
  if(response.status===401)window.parent.postMessage({type:'bmm:session-expired'},sinapse.parentOrigin);
  return response;
}
export async function sinapseContext(){
  const response=await sinapseFetch('/api/contexto',{cache:'no-store'});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||data.erro||'Não foi possível carregar o contrato do Sinapse.');
  return data;
}
export function notifySinapse(data){if(sinapse)window.parent.postMessage(data,sinapse.parentOrigin);}
