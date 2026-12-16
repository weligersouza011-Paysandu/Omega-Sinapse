import {createHash} from 'node:crypto';
import {D,validateProject} from '../client/core.mjs';
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const fail=(message,status)=>Object.assign(Error(message),{status});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const validId=id=>typeof id==='string'&&id.length>0&&id.length<=120&&!/[\u0000-\u001f]/.test(id);
async function body(request,limit){
  if(Number(request.headers.get('content-length'))>limit)throw fail('Arquivo maior que o limite do servidor.',413);
  const chunks=[],reader=request.body?.getReader();let size=0;
  if(reader)while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>limit){await reader.cancel();throw fail('Arquivo maior que o limite do servidor.',413);}chunks.push(part.value);}
  return Buffer.concat(chunks,size);
}
function validate(p){
  validateProject(p);
  if(!validId(p.id)||!p.previousQuantities||typeof p.previousQuantities!=='object'||Array.isArray(p.previousQuantities))throw fail('Projeto inválido.',400);
  for(const key of ['contractValue','previousAmount'])if(!D(p.settings[key]).isFinite()||D(p.settings[key]).abs().gt('1e15'))throw fail('Valor contratual ou histórico inválido.',400);
  for(const key of ['start','end'])if(p.settings[key]&&!/^\d{4}-\d{2}-\d{2}$/.test(p.settings[key]))throw fail('Período inválido.',400);
  const ids=new Set(p.items.map(i=>i.id));for(const [id,q] of Object.entries(p.previousQuantities))if(!ids.has(id)||!D(q).isFinite()||D(q).abs().gt('1e12'))throw fail('Quantidade anterior inválida.',400);
  for(const s of p.ss)if(!validId(s.id)||!Number.isSafeInteger(s.revision)||s.revision<1||typeof s.included!=='boolean'||typeof s.approved!=='boolean')throw fail('Cadastro de SS inválido.',400);
  for(const [slot,sha] of Object.entries(p.templateRefs))if(!validId(slot)||!/^([a-f0-9]{64})$/.test(sha))throw fail('Referência de modelo inválida.',400);
}
export function createApi({database,userId,workspaceId='omega-medicoes'}){
  return async request=>{
    const url=new URL(request.url),path=url.pathname,workspace=url.searchParams.get('workspace')||workspaceId;
    try{
      if(!userId)throw fail('Acesso não autenticado.',401);
      if(!validId(workspace))throw fail('Identificação do ambiente inválida.',400);
      if(!['GET','PUT'].includes(request.method))throw fail('Método não permitido.',405);
      if(request.method==='PUT'){
        const origin=request.headers.get('origin');
        if(origin&&origin!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'||request.headers.get('x-bmm-request')!=='1')throw fail('Origem da gravação não autorizada.',403);
      }
      if(path==='/api/storage/status'&&request.method==='GET'){
        if(!database)return json({configured:false,mode:'local'});
        const checked=await database.query("SELECT version FROM bmm.schema_migrations WHERE version IN ('001_bmm','002_document_order')");
        if(checked.rows.length!==2)throw fail('Schema pendente. Aplique as migrações do PostgreSQL.',503);
        return json({configured:true,mode:'postgres',userId,workspaceId});
      }
      if(!database)throw fail('Banco de dados não configurado. Os dados continuam no navegador.',503);
      if(path==='/api/measurements'&&request.method==='GET'){
        const contract=url.searchParams.get('contract');if(contract===null||contract.length>120)throw fail('Contrato inválido.',400);
        const {rows}=await database.query(`SELECT w.workspace_id AS id, w.document#>>'{settings,contract}' AS contract,
          w.document#>>'{settings,measurement}' AS measurement, w.document#>>'{settings,start}' AS start, w.document#>>'{settings,end}' AS end,
          coalesce((SELECT sum(v.amount) FROM bmm.current_item_values v JOIN bmm.service_orders s USING(owner_id,workspace_id,ss_id)
            WHERE v.owner_id=w.owner_id AND v.workspace_id=w.workspace_id AND s.included),0)::text AS total
          FROM bmm.workspaces w WHERE w.owner_id=$1 AND btrim(w.document#>>'{settings,contract}')=btrim($2)`,[userId,contract]);
        return json({measurements:rows});
      }
      if(path==='/api/workspace'){
        if(request.method==='GET'){
          const {rows}=await database.query('SELECT coalesce(document_text::json,document::json) AS document, revision::text AS revision, updated_at FROM bmm.workspaces WHERE owner_id=$1 AND workspace_id=$2',[userId,workspace]);
          return json(rows.length?{project:rows[0].document,revision:rows[0].revision,updatedAt:rows[0].updated_at}:{project:null,revision:'0'});
        }
        let payload;try{payload=JSON.parse((await body(request,48*1024*1024)).toString('utf8'));}catch(error){if(error.status)throw error;throw fail('Conteúdo JSON inválido.',400);}
        const {project,expectedRevision,writeId}=payload;
        if(!/^[0-9]{1,16}$/.test(String(expectedRevision))||!/^[a-f0-9-]{36}$/i.test(writeId||'')||project?.id!==workspace)throw fail('Revisão ou identificação da gravação inválida.',400);
        try{validate(project);}catch(error){throw fail(error.status?error.message:'Dados da medição inválidos. Confira o backup e os itens.',400);}
        const document=JSON.stringify(project),{rows}=await database.query('SELECT bmm.save_workspace($1,$2,$3::bigint,$4::uuid,$5,$6::text)::text AS revision',[userId,workspace,String(expectedRevision),writeId,hash(document),document]);
        return json({revision:rows[0].revision,saved:true});
      }
      if(path==='/api/templates'&&request.method==='GET'){
        const {rows}=await database.query(`SELECT 'hash:'||sha256 AS id, kind, file_name AS "fileName", sha256 AS hash, profile, created_at AS at FROM bmm.template_files WHERE owner_id=$1
          UNION ALL SELECT t.slot AS id, f.kind, f.file_name AS "fileName", f.sha256 AS hash, f.profile, f.created_at AS at FROM bmm.workspace_templates t JOIN bmm.template_files f USING(owner_id,sha256) WHERE t.owner_id=$1 AND t.workspace_id=$2`,[userId,workspace]);
        return json({templates:rows});
      }
      if(path.startsWith('/api/templates/')){
        const id=decodeURIComponent(path.slice('/api/templates/'.length));if(!validId(id))throw fail('Modelo inválido.',400);
        if(request.method==='GET'){
          const {rows}=id.startsWith('hash:')?await database.query('SELECT file_name, kind, sha256, profile, bytes, created_at FROM bmm.template_files WHERE owner_id=$1 AND sha256=$2',[userId,id.slice(5)]):await database.query('SELECT f.file_name, f.kind, f.sha256, f.profile, f.bytes, f.created_at FROM bmm.workspace_templates t JOIN bmm.template_files f USING(owner_id,sha256) WHERE t.owner_id=$1 AND t.workspace_id=$2 AND t.slot=$3',[userId,workspace,id]);
          if(!rows.length)return json({template:null},404);const r=rows[0];
          return new Response(r.bytes,{headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-BMM-Template':encodeURIComponent(JSON.stringify({id,fileName:r.file_name,kind:r.kind,hash:r.sha256,profile:r.profile,at:r.created_at}))}});
        }
        if(!/^[a-f0-9]{64}$/.test(id))throw fail('Hash do modelo inválido.',400);
        let meta;try{meta=JSON.parse(decodeURIComponent(request.headers.get('x-bmm-template')||''));}catch{throw fail('Identificação do modelo inválida.',400);}
        if(!['ss','general'].includes(meta.kind)||typeof meta.fileName!=='string'||meta.fileName.length>500||!meta.profile||typeof meta.profile!=='object'||JSON.stringify(meta.profile).length>10000)throw fail('Identificação do modelo inválida.',400);
        const bytes=await body(request,30*1024*1024);if(bytes.length<4||bytes[0]!==80||bytes[1]!==75||hash(bytes)!==id)throw fail('O arquivo não corresponde ao SHA-256 informado.',400);
        await database.query('INSERT INTO bmm.template_files(owner_id,sha256,file_name,kind,bytes,profile) VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT(owner_id,sha256) DO NOTHING',[userId,id,meta.fileName,meta.kind,bytes,JSON.stringify(meta.profile)]);
        return json({saved:true,hash:id});
      }
      return json({error:'Rota não encontrada.'},404);
    }catch(error){
      if(error.status)return json({error:error.message},error.status);
      if(error.code==='40001')return json({error:'Existe uma versão mais recente no banco. Seus dados locais foram preservados. Recarregue os dados do banco ou exporte o backup antes de substituir.',code:'revision_conflict'},409);
      if(error.code==='23503')return json({error:'Falta um modelo ou item referenciado. Envie os modelos antes de salvar a medição.',code:'missing_reference'},422);
      if(['22023','23514','22P02','22007'].includes(error.code))return json({error:'Dados inválidos ou tentativa de alterar um fechamento preservado.'},422);
      console.error('API PostgreSQL: '+(error.code||'indisponível'));
      return json({error:'Banco de dados indisponível. Os dados deste navegador foram preservados.'},503);
    }
  };
}
