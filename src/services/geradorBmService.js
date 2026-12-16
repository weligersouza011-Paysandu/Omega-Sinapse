'use strict';

const { pathToFileURL } = require('node:url');
const path = require('node:path');
const prisma = require('../config/prisma');
const AppError = require('../errors/AppError');
const contratoService = require('./contratoService');

/** Adapt the existing Prisma pool to the parameterized BMM queries. */
function bancoPrisma(client = prisma) {
  return {
    async query(sql, params = []) {
      try {
        if (/^\s*(SELECT|WITH)\b/i.test(sql) || /\bRETURNING\b/i.test(sql)) {
          const textSql = sql.replaceAll('coalesce(document_text::json,document::json) AS document', 'coalesce(document_text,document::text) AS document');
          const rows = await client.$queryRawUnsafe(textSql, ...params);
          for (const row of rows) if (typeof row.document === 'string') row.document = JSON.parse(row.document);
          return { rows };
        }
        return { rows: [], rowCount: await client.$executeRawUnsafe(sql, ...params) };
      } catch (error) {
        if (error.code === 'P2010' && error.meta?.code) error.code = error.meta.code;
        throw error;
      }
    },
    transaction: action => client.$transaction(tx => action(bancoPrisma(tx)), { timeout: 30000 }),
  };
}

async function contexto(idParam, tacParam, usuario) {
  const contrato = await contratoService.obterContrato(idParam, usuario);
  const tac = Number(tacParam ?? 0);
  if (!Number.isInteger(tac) || tac < 0 || (tac && !contrato.aditivos.some(item => item.id === tac))) {
    throw new AppError(400, 'Selecione o contrato original (TAC0) ou um TAC deste contrato.');
  }
  // Identical codes in different TACs are intentionally never merged.
  const [itens, boletins, registro] = await Promise.all([
    prisma.itemQqp.findMany({ where: { contrato_id: contrato.id, escopo_tac: tac, ativo: true }, orderBy: [{ posicao: 'asc' }, { id: 'asc' }] }),
    prisma.boletimMedicao.findMany({ where: { contrato_id: contrato.id }, select: { numero_bmm: true } }),
    prisma.contrato.findUnique({ where: { id: contrato.id }, select: { qqp_revisao: true } }),
  ]);
  return {
    contrato,
    tac,
    qqpRevisao: registro.qqp_revisao,
    proximaMedicao: String(1 + boletins.reduce((maior, b) => Math.max(maior, Number(b.numero_bmm.match(/\d+/)?.[0] || 0)), 0)),
    itens: itens.map(item => ({
      id: item.codigo, description: item.descricao,
      unit: item.unidade_planilha || ({ HORA: 'h', DIA: 'dia', MES: 'mês', UNIDADE: 'un' }[item.unidade]),
      category: item.categoria_planilha || item.categoria, group: item.grupo || '', subgroup: item.subgrupo || '',
      price: item.preco_unitario.toString(), contractQty: item.quantidade?.toString() || '0', sinapseItemId: item.id,
    })),
  };
}

let modulo;
async function atender(req, res, next) {
  try {
    modulo ||= import(pathToFileURL(path.join(__dirname, '../../modules/gerador-bm/server/sinapse.mjs')).href);
    const { createSinapseApi, ownerForContract } = await modulo;
    const context = await contexto(req.params.id, req.query.tac, req.user);
    const database = bancoPrisma();
    // The FK isolates all documents/models by the Sinapse contract and handles deletion.
    await database.query('INSERT INTO bmm.sinapse_contracts(contrato_id,owner_id) VALUES($1,$2) ON CONFLICT(contrato_id) DO NOTHING', [context.contrato.id, ownerForContract(context.contrato.id)]);
    const latest = await database.query('SELECT workspace_id FROM bmm.workspaces WHERE owner_id=$1 ORDER BY updated_at DESC LIMIT 1', [ownerForContract(context.contrato.id)]);
    context.workspaceId = latest.rows[0]?.workspace_id;
    const headers = new Headers();
    for (const name of ['content-type', 'x-bmm-request', 'x-bmm-template']) {
      if (req.headers[name]) headers.set(name, req.headers[name]);
    }
    // Internal Fetch adapter: JWT and access checks already ran in Express.
    const url = new URL(`http://sinapse.internal/api${req.url}`);
    const request = new Request(url, { method: req.method, headers, ...(!['GET', 'HEAD'].includes(req.method) ? { body: req.body } : {}) });
    const response = await createSinapseApi({ database, context, user: req.user })(request);
    res.status(response.status);
    response.headers.forEach((value, name) => res.set(name, value));
    return res.send(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    if (['42P01', '3F000'].includes(error.code) || error.meta?.code === '42P01') {
      return res.status(503).json({ error: 'A migração do gerador de BM ainda não foi aplicada. Execute npm run prisma:deploy no servidor.' });
    }
    return next(error);
  }
}

module.exports = { atender, contexto, bancoPrisma };
