import {sinapseFetch} from './sinapse-host.mjs';
import {clone,validateProject} from './core.mjs';
import {sameDocument,operationalDocument,mergeRecoveryDrafts,recoverySummary,sameMeasurementContext} from './sync-recovery.mjs';
const endpoint=(path,workspace)=>path+(path.includes('?')?'&':'?')+'workspace='+encodeURIComponent(workspace);
export class DatabaseSync{
  constructor(local,fetcher=(...args)=>sinapseFetch(...args)){
    this.local=local;this.fetcher=fetcher;this.workspace='omega-medicoes';this.enabled=false;this.state={revision:'0',inFlight:null,pending:null};this.knownTemplates=new Set();this.status={mode:'local',message:'Dados neste navegador'};
  }
  update(mode,message){this.status={mode,message,workspaceId:this.workspace,revision:this.state.revision,lastSyncedAt:this.state.lastSyncedAt};this.onchange?.(this.status);}
  async request(path,options={},workspace=this.workspace){
    const response=await this.fetcher(endpoint(path,workspace),{...options,cache:'no-store',credentials:'same-origin',headers:{'X-BMM-Request':'1',...options.headers},signal:AbortSignal.timeout(30000)});
    if(!response.ok){let data;try{data=await response.json();}catch{}throw Object.assign(Error(data?.error||'Não foi possível acessar o banco de dados.'),{status:response.status});}
    return response;
  }
  persist(){return this.local.setMeta(clone(this.state));}
  async initialize(){
    const cached=await this.local.getMeta();if(cached){this.state=clone(cached);if(cached.workspaceId)this.workspace=cached.workspaceId;if(cached.rootWorkspaceId)this.rootWorkspace=cached.rootWorkspaceId;}
    let configuration;
    try{
      const response=await this.fetcher('/api/storage/status',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(8000)});
      if(response.status===404||response.ok&&!response.headers.get('content-type')?.includes('application/json')){this.update('local','Dados neste navegador');return;}
      if(!response.ok)throw Error('Banco de dados indisponível.');configuration=await response.json();
      if(configuration.configured!==true){this.update('local','Dados neste navegador');return;}
      this.enabled=true;
      this.rootWorkspace=configuration.workspaceId||'omega-medicoes';
      this.serverUserId=configuration.userId;
      if(cached?.userId&&cached.userId!==configuration.userId){this.state.conflict=true;this.state.conflictKind='identity';await this.persist();this.update('conflict','A identidade do banco mudou. A cópia local foi preservada; confira a sincronização antes de continuar.');return;}
      const local=await this.local.loadProject(),jobs=[this.state.inFlight,this.state.pending].filter(Boolean),targets=new Set(jobs.map(j=>j.project?.id));
      if(targets.size>1||jobs.length&&local&& !targets.has(local.id)){this.state.conflict=true;this.state.conflictKind='mixed-workspaces';await this.persist();this.update('conflict','Há edições locais de ambientes diferentes. Confira a sincronização para recuperar a medição correta.');return;}
      // WORKSPACE_ID is the default for new browsers, not a replacement for a
      // user's selected measurement. Older caches have no rootWorkspaceId.
      this.workspace=jobs.length?[...targets][0]:(cached?.workspaceId||this.rootWorkspace);
      if(!this.workspace)this.workspace=this.rootWorkspace;
      const moved=!!cached?.workspaceId&&cached.workspaceId!==this.workspace;
      this.state.workspaceId=this.workspace;this.state.rootWorkspaceId=this.rootWorkspace;
      this.state.userId=configuration.userId;
      let remote=await (await this.request('/api/workspace')).json();
      if(!remote.project&&this.workspace!==this.rootWorkspace){
        const initial=await (await this.request('/api/workspace',{},this.rootWorkspace)).json();
        if(jobs.length){this.state.conflict=true;this.state.conflictKind='workspace';await this.persist();this.update('conflict','A medição das edições pendentes não foi encontrada. Confira a sincronização; a cópia local foi preservada.');return;}
        if(initial.project){if(local)await this.preserveRecovery(local);this.workspace=this.rootWorkspace;this.state.workspaceId=this.workspace;this.state.revision='0';remote=initial;}
      }
      const templates=await (await this.request('/api/templates')).json();
      for(const row of templates.templates)this.knownTemplates.add(row.hash);
      if(remote.project&&local&&(moved||this.state.conflict)&&sameMeasurementContext(remote.project,local)&&sameDocument(operationalDocument(remote.project),operationalDocument(local))){
        await this.preserveRecovery(local);const merged=mergeRecoveryDrafts(remote.project,local);await this.acceptRemote(remote,merged);return;
      }
      if(moved){this.state.conflict=true;this.state.conflictKind='workspace';await this.persist();this.update('conflict','As edições locais usam uma identificação antiga. Confira as versões antes de sincronizar.');return;}
      if(this.state.conflict&&jobs.length&&remote.project&&String(remote.revision)===String(this.state.revision)&&this.state.conflictKind!=='identity'&&this.state.conflictKind!=='revision'){delete this.state.conflict;delete this.state.conflictKind;await this.persist();}
      if(this.state.conflict){this.update('conflict','Existem versões diferentes no navegador e no banco. Confira a sincronização; seus dados locais foram preservados.');return;}
      if(this.state.inFlight||this.state.pending){this.update('pending','Alterações aguardando envio ao PostgreSQL');await this.flush();return;}
      if(remote.project){
        if(!cached&&local&&JSON.stringify(local)!==JSON.stringify(remote.project)){
          await this.local.archive(local);this.state.revision=remote.revision;this.state.conflict=true;this.state.conflictKind='initial';await this.persist();this.update('conflict','Há dados neste navegador e no banco. Confira a sincronização para escolher a versão.');return;
        }
        await this.local.saveProject(remote.project);this.state.revision=remote.revision;await this.persist();this.update('connected','Salvo no PostgreSQL');return;
      }
      if(cached&&cached.revision!=='0')throw Error('O ambiente não foi encontrado no banco. A cópia deste navegador foi preservada.');
      this.state.revision='0';await this.persist();
      if(local){await this.local.archive(local);await this.syncLocalTemplates();await this.save(local);}
      else this.update('connected','PostgreSQL conectado');
    }catch(error){
      this.enabled=this.enabled||!!cached?.userId||!!configuration;
      this.update('offline',error.message||'Banco indisponível. Dados preservados neste navegador.');
    }
  }
  async uploadTemplate(record){
    if(this.knownTemplates.has(record.hash))return;
    await this.request('/api/templates/'+record.hash,{method:'PUT',headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','X-BMM-Template':encodeURIComponent(JSON.stringify({fileName:record.fileName,kind:record.kind,profile:record.profile}))},body:new Uint8Array(record.bytes)});
    this.knownTemplates.add(record.hash);
  }
  async syncLocalTemplates(){
    for(const row of await this.local.listTemplates())if(row.id.startsWith('hash:')&&!this.knownTemplates.has(row.hash))await this.uploadTemplate(await this.local.loadTemplate(row.id));
  }
  async saveTemplate(record){
    await this.local.saveTemplate(record);
    if(this.enabled&&this.status.mode!=='conflict')try{await this.uploadTemplate(record);}catch(error){this.update('offline','Modelo salvo neste navegador. '+error.message);}
  }
  async stage(project){
    if(!this.enabled||this.status.mode==='conflict'){await this.local.saveProject(project);return;}
    this.state.pending={project:clone(project),writeId:crypto.randomUUID()};await this.local.savePending(project,clone(this.state));if(!this.draining)this.update('pending','Alterações guardadas neste navegador · aguardando envio ao PostgreSQL');
  }
  async save(project){await this.stage(project);await this.flush();}
  async flush(){
    if(!this.enabled||this.status.mode==='conflict')return false;
    if(this.draining)return this.draining;
    this.draining=this.drain();try{return await this.draining;}finally{this.draining=null;}
  }
  async drain(){
    try{
      while(this.state.inFlight||this.state.pending){
        this.update('pending','Salvo neste navegador · enviando ao PostgreSQL');
        if(this.state.inFlight&&!this.state.inFlight.sent&&this.state.pending){this.state.inFlight=null;}
        if(!this.state.inFlight){this.state.inFlight={...this.state.pending,expectedRevision:this.state.revision};this.state.pending=null;await this.persist();}
        const job=this.state.inFlight;
        for(const sha of Object.values(job.project.templateRefs||{}))if(!this.knownTemplates.has(sha)){
          const model=await this.local.loadTemplate('hash:'+sha);if(!model)throw Error('Selecione novamente o modelo original para enviar ao banco: '+sha.slice(0,12));await this.uploadTemplate(model);
        }
        if(this.state.pending&&!job.sent){this.state.inFlight=null;await this.persist();continue;}
        job.sent=true;await this.persist();
        const result=await (await this.request('/api/workspace',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(job)})).json();
        if(!/^[1-9][0-9]*$/.test(String(result.revision)))throw Error('Resposta de gravação inválida. A cópia local foi preservada.');
        this.state.revision=String(result.revision);this.state.inFlight=null;this.state.lastSyncedAt=new Date().toISOString();await this.persist();
      }
      this.update('connected','Salvo no PostgreSQL');return true;
    }catch(error){if(error.status===409){this.state.conflict=true;this.state.conflictKind='revision';await this.persist();}this.update(error.status===409?'conflict':'offline','Salvo neste navegador · '+error.message);return false;}
  }
  async retry(){
    if(!this.enabled){await this.initialize();return;}
    if(this.status.mode==='conflict')return;
    try{await this.request('/api/storage/status');await this.syncLocalTemplates();await this.flush();}catch(error){this.update('offline',error.message);}
  }
  async reload(){
    const remote=await (await this.request('/api/workspace')).json();if(!remote.project)throw Error('Não há uma medição salva no banco.');
    const local=await this.local.loadProject();if(local)await this.local.archive(local);
    await this.local.saveProject(remote.project);this.state={userId:this.serverUserId||this.state.userId,rootWorkspaceId:this.rootWorkspace,workspaceId:this.workspace,revision:String(remote.revision),inFlight:null,pending:null};await this.persist();this.enabled=true;this.update('connected','Dados carregados do PostgreSQL');return remote.project;
  }
  async preserveRecovery(project){
    const record={id:crypto.randomUUID(),at:new Date().toISOString(),project:clone(project),sync:clone(this.state)};
    if(this.local.saveRecovery)await this.local.saveRecovery(record);else await this.local.archive(project);
  }
  async acceptRemote(remote,merged=remote.project,workspace=this.workspace){
    validateProject(merged);const templates=await (await this.request('/api/templates',{},workspace)).json();for(const row of templates.templates)this.knownTemplates.add(row.hash);
    const state={userId:this.serverUserId||this.state.userId,rootWorkspaceId:this.rootWorkspace,workspaceId:workspace,revision:String(remote.revision),inFlight:null,pending:null};
    await this.local.savePending(merged,state);this.workspace=workspace;this.state=state;this.enabled=true;this.update('connected','Salvo no PostgreSQL');
    if(!sameDocument(merged,remote.project))await this.save(merged);return merged;
  }
  async previewRecovery(){
    if(this.draining)await this.draining;
    const local=await this.local.loadProject();let workspace=this.workspace,remote=await (await this.request('/api/workspace',{},workspace)).json();
    if(!remote.project&&this.rootWorkspace&&workspace!==this.rootWorkspace){workspace=this.rootWorkspace;remote=await (await this.request('/api/workspace',{},workspace)).json();}
    if(!remote.project)throw Error('Não há uma medição no banco para comparar. A cópia local e a fila foram preservadas.');
    const sameIdentity=!this.state.userId||!this.serverUserId||this.state.userId===this.serverUserId,summary=recoverySummary(local,remote.project);if(!sameIdentity)summary.sameContext=false;
    return {local,remote,workspace,summary,sameIdentity};
  }
  async recoverFromDatabase(preview){
    if(this.draining)await this.draining;
    const local=await this.local.loadProject(),remote=await (await this.request('/api/workspace',{},preview.workspace)).json();
    if(!sameDocument(local,preview.local)||String(remote.revision)!==String(preview.remote.revision)||!sameDocument(remote.project,preview.remote.project))throw Error('Uma das versões mudou. Confira a sincronização novamente antes de aplicar.');
    await this.preserveRecovery(local);return this.acceptRemote(remote,preview.sameIdentity?mergeRecoveryDrafts(remote.project,local):remote.project,preview.workspace);
  }
  async listMeasurements(contract){
    if(!this.enabled)return (await this.local.listMeasurements()).filter(r=>r.contract.trim()===contract.trim());
    return (await (await this.request('/api/measurements?contract='+encodeURIComponent(contract))).json()).measurements;
  }
  async requireSaved(){
    if(!this.enabled)return;
    if(this.status.mode==='conflict')throw Error('Resolva o conflito com o banco antes de trocar de medição.');
    if(!await this.flush()||this.state.pending||this.state.inFlight)throw Error('Aguarde a gravação no PostgreSQL antes de trocar de medição. Seus lançamentos estão preservados.');
  }
  async saveNewMeasurement(project){
    validateProject(project);await this.requireSaved();
    if(!this.enabled){if(await this.local.loadMeasurement(project.id))throw Error('Esta medição já existe. Abra-a pelo seletor.');await this.local.saveMeasurement(project);return;}
    for(const sha of Object.values(project.templateRefs||{}))if(!this.knownTemplates.has(sha)){const record=await this.local.loadTemplate('hash:'+sha);if(!record)throw Error('Cadastre novamente o modelo contratual antes de criar outra medição.');await this.uploadTemplate(record);}
    await this.request('/api/workspace',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({project,expectedRevision:'0',writeId:crypto.randomUUID()})},project.id);
  }
  async openMeasurement(id){
    await this.requireSaved();
    if(!this.enabled){const next=await this.local.loadMeasurement(id);if(!next)throw Error('Medição não encontrada neste navegador.');validateProject(next);await this.local.saveProject(next);return next;}
    const remote=await (await this.request('/api/workspace',{},id)).json();if(!remote.project)throw Error('Medição não encontrada no PostgreSQL.');
    validateProject(remote.project);
    const state={userId:this.serverUserId||this.state.userId,rootWorkspaceId:this.rootWorkspace,workspaceId:id,revision:String(remote.revision),inFlight:null,pending:null};
    await this.local.savePending(remote.project,state);this.state=state;this.workspace=id;this.update('connected','Salvo no PostgreSQL');return remote.project;
  }
  async loadTemplate(id){
    const local=await this.local.loadTemplate(id);if(local)return local;
    if(!this.enabled)return null;
    const response=await this.request('/api/templates/'+encodeURIComponent(id)).catch(error=>{if(error.status===404)return null;throw error;});if(!response)return null;
    const record={...JSON.parse(decodeURIComponent(response.headers.get('X-BMM-Template'))),bytes:new Uint8Array(await response.arrayBuffer())};await this.local.saveTemplate(record);return record;
  }
  async listTemplates(){
    const rows=new Map((await this.local.listTemplates()).map(r=>[r.id,r]));
    if(this.enabled)try{const result=await (await this.request('/api/templates')).json();for(const r of result.templates){rows.set(r.id,r);this.knownTemplates.add(r.hash);}}catch{}
    return [...rows.values()];
  }
}
