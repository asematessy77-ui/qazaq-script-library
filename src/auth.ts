import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { type Db, one, pool, type Row } from './db.ts';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

const N = 2 ** 16, R = 8, P = 1;
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((ok, fail) =>
    scrypt(password.normalize('NFKC'), salt, 32, { N, r: R, p: P, maxmem: 256 * N * R }, (e, key) => (e ? fail(e) : ok(key))));

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}:${(await derive(password, salt)).toString('base64')}`;
}

/** Для несуществующего пользователя считает столько же, чтобы время ответа не выдавало адреса. */
export async function checkPassword(password: string, stored?: string) {
  const [salt, key] = (stored ?? `${'A'.repeat(22)}==:${'A'.repeat(43)}=`).split(':').map((s) => Buffer.from(s, 'base64'));
  return timingSafeEqual(await derive(password, salt!), key!) && !!stored;
}

export const sessionDays = 30;

export async function createSession(userId: string) {
  const token = newToken();
  await pool.query(`insert into sessions (token_hash, user_id, expires_at) values ($1,$2, now() + $3 * interval '1 day')`, [sha(token), userId, sessionDays]);
  await pool.query('update users set last_login_at = now() where id = $1', [userId]);
  return token;
}

export const sessionUser = (token: string): Promise<Row | undefined> =>
  one(`select u.* from sessions s join users u on u.id = s.user_id
       where s.token_hash = $1 and s.expires_at > now() and u.blocked_at is null`, [sha(token)]);

export const endSession = (token: string) => pool.query('delete from sessions where token_hash = $1', [sha(token)]);

export async function createAuthToken(userId: string, kind: 'verify' | 'reset', db: Db = pool) {
  const token = newToken();
  await db.query('delete from auth_tokens where user_id = $1 and kind = $2', [userId, kind]);
  await db.query(`insert into auth_tokens (token_hash, user_id, kind, expires_at) values ($1,$2,$3, now() + $4 * interval '1 hour')`,
    [sha(token), userId, kind, kind === 'verify' ? 48 : 1]);
  return token;
}

/** Одноразовый: удаляется в той же операции, в которой проверяется. */
export async function useAuthToken(token: string, kind: 'verify' | 'reset', db: Db = pool): Promise<string | undefined> {
  return (await one('delete from auth_tokens where token_hash = $1 and kind = $2 and expires_at > now() returning user_id', [sha(token), kind], db))?.user_id;
}

export const purgeExpired = () => pool.query(`
  with s as (delete from sessions where expires_at < now()) delete from auth_tokens where expires_at < now()`);
