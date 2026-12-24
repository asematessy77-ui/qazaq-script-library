import { randomBytes } from 'node:crypto';
import { type Db, many, one, pool, type Row } from './db.ts';

/** Сценарий вместе с авторами (в порядке указания) и числом скачиваний. */
export const scriptSelect = `
  select s.*, f.pages, f.size, f.original_name,
    coalesce((select json_agg(a order by sa.position) from script_authors sa join authors a on a.id = sa.author_id where sa.script_id = s.id), '[]') as authors,
    (select count(*) from downloads d where d.script_id = s.id) as downloads
  from scripts s join files f on f.id = s.file_id`;

export type Filters = { q?: string; genre?: string; format?: string; language?: string; from?: number; to?: number; sort?: string };

export async function findScripts(f: Filters, page: number, perPage: number, includeUnpublished = false) {
  const where = [includeUnpublished ? 'true' : 's.published_at is not null'];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replaceAll('?', `$${params.length}`)); };
  for (const word of (f.q ?? '').split(/\s+/).filter(Boolean).slice(0, 8)) add(`s.search like '%' || norm(?) || '%'`, word.replace(/[\\%_]/g, '\\$&'));
  if (f.genre) add('s.genres @> array[?]::text[]', f.genre);
  if (f.format) add('s.format = ?', f.format);
  if (f.language) add('s.language = ?', f.language);
  if (f.from) add('s.film_year >= ?', f.from);
  if (f.to) add('s.film_year <= ?', f.to);
  const order = { popular: 'downloads desc, s.created_at desc', year: 's.film_year desc, s.created_at desc' }[f.sort ?? ''] ?? 's.published_at desc nulls first, s.created_at desc';
  const total: number = (await one(`select count(*) as n from scripts s where ${where.join(' and ')}`, params))!.n;
  const rows = await many(`${scriptSelect} where ${where.join(' and ')} order by ${order}, s.id limit ${perPage} offset ${(page - 1) * perPage}`, params);
  return { rows, total, pages: Math.ceil(total / perPage) };
}

const letters: Record<string, string> = {
  а: 'a', ә: 'a', б: 'b', в: 'v', г: 'g', ғ: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', і: 'i', й: 'i', к: 'k', қ: 'q', л: 'l', м: 'm',
  н: 'n', ң: 'n', о: 'o', ө: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ұ: 'u', ү: 'u', ф: 'f', х: 'h', һ: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'iu', я: 'ia',
};
export function slugify(...parts: (string | number)[]) {
  const s = parts.join(' ').toLowerCase().replace(/[^\x00-\x7f]/g, (c) => letters[c] ?? '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
  return `${s || 'script'}-${randomBytes(3).toString('hex')}`;
}

export const scriptFields = [
  'title_kk', 'title_ru', 'title_en', 'logline_kk', 'logline_ru', 'logline_en', 'synopsis_kk', 'synopsis_ru', 'synopsis_en',
  'excerpt', 'language', 'format', 'genres', 'film_year', 'director', 'studio', 'film_url', 'rights_note',
] as const;

export async function insertScript(db: Db, data: Row, authorsText: string): Promise<string> {
  const cols = [...scriptFields, 'slug', 'file_id', 'submission_id', 'is_demo'];
  const values: Row = { is_demo: false, submission_id: null, ...data, slug: slugify(data.title_en || data.title_kk || data.title_ru, data.film_year) };
  const row = await one(
    `insert into scripts (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')}) returning id`,
    cols.map((c) => (values[c] === undefined ? '' : values[c])), db);
  await setAuthors(db, row!.id, authorsText, values.is_demo);
  return row!.id;
}

/** Привязывает авторов по именам. Демо-авторы и настоящие никогда не смешиваются. */
export async function setAuthors(db: Db, scriptId: string, text: string, isDemo: boolean) {
  const names = [...new Set(text.split(',').map((n) => n.trim().replace(/\s+/g, ' ')).filter(Boolean))].slice(0, 20);
  const ids: string[] = [];
  for (const name of names) {
    const found = await one(
      `select id from authors where is_demo = $2 and $1 in (name_kk, name_ru, name_en) order by created_at limit 1`, [name, isDemo], db)
      ?? await one(`insert into authors (slug, name_ru, is_demo) values ($1,$2,$3) returning id`, [slugify(name), name, isDemo], db);
    if (!ids.includes(found!.id)) ids.push(found!.id);
  }
  const before = await many('delete from script_authors where script_id = $1 returning author_id', [scriptId], db);
  for (const [i, id] of ids.entries()) await db.query('insert into script_authors values ($1,$2,$3)', [scriptId, id, i]);
  // Автор без сценариев и биографии остался бы пустой страницей (обычно это исправленная опечатка).
  await db.query(`delete from authors a where id = any($1::uuid[]) and bio_kk || bio_ru || bio_en = ''
    and not exists (select 1 from script_authors where author_id = a.id)`, [before.map((r) => r.author_id)]);
  await refreshSearch(db, scriptId);
}

export const refreshSearch = (db: Db, scriptId: string) => db.query(`
  update scripts s set search = norm(concat_ws(' ', title_kk, title_ru, title_en, director,
    (select string_agg(concat_ws(' ', a.name_kk, a.name_ru, a.name_en), ' ') from script_authors sa join authors a on a.id = sa.author_id where sa.script_id = s.id)))
  where id = $1`, [scriptId]);

/** Полностью убирает сценарии заявок, а с ними авторов, у которых ничего не осталось. */
export async function deleteScriptsOf(db: Db, submissionIds: string[]) {
  const authors = await many(
    'select distinct sa.author_id from script_authors sa join scripts s on s.id = sa.script_id where s.submission_id = any($1::uuid[])', [submissionIds], db);
  const files = await many('delete from scripts where submission_id = any($1::uuid[]) returning file_id', [submissionIds], db);
  await db.query('delete from authors a where id = any($1::uuid[]) and not exists (select 1 from script_authors where author_id = a.id)', [authors.map((r) => r.author_id)]);
  return files.map((r) => r.file_id as string);
}

/** Публикация и связанная заявка меняются вместе. */
export async function setPublished(db: Db, scriptId: string, published: boolean) {
  await db.query(`update scripts set published_at = ${published ? 'coalesce(published_at, now())' : 'null'} where id = $1`, [scriptId]);
  await db.query('update submissions set status = $2, updated_at = now() where id = (select submission_id from scripts where id = $1)',
    [scriptId, published ? 'published' : 'approved']);
}

export const libraryHasDemo = async () => !!(await one('select 1 from scripts where is_demo and published_at is not null limit 1', [], pool));
