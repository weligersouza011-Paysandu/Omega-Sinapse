import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
export async function testDatabase(){
  const db=new PGlite();await db.exec('CREATE SCHEMA bmm;CREATE TABLE bmm.schema_migrations(version text PRIMARY KEY)');
  const directory=new URL('../../db/migrations/',import.meta.url);
  for(const file of (await fs.readdir(directory)).filter(n=>n.endsWith('.sql')).sort()){
    await db.exec(await fs.readFile(new URL(file,directory),'utf8'));await db.query('INSERT INTO bmm.schema_migrations(version) VALUES($1)',[file.replace(/\.sql$/,'')]);
  }
  return db;
}
