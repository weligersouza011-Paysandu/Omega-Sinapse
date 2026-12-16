import test from 'node:test';
import assert from 'node:assert/strict';
import {indexedDB,IDBKeyRange} from 'fake-indexeddb';
globalThis.indexedDB=indexedDB;globalThis.IDBKeyRange=IDBKeyRange;
await new Promise((resolve,reject)=>{const req=indexedDB.open('omega-medicoes-v1',1);req.onupgradeneeded=()=>req.result.createObjectStore('state');req.onsuccess=()=>{const db=req.result,tx=db.transaction('state','readwrite');tx.objectStore('state').put({saved:'existing-project'},'project');tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);};req.onerror=()=>reject(req.error);});
const {loadProject,saveTemplate,loadTemplate,listTemplates}=await import('../client/storage.mjs');
test('storage upgrade preserves the project from the previous application version',async()=>{assert.deepEqual(await loadProject(),{saved:'existing-project'});});
test('replacing a template retains its previous binary for historical revisions',async()=>{
  await saveTemplate({id:'ss',kind:'ss',hash:'old',fileName:'old.xlsx',bytes:new Uint8Array([1,2,3]),profile:{sheetCount:18}});
  await saveTemplate({id:'ss',kind:'ss',hash:'new',fileName:'new.xlsx',bytes:new Uint8Array([4,5,6]),profile:{sheetCount:18}});
  assert.equal((await loadTemplate('ss')).hash,'new');assert.deepEqual((await loadTemplate('hash:old')).bytes,new Uint8Array([1,2,3]));assert.ok((await listTemplates()).every(i=>!('bytes' in i)));
});

test('model cleanup keeps a recoverable original project without overwriting the first archive',async()=>{
  const {archiveModelProject,loadModelArchive}=await import('../client/storage.mjs');await archiveModelProject({before:'original'});await archiveModelProject({before:'later'});assert.deepEqual(await loadModelArchive(),{before:'original'});assert.deepEqual(await loadProject(),{saved:'existing-project'});
});
