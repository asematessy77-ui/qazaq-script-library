import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { PDFDocument } from 'pdf-lib';

// Отдельная база и каталоги. Имя базы проверяем: тест стирает её содержимое.
const url = process.env.TEST_DATABASE_URL ?? 'postgres://qsl:qsl@localhost/qsl_test';
assert.match(new URL(url).pathname, /_test$/);
const tmp = await mkdtemp(path.join(tmpdir(), 'qsl-'));
const base = 'http://localhost:3999';
Object.assign(process.env, { DATABASE_URL: url, PORT: '3999', BASE_URL: base, STORAGE_DIR: path.join(tmp, 'files'), MAIL_DIR: path.join(tmp, 'mail'), SMTP_URL: '', MODERATION_EMAIL: 'mod-team@example.com', NODE_ENV: 'test' });

const { pool, one, many } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { hashPassword } = await import('../src/auth.ts');
const app = await (await import('../src/app.ts')).buildApp();

class Browser {
  cookies = new Map<string, string>();
  async go(method: string, url: string, body?: Record<string, string | string[]> | FormData, origin = base) {
    const form = body instanceof FormData ? body : new URLSearchParams(Object.entries(body ?? {}).flatMap(([k, v]) => [v].flat().map((x) => [k, x])));
    const res = await fetch(url.startsWith('http') ? url : base + url, {
      method, redirect: 'manual', ...(method === 'POST' ? { body: form } : {}),
      headers: { cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), ...(method === 'POST' ? { origin } : {}) },
    });
    for (const c of res.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(c)!; if (v) this.cookies.set(k!, v); else this.cookies.delete(k!); }
    return { status: res.status, location: res.headers.get('location') ?? '', headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
  }
  async get(url: string) { const r = await this.go('GET', url); return { ...r, text: r.bytes.toString() }; }
  async post(url: string, body: Record<string, string | string[]> | FormData = {}, origin?: string) { const r = await this.go('POST', url, body, origin); return { ...r, text: r.bytes.toString() }; }
}

const lastMail = async (to: string) => {
  const files = (await readdir(config.mailDir)).filter((f) => f.includes(to)).sort();
  return files.length ? readFile(path.join(config.mailDir, files.at(-1)!), 'utf8') : '';
};
const link = (mail: string) => /https?:\/\/\S+/.exec(mail)![0];
const password = 'очень-длинный пароль';
const profile = { first_name: 'Айгүл', last_name: 'Тестова', account_type: 'reader', occupation: 'student', phone: '+7 700 000 00 01', city: 'Алматы' };

async function signUp(email: string) {
  const b = new Browser();
  assert.equal((await b.post('/ru/register', { ...profile, email, password, consent_data: '1', consent_terms: '1' })).status, 200);
  const u = new URL(link(await lastMail(email)));
  assert.equal((await b.post('/ru/verify', { token: u.searchParams.get('token')! })).status, 303);
  assert.equal((await b.post('/ru/login', { email, password })).status, 303);
  return b;
}
async function staff(email: string, role: string) {
  await pool.query(`insert into users (email, password_hash, first_name, last_name, occupation, account_type, role, email_verified_at) values ($1,$2,'Штат',$3,'other','reader',$3,now())`, [email, await hashPassword(password), role]);
  const b = new Browser();
  assert.equal((await b.post('/ru/login', { email, password })).status, 303);
  return b;
}
async function pdf(pages = 3) { const d = await PDFDocument.create(); for (let i = 0; i < pages; i++) d.addPage(); return Buffer.from(await d.save()); }
const film = { title_kk: 'Қыз туралы ән', title_ru: 'Песня о девушке', film_year: '2020', director: 'Р. Режиссёров', film_url: 'https://example.com/film', format: 'feature', language: 'kk', genres: ['drama', 'romance'], authors: 'Айгүл Тестова', logline: 'Логлайн <script>alert(1)</script>', rights_basis: 'sole_author', declare: '1' };
function submission(over: Record<string, string | string[]> = {}, files: Record<string, [Buffer, string]> = {}) {
  const f = new FormData();
  for (const [k, v] of Object.entries({ ...film, ...over })) for (const x of [v].flat()) f.append(k, x);
  for (const [k, [data, name]] of Object.entries(files)) f.append(k, new Blob([new Uint8Array(data)]), name);
  return f;
}

before(async () => {
  await pool.query('drop schema public cascade; create schema public');
  for (const f of (await readdir(path.join(config.root, 'migrations'))).sort()) await pool.query(await readFile(path.join(config.root, 'migrations', f), 'utf8'));
  await app.listen({ port: 3999 });
});
after(async () => { await app.close(); await pool.end(); });

test('публичные страницы открываются на трёх языках', async () => {
  const b = new Browser();
  assert.match((await b.get('/')).location, /^\/(kk|ru|en)$/);
  for (const l of ['kk', 'ru', 'en']) for (const p of ['', '/library', '/about', '/terms', '/privacy', '/login', '/register', '/forgot', '/submit']) {
    const r = await b.get(`/${l}${p}`);
    assert.equal(r.status, 200, l + p);
    assert.match(r.text, new RegExp(`<html lang="${l}">`));
  }
  assert.equal((await b.get('/ru/nope')).status, 404);
  assert.equal((await b.get('/de')).status, 404);
});

test('регистрация требует согласий и не выдаёт занятые адреса', async () => {
  const b = new Browser();
  const bad = await b.post('/ru/register', { ...profile, email: 'x@example.com', password });
  assert.equal(bad.status, 422);
  assert.equal(await one(`select 1 from users where email = 'x@example.com'`), undefined);
  const data = { ...profile, email: 'Dup@Example.com', password, consent_data: '1', consent_terms: '1' };
  const first = await b.post('/ru/register', data), second = await b.post('/ru/register', data);
  assert.equal(first.status, second.status);
  assert.equal(first.text, second.text);
  assert.match(await lastMail('dup@example.com'), /уже есть аккаунт/);
  assert.equal((await many(`select kind from consents c join users u on u.id = c.user_id where email = 'dup@example.com'`)).length, 2);
});

test('при регистрации выбирают: читатель или сценарист', async () => {
  const b = new Browser(), base = { ...profile, password, consent_data: '1', consent_terms: '1' };
  assert.match((await b.get('/kk/register')).text, /Оқырман[\s\S]*Сценарист/);
  for (const account_type of ['', 'admin']) assert.equal((await b.post('/ru/register', { ...base, account_type, email: 'type@example.com' })).status, 422);
  assert.equal((await b.post('/ru/register', { ...base, occupation: '', email: 'type@example.com' })).status, 422, 'читатель указывает занятие');
  await b.post('/ru/register', { ...base, account_type: 'writer', occupation: '', email: 'writer@example.com' });
  const u = (await one(`select account_type, occupation, role from users where email = 'writer@example.com'`))!;
  assert.deepEqual([u.account_type, u.occupation, u.role], ['writer', 'screenwriter', 'user']);
  assert.match(decodeURIComponent(await lastMail('writer@example.com')), /next=\/ru\/submit/);
  const reader = await signUp('plain@example.com');
  assert.doesNotMatch((await reader.get('/ru/account')).text, /Мои заявки/);
  await reader.post('/ru/account', { ...profile, account_type: 'writer' });
  assert.match((await reader.get('/ru/account')).text, /Мои заявки/);
});

test('чужой Origin, внешний next и закрытые разделы отклоняются', async () => {
  const b = new Browser();
  assert.equal((await b.post('/ru/login', { email: 'a@b.kz', password }, 'https://evil.example')).status, 403);
  const user = await signUp('next@example.com');
  await user.post('/ru/logout');
  for (const next of ['https://evil.example', '//evil.example', '/ru//evil.example', '/ru/\\evil']) {
    const r = await user.post('/ru/login', { email: 'next@example.com', password, next });
    assert.equal(r.location, '/ru/account', next);
  }
  for (const p of ['', '/submissions', '/scripts', '/users', '/downloads', '/export', '/log']) assert.equal((await user.get(`/ru/admin${p}`)).status, 403, p);
  assert.equal((await user.post('/ru/admin/export/users.csv')).status, 403);
  assert.equal((await b.get('/ru/admin')).status, 303);
});

test('сброс пароля работает один раз и закрывает прежние входы', async () => {
  const b = await signUp('reset@example.com');
  await new Browser().post('/ru/forgot', { email: 'reset@example.com' });
  await new Promise((r) => setTimeout(r, 100));
  const token = new URL(link(await lastMail('reset@example.com'))).searchParams.get('token')!;
  const fresh = new Browser();
  assert.match((await fresh.post('/ru/reset', { token, password: 'новый пароль 123' })).location, /ok=password/);
  assert.equal((await fresh.post('/ru/reset', { token, password: 'новый пароль 456' })).status, 410);
  assert.equal((await b.get('/ru/account')).status, 303);
  assert.equal((await fresh.post('/ru/login', { email: 'reset@example.com', password })).status, 401);
  assert.equal((await fresh.post('/ru/login', { email: 'reset@example.com', password: 'новый пароль 123' })).status, 303);
});

test('подбор пароля ограничен', async () => {
  const b = new Browser();
  let status = 0;
  for (let i = 0; i < 11; i++) status = (await b.post('/ru/login', { email: 'brute@example.com', password: 'неверный пароль' })).status;
  assert.equal(status, 429);
});

test('полный путь: заявка, модерация, публикация, скачивание, экспорт, отзыв, удаление', async () => {
  const author = await signUp('author@example.com'), moderator = await staff('mod@example.com', 'moderator'), admin = await staff('admin@example.com', 'admin');
  const script = await pdf(7);

  // Проверки формы
  assert.equal((await author.post('/ru/submit', submission({}, { script_file: [Buffer.from('не pdf'), 'a.pdf'] }))).status, 422);
  assert.equal((await author.post('/ru/submit', submission({ film_year: '2099' }, { script_file: [script, 'a.pdf'] }))).status, 422);
  assert.equal((await author.post('/ru/submit', submission({ rights_basis: 'co_authors' }, { script_file: [script, 'a.pdf'] }))).status, 422);
  assert.equal((await author.post('/ru/submit', submission({}, { script_file: [Buffer.alloc(26 * 1024 * 1024), 'big.pdf'] }))).status, 413);
  assert.equal((await one('select count(*) as n from submissions'))!.n, 0);

  const sent = await author.post('/ru/submit', submission({}, { script_file: [script, 'сценарий.pdf'] }));
  assert.equal(sent.status, 303);
  const s = (await one('select * from submissions'))!;
  assert.equal(s.status, 'new');
  assert.match((await author.get(sent.location)).text, /На модерации/);
  assert.match(await lastMail('mod-team@example.com'), /Песня о девушке/);

  const adminUrl = `/ru/admin/submissions/${s.id}`;
  const page = await moderator.get(adminUrl);
  assert.equal(page.status, 200);
  assert.ok(!page.text.includes('author@example.com') && !page.text.includes('700 000 00 01'), 'модератор не видит контакты');
  assert.ok(!page.text.includes('<script>alert'), 'текст экранирован');
  assert.deepEqual((await moderator.go('GET', `${adminUrl}/file/script`)).bytes, script);
  assert.equal((await author.get(`${adminUrl}/file/script`)).status, 403);
  for (const p of ['/users', '/downloads', '/export', '/log']) assert.equal((await moderator.get(`/ru/admin${p}`)).status, 403);

  // Нельзя перескочить проверку
  const status = (from: string, to: string, extra = {}) => moderator.post(`${adminUrl}/status`, { from, to, ...extra });
  assert.match((await status('new', 'published')).location, /err=transition/);
  assert.equal((await status('new', 'needs_info')).status, 422);
  assert.match((await status('new', 'needs_info', { comment: 'Пришлите договор' })).location, /ok=saved/);
  assert.match(await lastMail('author@example.com'), /Пришлите договор/);

  // Автор отвечает и меняет файл
  const second = await pdf(9);
  const answer = await author.post(`/ru/account/submissions/${s.id}/edit`, submission({ answer: 'Приложил', rights_basis: 'co_authors' }, { script_file: [second, 'v2.pdf'], rights_file: [await pdf(1), 'договор.pdf'] }));
  assert.match(answer.location, /ok=submitted/);
  assert.equal((await one('select count(*) as n from files'))!.n, 2, 'старый файл удалён');

  assert.equal((await status('review', 'approved', { checked_release: '1' })).status, 422);
  await assert.rejects(pool.query(`update submissions set status = 'approved' where id = $1`, [s.id]), /check constraint/);
  assert.match((await status('review', 'approved', { checked_release: '1', checked_rights: '1', rights_note: 'Договор №5' })).location, /ok=saved/);
  assert.equal((await one('select count(*) as n from scripts'))!.n, 0);
  assert.match((await status('approved', 'published')).location, /ok=saved/);
  assert.match((await status('approved', 'published')).location, /err=transition/, 'повтор не создаёт дубль');

  // Поиск без казахской раскладки
  const guest = new Browser(), slug = (await one('select slug from scripts'))!.slug;
  for (const q of ['кыз', 'ҚЫЗ', 'айгул', 'песня режиссёров']) assert.ok((await guest.get(`/ru/library?q=${encodeURIComponent(q)}`)).text.includes(slug), q);
  assert.ok(!(await guest.get('/ru/library?q=%25')).text.includes(slug));
  assert.ok((await guest.get('/ru/library?genre=drama&format=feature&language=kk&from=2020&to=2020&sort=popular')).text.includes(slug));
  assert.ok(!(await guest.get('/ru/library?genre=horror')).text.includes(slug));

  // Скачивание
  const dl = `/ru/scripts/${slug}/download`;
  assert.match((await guest.post(dl)).location, /\/ru\/login\?next=/);
  const reader = new Browser();
  await reader.post('/kk/register', { ...profile, first_name: '=1+1', email: 'reader@example.com', password, consent_data: '1', consent_terms: '1' });
  await reader.post('/ru/login', { email: 'reader@example.com', password });
  assert.match((await reader.post(dl)).location, /check-mail/);
  assert.equal((await one('select count(*) as n from downloads'))!.n, 0);
  await reader.post('/kk/verify', { token: new URL(link(await lastMail('reader@example.com'))).searchParams.get('token')! });
  const file = await reader.go('POST', dl);
  assert.equal(file.headers.get('content-type'), 'application/pdf');
  assert.deepEqual(file.bytes, second);
  assert.match((await reader.get('/ru/account')).text, /Песня о девушке/);
  assert.match((await admin.get('/ru/admin/downloads')).text, /reader@example\.com/);

  // Экспорт
  for (const k of ['users', 'downloads', 'scripts', 'submissions']) {
    assert.equal((await admin.go('POST', `/ru/admin/export/${k}.xlsx`)).bytes.subarray(0, 2).toString(), 'PK');
    assert.equal((await admin.post(`/ru/admin/export/${k}.csv`)).status, 200);
  }
  const csv = (await admin.post('/ru/admin/export/users.csv')).text;
  assert.ok(csv.includes(`;'=1+1;`) && !csv.includes('scrypt') && !/password/i.test(csv));
  assert.equal((await one(`select count(*) as n from audit_log where action = 'export'`))!.n, 9);

  // Чужая заявка недоступна
  assert.equal((await reader.get(`/ru/account/submissions/${s.id}`)).status, 404);
  assert.equal((await reader.post(`/ru/account/submissions/${s.id}/withdraw`)).status, 404);

  // Правка и снятие с публикации через редактор
  const id = (await one('select id from scripts'))!.id;
  const edit = await moderator.post(`/ru/admin/scripts/${id}`, submission({ title_en: 'A Song', rights_note: 'Договор №5', excerpt: 'ИНТ. ДОМ' }));
  assert.match(edit.location, /ok=saved/);
  assert.match((await guest.get(`/en/scripts/${slug}`)).text, /A Song/);
  assert.equal((await one('select count(*) as n from authors'))!.n, 1);
  await moderator.post(`/ru/admin/scripts/${id}/publish`);
  assert.equal((await guest.get(`/ru/scripts/${slug}`)).status, 404);
  assert.equal((await one('select status from submissions'))!.status, 'approved');
  await status('approved', 'review');
  assert.match((await moderator.post(`/ru/admin/scripts/${id}/publish`, { publish: '1' })).location, /err=transition/);
  await status('review', 'approved', { checked_release: '1', checked_rights: '1', rights_note: 'Проверено снова' });
  await moderator.post(`/ru/admin/scripts/${id}/publish`, { publish: '1' });
  assert.equal((await guest.get(`/ru/scripts/${slug}`)).status, 200);

  // Блокировка сразу закрывает вход
  const readerId = (await one(`select id from users where email = 'reader@example.com'`))!.id;
  await admin.post(`/ru/admin/users/${readerId}/block`, { block: '1' });
  assert.equal((await reader.get('/ru/account')).status, 303);

  // Отзыв
  assert.match((await author.post(`/ru/account/submissions/${s.id}/withdraw`)).location, /ok=withdrawn/);
  assert.equal((await guest.get(`/ru/scripts/${slug}`)).status, 404);
  assert.match((await status('approved', 'published')).location, /err=transition/);

  // Удаление аккаунта стирает данные и файлы, история скачиваний остаётся
  const mine = JSON.parse((await author.get('/ru/account/data')).text);
  assert.equal(mine.submissions.length, 1);
  assert.equal((await author.post('/ru/account/delete', { password: 'не тот пароль' })).status, 422);
  assert.match((await author.post('/ru/account/delete', { password })).location, /ok=deleted/);
  assert.equal(await one(`select 1 from users where email = 'author@example.com'`), undefined);
  assert.deepEqual([(await one('select count(*) as n from submissions'))!.n, (await one('select count(*) as n from files'))!.n, (await one('select count(*) as n from authors'))!.n], [0, 0, 0]);
  const left = (await readdir(config.storageDir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
  assert.equal(left.length, 0);
  assert.equal((await one('select count(*) as n from downloads'))!.n, 1);

  // Последний администратор
  assert.equal((await admin.post('/ru/account/delete', { password })).status, 409);
  const adminId = (await one(`select id from users where email = 'admin@example.com'`))!.id;
  assert.match((await admin.post(`/ru/admin/users/${adminId}`, { role: 'user' })).location, /err=lastadmin/);
  assert.equal((await one('select role from users where id = $1', [adminId]))!.role, 'admin');
});

test('администратор добавляет сценарий сам, но без записи о правах не может', async () => {
  const admin = new Browser();
  await admin.post('/ru/login', { email: 'admin@example.com', password });
  const file = { script_file: [await pdf(2), 'x.pdf'] as [Buffer, string] };
  assert.equal((await admin.post('/ru/admin/scripts/new', submission({}, file))).status, 422);
  const r = await admin.post('/ru/admin/scripts/new', submission({ rights_note: 'Письмо студии' }, file));
  assert.equal(r.status, 303);
  const id = /scripts\/([0-9a-f-]+)/.exec(r.location)![1];
  assert.equal((await one('select published_at from scripts where id = $1', [id]))!.published_at, null);
  assert.match((await admin.post(`/ru/admin/scripts/${id}/publish`, { publish: '1' })).location, /ok=saved/);
  for (const p of ['', '/submissions?status=all', '/scripts', '/scripts/new', `/scripts/${id}`, '/authors', '/users', '/export', '/log']) for (const l of ['kk', 'ru', 'en']) assert.equal((await admin.get(`/${l}/admin${p}`)).status, 200, l + p);
});
