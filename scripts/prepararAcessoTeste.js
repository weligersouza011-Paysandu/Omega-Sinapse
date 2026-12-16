'use strict';
require('dotenv').config();
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');
const prisma = require('../src/config/prisma');

async function main() {
  const url = new URL(process.env.DATABASE_URL);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !/teste|test/i.test(url.pathname)) throw Error('Este script exige um banco LOCAL de testes.');
  const file = path.resolve(__dirname, '../.local/acesso-teste.json');
  let access;
  try { access = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; access = { email: 'admin.teste@omega.local', senha: randomBytes(16).toString('base64url'), url: 'http://localhost:3000/medicao' }; }
  const existing = await prisma.usuario.findUnique({ where: { email: access.email } });
  if (!existing) await prisma.usuario.create({ data: { nome: 'Administrador local de testes', matricula: 'TESTE-BM', email: access.email, senha_hash: await bcrypt.hash(access.senha, 10), perfil: 'ADMIN' } });
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(access, null, 2));
  console.log('Acesso local preparado. Credenciais em .local/acesso-teste.json.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
