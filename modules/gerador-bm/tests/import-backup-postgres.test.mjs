import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {testDatabase} from './helpers/postgres-db.mjs';
import {createApi} from '../server/api.mjs';
import {validateProject} from '../client/core.mjs';
import {importBackup} from '../scripts/import-backup-postgres.mjs';
const db=await testDatabase(),directory=await fs.mkdtemp(path.join(os.tmpdir(),'omega-bmm-backup-'));
after(async()=>{await db.close();assert.ok(directory.startsWith(path.resolve(os.tmpdir())+path.sep+'omega-bmm-backup-'));await fs.rm(directory,{recursive:true,force:true});});
const model=await fs.readFile(new URL('../test-fixtures/BMM GERAL 26.xlsx',import.meta.url)),hash=createHash('sha256').update(model).digest('hex');
const p=validateProject({schema:1,id:'omega-bm26',dataPolicy:2,settings:{contract:'test',measurement:'26',start:'2026-10-16',end:'2026-11-15',previousAmount:'5',contractValue:'1000',historyVerified:true},previousQuantities:{'1.1':'0.5'},items:[{id:'1.1',description:'Item de teste',unit:'UN',price:'10',contractQty:'100',pricingSource:{kind:'manual'}}],ss:[{id:'SS1',name:'Teste',aliases:['SS1'],included:true,approved:false,revision:1,quantities:{'1.1':'2.5'},origins:{'1.1':{kind:'manual',note:'Manter esta observação'}},sourcePrices:{}}],templateRefs:{general:hash},closures:[]});
const file=path.join(directory,'backup.json');await fs.writeFile(file,JSON.stringify(p));
const api=createApi({database:{query:(...a)=>db.query(...a)},userId:'import-owner',workspaceId:'omega-bm26'}),fetcher=(url,options)=>api(new Request(url,options));

test('a backup missing its exact model cannot partially replace the workspace',async()=>{
  await assert.rejects(importBackup({file,modelDirectory:directory,fetcher}),/Modelos originais não encontrados/);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM bmm.workspaces')).rows[0].n,0);assert.equal((await db.query('SELECT count(*)::int AS n FROM bmm.template_files')).rows[0].n,0);
});

test('backup import preserves every data field and original workbook byte, and repeating it does not duplicate the revision',async()=>{
  await fs.writeFile(path.join(directory,'modelo.xlsx'),model);const report=await importBackup({file,modelDirectory:directory,fetcher});assert.equal(report.verified,true);assert.equal(report.workspaceId,'omega-bm26');assert.equal(report.templates,1);assert.equal(report.manualEntries,1);
  const stored=(await db.query('SELECT document_text FROM bmm.workspaces')).rows[0];assert.deepEqual(JSON.parse(stored.document_text),p);const again=await importBackup({file,modelDirectory:directory,fetcher});assert.equal(again.revision,report.revision);assert.equal((await db.query('SELECT count(*)::int AS n FROM bmm.save_receipts')).rows[0].n,1);assert.deepEqual(Buffer.from((await db.query('SELECT bytes FROM bmm.template_files')).rows[0].bytes),model);
});
