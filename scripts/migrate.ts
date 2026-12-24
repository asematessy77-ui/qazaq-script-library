import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../src/config.ts';
import { many, pool, tx } from '../src/db.ts';

await pool.query('create table if not exists migrations (name text primary key, applied_at timestamptz not null default now())');
const done = new Set((await many('select name from migrations')).map((r) => r.name));
const dir = path.join(config.root, 'migrations');
for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
  if (done.has(name)) continue;
  const sql = await readFile(path.join(dir, name), 'utf8');
  await tx(async (db) => {
    await db.query(sql);
    await db.query('insert into migrations (name) values ($1)', [name]);
  });
  console.log('Применена миграция', name);
}
await pool.end();
