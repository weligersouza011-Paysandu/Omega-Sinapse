'use strict';

/** Read-only source. Defaults to a preview; never replaces a different destination document. */
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const dotenv = require('dotenv');
const root = path.resolve(__dirname, '..');
const sha = value => createHash('sha256').update(value).digest('hex');

async function migrar({ origem, aplicar = false, criarContratosTeste = false, contratoId = null }) {
  const config = dotenv.parse(await fs.readFile(path.join(root, '.env')));
  const sourceConfig = dotenv.parse(await fs.readFile(path.join(origem, '.env')));
  const targetUrl = new URL(config.DATABASE_URL), sourceUrl = new URL(sourceConfig.DATABASE_URL);
  if (targetUrl.host === sourceUrl.host && targetUrl.pathname === sourceUrl.pathname) throw Error('Origem e destino devem ser bancos diferentes.');
  const localTest = ['127.0.0.1', 'localhost'].includes(targetUrl.hostname) && /teste|test/i.test(targetUrl.pathname);
  if (criarContratosTeste && !localTest) throw Error('A criação automática de contratos só é permitida em banco LOCAL de teste.');
  const source = new PrismaClient({ datasources: { db: { url: sourceConfig.DATABASE_URL } } });
  const target = new PrismaClient({ datasources: { db: { url: config.DATABASE_URL } } });
  try {
    // No writes, migrations or application upgrades are executed against the source.
    const sourceOwner = sourceConfig.LOCAL_USER_ID || 'omega-local';
    const { documents, templates } = await source.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      return {
        documents: await tx.$queryRawUnsafe('SELECT workspace_id,coalesce(document_text,document::text) AS text FROM bmm.workspaces WHERE owner_id=$1 ORDER BY updated_at', sourceOwner),
        templates: await tx.$queryRawUnsafe('SELECT sha256,file_name,kind,bytes,profile FROM bmm.template_files WHERE owner_id=$1', sourceOwner),
      };
    }, { timeout: 60000 });
    const groups = new Map();
    for (const row of documents) {
      const project = JSON.parse(row.text), identifier = project.settings.contract;
      if (!identifier) throw Error('Há uma medição sem contrato na origem. Confira antes da migração.');
      const group = groups.get(identifier) || [];group.push({ ...row, project });groups.set(identifier, group);
    }
    const report = { modo: aplicar ? 'aplicado' : 'simulacao', origem: sourceUrl.pathname.slice(1), destino: targetUrl.pathname.slice(1), contratos: [], verificado: false };
    for (const [identifier, rows] of groups) {
      let contract = contratoId ? await target.contrato.findUnique({ where: { id: Number(contratoId) } }) : await target.contrato.findUnique({ where: { id_vale: identifier } });
      if (contract && contract.id_vale !== identifier) throw Error('O identificador do contrato de destino difere do backup. Nenhum fechamento será reescrito para mudar essa identificação.');
      if (!contract && !criarContratosTeste) throw Error(`Cadastre o contrato ${identifier} no destino ou use --criar-contratos-teste em banco local.`);
      if (!aplicar) { report.contratos.push({ identificador: identifier, medicoes: rows.length, modelos: templates.length, criarCadastroTeste: !contract });continue; }
      const applied = await target.$transaction(async tx => {
        if (!contract) {
          const latest = rows.at(-1).project;
          contract = await tx.contrato.create({ data: { id_vale: identifier, descricao: 'Cópia local do gerador BM para testes', valor_inicial: latest.settings.contractValue || '1', data_inicio: new Date(latest.settings.start || '2026-01-01'), data_fim: new Date(latest.settings.end || '2027-12-31') } });
        }
        const owner = `sinapse-contrato-${contract.id}`;
        await tx.$executeRawUnsafe('INSERT INTO bmm.sinapse_contracts(contrato_id,owner_id) VALUES($1,$2) ON CONFLICT(contrato_id) DO NOTHING', contract.id, owner);
        // Preflight every document before inserting any file or measurement in this contract.
        for (const row of rows) {
          const before = await tx.$queryRawUnsafe('SELECT coalesce(document_text,document::text) AS text FROM bmm.workspaces WHERE owner_id=$1 AND workspace_id=$2', owner, row.workspace_id);
          if (before.length && before[0].text !== row.text) throw Error(`A medição ${row.project.settings.measurement} já tem dados diferentes no destino. Nada será substituído.`);
        }
        for (const model of templates) {
          if (sha(Buffer.from(model.bytes)) !== model.sha256) throw Error('Modelo de origem com SHA-256 divergente.');
          await tx.$executeRawUnsafe('INSERT INTO bmm.template_files(owner_id,sha256,file_name,kind,bytes,profile) VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT(owner_id,sha256) DO NOTHING', owner, model.sha256, model.file_name, model.kind, Buffer.from(model.bytes), JSON.stringify(model.profile));
          const copied = await tx.$queryRawUnsafe('SELECT bytes FROM bmm.template_files WHERE owner_id=$1 AND sha256=$2', owner, model.sha256);
          if (sha(Buffer.from(copied[0].bytes)) !== model.sha256) throw Error('A conferência do modelo no destino encontrou divergência.');
        }
        for (const row of rows) {
          const before = await tx.$queryRawUnsafe('SELECT revision::text AS revision FROM bmm.workspaces WHERE owner_id=$1 AND workspace_id=$2', owner, row.workspace_id);
          if (!before.length) await tx.$queryRawUnsafe('SELECT bmm.save_workspace($1,$2,0::bigint,$3::uuid,$4,$5::text)::text AS revision', owner, row.workspace_id, randomUUID(), sha(row.text), row.text);
          const after = await tx.$queryRawUnsafe('SELECT document_text AS text FROM bmm.workspaces WHERE owner_id=$1 AND workspace_id=$2', owner, row.workspace_id);
          if (sha(after[0].text) !== sha(row.text)) throw Error('A conferência do documento importado encontrou divergência.');
        }
        return { identificador: identifier, contratoId: contract.id, medicoes: rows.length, modelos: templates.length };
      }, { timeout: 120000 });
      report.contratos.push(applied);
    }
    report.verificado = aplicar;
    return report;
  } finally { await source.$disconnect();await target.$disconnect(); }
}

if (require.main === module) {
  const args = process.argv.slice(2), value = name => { const index = args.indexOf(name); return index < 0 ? null : args[index + 1]; };
  const origem = value('--origem');
  if (!origem) { console.error('Uso: node scripts/migrarDadosGeradorBm.js --origem "D:\\...\\bmm-app" [--contrato ID] [--criar-contratos-teste] [--aplicar]');process.exitCode = 1; }
  else migrar({ origem, aplicar: args.includes('--aplicar'), criarContratosTeste: args.includes('--criar-contratos-teste'), contratoId: value('--contrato') }).then(report => console.log(JSON.stringify(report, null, 2))).catch(error => { console.error('Migração interrompida: ' + error.message);process.exitCode = 1; });
}
module.exports = { migrar };
