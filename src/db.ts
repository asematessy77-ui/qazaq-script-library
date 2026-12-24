import pg from 'pg';
import { config } from './config.ts';

pg.types.setTypeParser(20, Number); // bigint: счётчики и размеры файлов

export const pool = new pg.Pool({ connectionString: config.databaseUrl });
pool.on('error', (e) => console.error('PostgreSQL:', e.message));

export type Row = Record<string, any>;
export type Db = Pick<pg.PoolClient, 'query'>;

export async function many(sql: string, params: unknown[] = [], db: Db = pool): Promise<Row[]> {
  return (await db.query(sql, params)).rows;
}

export async function one(sql: string, params: unknown[] = [], db: Db = pool): Promise<Row | undefined> {
  return (await many(sql, params, db))[0];
}

export async function tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
}

export async function audit(db: Db, actorId: string, action: string, entity = '', details = '') {
  await db.query('insert into audit_log (actor_id, action, entity, details) values ($1,$2,$3,$4)', [actorId, action, entity, details]);
}
