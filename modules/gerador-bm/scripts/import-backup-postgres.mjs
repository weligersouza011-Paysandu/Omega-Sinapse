import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {validateProject} from '../client/core.mjs';
import {migrateModelData} from '../client/project-data.mjs';
import {inspectTemplate} from '../client/template-export.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const projectRoot=fileURLToPath(new URL('../',import.meta.url));

export async function importBackup({file,modelDirectory=path.dirname(file),baseUrl='http://127.0.0.1:4173',fetcher=fetch}){
  const url=new URL(baseUrl);if(!['127.0.0.1','localhost'].includes(url.hostname))throw Error('Use somente a API local para restaurar este backup.');
  const bytes=await fs.readFile(file),original=validateProject(JSON.parse(bytes.toString('utf8'))),cleaned=migrateModelData(original),project=cleaned.project;
  const needed=new Map();for(const [slot,hash] of Object.entries(project.templateRefs||{}))needed.set(hash,slot==='general'?'general':'ss');for(const c of project.closures||[])for(const [slot,hash] of Object.entries(c.snapshot?.templateRefs||{}))needed.set(hash,slot==='general'?'general':'ss');
  const models=new Map();
  async function scan(directory){
    if(models.size===needed.size)return;
    for(const entry of await fs.readdir(directory,{withFileTypes:true})){
      const target=path.join(directory,entry.name);
      if(entry.isDirectory()){
        if(['.git','node_modules','.sites','test-output'].includes(entry.name)||path.resolve(target)===path.resolve(projectRoot))continue;
        await scan(target);
      }else if(entry.isFile()&&/\.xlsx$/i.test(entry.name)){
        const modelBytes=await fs.readFile(target),hash=sha(modelBytes);if(needed.has(hash)&&!models.has(hash))models.set(hash,{bytes:modelBytes,fileName:entry.name,kind:needed.get(hash),profile:inspectTemplate(modelBytes,needed.get(hash))});
      }
      if(models.size===needed.size)return;
    }
  }
  if(needed.size)await scan(modelDirectory);
  const missing=[...needed.keys()].filter(hash=>!models.has(hash));if(missing.length)throw Error('Modelos originais não encontrados para os hashes: '+missing.join(', '));
  async function api(route,options={}){
    const response=await fetcher(new URL(route,url),{...options,headers:{'X-BMM-Request':'1',...options.headers},signal:AbortSignal.timeout(120000)});
    if(!response.ok){let body;try{body=await response.json();}catch{}throw Error(body?.error||'Falha na API local: '+response.status);}return response;
  }
  const status=await (await api('/api/storage/status')).json();if(!status.configured)throw Error('A API local não está conectada ao PostgreSQL.');
  const route='/api/workspace?workspace='+encodeURIComponent(project.id),before=await (await api(route)).json();
  if(before.project&&!isDeepStrictEqual(before.project,project)){
    const archiveDirectory=path.join(projectRoot,'.sites');await fs.mkdir(archiveDirectory,{recursive:true});await fs.writeFile(path.join(archiveDirectory,'before-backup-import-'+Date.now()+'.json'),JSON.stringify(before.project,null,2),{flag:'wx'});
  }
  for(const [hash,model] of models)await api('/api/templates/'+hash,{method:'PUT',headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','X-BMM-Template':encodeURIComponent(JSON.stringify({fileName:model.fileName,kind:model.kind,profile:model.profile}))},body:model.bytes});
  let revision=before.revision;
  if(!before.project||!isDeepStrictEqual(before.project,project)){
    revision=(await (await api(route,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({project,expectedRevision:before.revision,writeId:randomUUID()})})).json()).revision;
  }
  const after=await (await api(route)).json();if(!isDeepStrictEqual(after.project,project))throw Error('A conferência após a restauração encontrou diferença nos dados.');
  for(const hash of models.keys()){const stored=await api('/api/templates/'+encodeURIComponent('hash:'+hash));if(sha(Buffer.from(await stored.arrayBuffer()))!==hash)throw Error('Diferença no arquivo original após o upload.');}
  return {file:path.basename(file),backupHash:sha(bytes),workspaceId:project.id,revision,measurement:project.settings.measurement,items:project.items.length,ss:project.ss.length,manualEntries:project.ss.reduce((n,s)=>n+Object.values(s.origins).filter(o=>o.kind==='manual').length,0),templates:models.size,migratedLegacyModelData:cleaned.changed,verified:true};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{if(!process.argv[2])throw Error('Informe o caminho do backup JSON.');const report=await importBackup({file:path.resolve(process.argv[2]),modelDirectory:process.argv[3]?path.resolve(process.argv[3]):undefined});console.log(JSON.stringify(report,null,2));}catch(error){console.error(error.message);process.exitCode=1;}
}
