import {sinapse} from './sinapse-host.mjs';
import {DatabaseSync} from './database-sync.mjs';
import {measurementInfo} from './measurements.mjs';
const DB=sinapse?`sinapse-bm-${sinapse.contratoId}-usuario-${sinapse.userId}`:'omega-medicoes-v1';
function open(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB,2);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('state'))req.result.createObjectStore('state');if(!req.result.objectStoreNames.contains('templates'))req.result.createObjectStore('templates',{keyPath:'id'});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
async function localLoadProject(){const db=await open();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('state','readonly'),r=tx.objectStore('state').get('project');r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);});}finally{db.close();}}
async function localSaveProject(p){p=structuredClone(p);const db=await open();try{await new Promise((resolve,reject)=>{const tx=db.transaction('state','readwrite'),s=tx.objectStore('state');s.put(p,'project');s.put(p,'measurement:'+p.id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Falha ao salvar.'));});}finally{db.close();}}
export async function archiveModelProject(p){const db=await open();try{await new Promise((resolve,reject)=>{const tx=db.transaction('state','readwrite'),s=tx.objectStore('state'),r=s.get('before-model-cleanup');r.onsuccess=()=>{if(!r.result)s.put(p,'before-model-cleanup');};tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}finally{db.close();}}
export async function loadModelArchive(){const db=await open();try{return await new Promise((resolve,reject)=>{const r=db.transaction('state','readonly').objectStore('state').get('before-model-cleanup');r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);});}finally{db.close();}}
async function localSaveTemplate(record){record=structuredClone(record);const db=await open();try{await new Promise((resolve,reject)=>{const tx=db.transaction('templates','readwrite'),s=tx.objectStore('templates');s.put(record);s.put({...record,id:'hash:'+record.hash});tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}finally{db.close();}}
async function localLoadTemplate(id){const db=await open();try{return await new Promise((resolve,reject)=>{const request=db.transaction('templates','readonly').objectStore('templates').get(id);request.onsuccess=()=>resolve(request.result||null);request.onerror=()=>reject(request.error);});}finally{db.close();}}
async function localListTemplates(){const db=await open();try{return await new Promise((resolve,reject)=>{const request=db.transaction('templates','readonly').objectStore('templates').getAll();request.onsuccess=()=>resolve(request.result.map(({bytes,...info})=>info));request.onerror=()=>reject(request.error);});}finally{db.close();}}


async function stateValue(key){const db=await open();try{return await new Promise((resolve,reject)=>{const r=db.transaction('state','readonly').objectStore('state').get(key);r.onsuccess=()=>resolve(r.result||null);r.onerror=()=>reject(r.error);});}finally{db.close();}}
async function stateWrite(key,value){const snapshot=structuredClone(value),db=await open();try{await new Promise((resolve,reject)=>{const tx=db.transaction('state','readwrite');tx.objectStore('state').put(snapshot,key);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('Falha ao salvar.'));tx.onerror=()=>reject(tx.error);});}finally{db.close();}}
async function savePending(project,meta){const snapshot=structuredClone(project),state=structuredClone(meta),db=await open();try{await new Promise((resolve,reject)=>{const tx=db.transaction('state','readwrite'),s=tx.objectStore('state');s.put(snapshot,'project');s.put(snapshot,'measurement:'+snapshot.id);s.put(state,'postgres-sync');tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('Falha ao salvar.'));tx.onerror=()=>reject(tx.error);});}finally{db.close();}}
async function localListMeasurements(){const db=await open();try{return await new Promise((resolve,reject)=>{const tx=db.transaction('state','readonly'),s=tx.objectStore('state'),keys=s.getAllKeys(),values=s.getAll();tx.oncomplete=()=>resolve(values.result.filter((p,i)=>String(keys.result[i]).startsWith('measurement:')).map(measurementInfo));tx.onerror=()=>reject(tx.error);});}finally{db.close();}}
async function saveRecovery(record){const snapshot=structuredClone(record),db=await open();try{await new Promise((resolve,reject)=>{const tx=db.transaction('state','readwrite'),s=tx.objectStore('state');s.put(snapshot,'recovery:'+record.id);s.put(snapshot.project,'before-postgres');s.put(snapshot,'before-postgres-sync');tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Falha ao preservar a recuperação.'));});}finally{db.close();}}
const database=new DatabaseSync({loadProject:localLoadProject,saveProject:localSaveProject,savePending,getMeta:()=>stateValue('postgres-sync'),setMeta:value=>stateWrite('postgres-sync',value),archive:p=>stateWrite('before-postgres',p),saveRecovery,saveTemplate:localSaveTemplate,loadTemplate:localLoadTemplate,listTemplates:localListTemplates,loadMeasurement:id=>stateValue('measurement:'+id),saveMeasurement:p=>stateWrite('measurement:'+p.id,p),listMeasurements:localListMeasurements});
database.onchange=()=>{if(typeof window!=='undefined')window.dispatchEvent(new Event('bmm-storage-change'));};
export const initializeStorage=()=>database.initialize();
export const getStorageStatus=()=>({...database.status});
export const retryDatabaseSync=()=>database.retry();
export const reloadFromDatabase=()=>database.reload();
export const loadPostgresArchive=()=>stateValue('before-postgres');
export const loadProject=()=>localLoadProject();
export const saveProject=p=>database.save(p);
export const stageProject=p=>database.stage(p);
export const flushProject=()=>database.flush();
export const saveTemplate=record=>database.saveTemplate(record);
export const loadTemplate=id=>database.loadTemplate(id);
export const listTemplates=()=>database.listTemplates();
export const listMeasurements=contract=>database.listMeasurements(contract);
export const openMeasurement=id=>database.openMeasurement(id);
export const saveNewMeasurement=p=>database.saveNewMeasurement(p);
export const previewDatabaseRecovery=()=>database.previewRecovery();
export const recoverDatabase=preview=>database.recoverFromDatabase(preview);
