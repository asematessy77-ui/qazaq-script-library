import type { FastifyInstance } from 'fastify';
import { config } from '../config.ts';
import { audit, many, one, pool, type Row, tx } from '../db.ts';
import { buildExport, type ExportKind, exportKinds } from '../export.ts';
import { html, type Html, paragraphs } from '../html.ts';
import { formatDate, isLang, type Key, type Lang, pick, tr } from '../i18n.ts';
import { notify } from '../mail.ts';
import { findScripts, insertScript, refreshSearch, scriptFields, scriptSelect, setAuthors, setPublished } from '../scripts.ts';
import { type CheckedFile, checkFile, openFile, removeStored, saveFile, sweepFiles } from '../storage.ts';
import { attachment, type Errors, Form, HttpError, isTeam, pageNumber, readForm, type Req, send, translator, uuid } from '../web.ts';
import { authorNames, check, errorSummary, field, layout, pager, select, statusBadge, table } from '../views.ts';
import { checkFilm, filmData, filmFields, submissionHistory } from './submit.ts';

const PER_PAGE = 50;

/** Разрешённые переходы статусов. Публикация и снятие идут через setPublished. */
export const transitions: Record<string, string[]> = {
  new: ['review', 'needs_info', 'rejected'],
  review: ['approved', 'needs_info', 'rejected'],
  needs_info: ['review', 'rejected'],
  approved: ['published', 'review'],
  published: ['approved'],
  rejected: ['review'],
};

class LastAdmin extends Error {}

export default async function adminRoutes(app: FastifyInstance) {
  app.addHook('preHandler', async (req, reply) => {
    if (!req.user) return reply.redirect(`/${req.lang}/login?next=${encodeURIComponent(req.url.split('?')[0]!)}`, 303);
    if (!isTeam(req.user)) throw new HttpError(403);
  });

  const adminPage = (req: Req, title: string, body: Html) => {
    const t = translator(req.lang), base = `/${req.lang}/admin`, path = req.url.split('?')[0]!;
    const tabs: [string, Key][] = [['', 'a_overview'], ['/submissions', 'a_submissions'], ['/scripts', 'a_scripts'], ['/authors', 'a_authors'],
      ...(req.user!.role === 'admin' ? [['/users', 'a_users'], ['/downloads', 'a_downloads'], ['/export', 'a_export'], ['/log', 'a_log']] as [string, Key][] : [])];
    return layout(req, html`<nav class="tabs">${tabs.map(([p, k]) => html`<a href="${base}${p}"${(p ? path.startsWith(base + p) : path === base) ? html` aria-current="page"` : ''}>${t(k)}</a>`)}</nav>
      <h1>${title}</h1>${body}`, { title, noindex: true });
  };
  const search = (req: Req, q: string, extra: Html | '' = '') => {
    const t = translator(req.lang);
    return html`<form class="bar"><input type="search" name="q" value="${q}" aria-label="${t('search')}" maxlength="100">${extra}<button class="btn quiet">${t('search')}</button></form>`;
  };
  const query = (req: Req, name: string) => String([req.query[name] ?? ''].flat()[0]).trim().slice(0, 100);
  const like = (s: string) => `%${s.replace(/[\\%_]/g, '\\$&')}%`;

  app.get('/', async (req: Req, reply) => {
    const t = translator(req.lang), base = `/${req.lang}/admin`;
    const [n, queue, popular] = await Promise.all([
      one(`select (select count(*) from submissions where status in ('new','review','needs_info') and withdrawn_at is null) as queue,
        (select count(*) from scripts where published_at is not null) as scripts, (select count(*) from users) as users, (select count(*) from users where account_type = 'writer') as writers,
        (select count(*) from downloads) as downloads, (select count(*) from downloads where created_at > now() - interval '30 days') as downloads30`),
      many(`select * from submissions where status in ('new','review') and withdrawn_at is null order by updated_at limit 10`),
      many(`${scriptSelect} where s.published_at is not null and exists (select 1 from downloads d where d.script_id = s.id) order by downloads desc limit 5`),
    ]);
    const stat = (label: string, value: number, note = '') => html`<div><dt>${label}</dt><dd>${value}</dd>${note && html`<dd class="hint">${note}</dd>`}</div>`;
    return send(reply, adminPage(req, t('a_overview'), html`
      <dl class="stats">${stat(t('a_queue'), n!.queue)}${stat(t('a_scripts'), n!.scripts, t('a_published').toLowerCase())}${stat(t('a_users'), n!.users, `${t('a_writers')}: ${n!.writers}`)}${stat(t('a_downloads'), n!.downloads, `${t('a_last30')}: ${n!.downloads30}`)}</dl>
      <h2>${t('a_queue')}</h2>${submissionTable(req, queue)}
      <h2>${t('a_popular')}</h2>${table([t('title'), t('downloadsCount')], popular.map((s) => [html`<a href="${base}/scripts/${s.id}">${pick(s, 'title', req.lang)}</a>`, s.downloads]), t('a_empty'))}`));
  });

  // ---- Заявки ----
  const submissionTable = (req: Req, rows: Row[]) => {
    const t = translator(req.lang);
    return table([t('a_number'), t('title'), t('authors'), t('status'), t('date')], rows.map((s) =>
      [s.number, html`<a href="/${req.lang}/admin/submissions/${s.id}">${pick(s, 'title', req.lang)}</a>`, s.authors, statusBadge(s, t, true), formatDate(s.updated_at, req.lang, true)]), t('a_empty'));
  };
  app.get('/submissions', async (req: Req, reply) => {
    const t = translator(req.lang), status = query(req, 'status'), page = pageNumber(query(req, 'page'));
    const filter = status === 'all' ? null : status in transitions ? [status] : ['new', 'review', 'needs_info'];
    const where = '($1::text[] is null or (status = any($1) and withdrawn_at is null))';
    const [rows, total] = await Promise.all([
      many(`select * from submissions where ${where} order by updated_at desc limit ${PER_PAGE} offset ${(page - 1) * PER_PAGE}`, [filter]),
      one(`select count(*) as n from submissions where ${where}`, [filter]),
    ]);
    const link = (s: string, label: string, active: boolean) => html`<a href="?status=${s}"${active && html` aria-current="page"`}>${label}</a>`;
    return send(reply, adminPage(req, t('a_submissions'), html`<nav class="tabs small">${link('', t('a_queue'), !status)}
      ${Object.keys(transitions).map((s) => link(s, t(s === 'new' ? 'a_new' : `st_${s}` as Key), status === s))}${link('all', t('a_total'), status === 'all')}</nav>
      ${submissionTable(req, rows)}${pager(req, page, Math.ceil(total!.n / PER_PAGE))}`));
  });

  const submissionPage = async (req: Req, f?: Form, e: Errors = {}) => {
    const t = translator(req.lang), id = uuid(req.params.id), here = `/${req.lang}/admin/submissions/${id}`;
    const s = await one(`select s.*, u.first_name, u.last_name, u.id as uid, sf.original_name as script_name, sf.pages, rf.original_name as rights_name, x.id as script_id
      from submissions s join users u on u.id = s.user_id join files sf on sf.id = s.script_file_id left join files rf on rf.id = s.rights_file_id
      left join scripts x on x.submission_id = s.id where s.id = $1`, [id]);
    if (!s) throw new HttpError(404);
    const events = await many(`select e.*, u.first_name || ' ' || u.last_name as actor from submission_events e left join users u on u.id = e.actor_id where submission_id = $1 order by e.id desc`, [id]);
    const sender = `${s.first_name} ${s.last_name}`;
    const facts: [string, unknown][] = [
      [t('a_from'), req.user!.role === 'admin' ? html`<a href="/${req.lang}/admin/users/${s.uid}">${sender}</a>` : sender],
      [t('title'), [s.title_kk, s.title_ru, s.title_en].filter(Boolean).join(' / ')], [t('authors'), s.authors], [t('director'), s.director], [t('studio'), s.studio], [t('filmYear'), s.film_year],
      [t('filmUrl'), html`<a href="${s.film_url}" rel="noopener noreferrer" target="_blank">${s.film_url}</a>`],
      [t('format'), t(`f_${s.format}` as Key)], [t('genres'), s.genres.map((g: string) => t(`g_${g}` as Key)).join(', ')], [t('scriptLanguage'), t(`l_${s.language}` as Key)],
      [t('logline'), s.logline], [t('synopsis'), s.synopsis && html`${paragraphs(s.synopsis)}`],
      [t('scriptFile'), html`<a href="${here}/file/script">${s.script_name}</a> (${t('pages').toLowerCase()}: ${s.pages})`],
      [t('rightsBasis'), t(`rights_${s.rights_basis}` as Key)], [t('rightsComment'), s.rights_comment],
      [t('rightsFile'), s.rights_name ? html`<a href="${here}/file/rights">${s.rights_name}</a>` : t('a_noRightsFile')],
    ];
    const next = s.withdrawn_at ? [] : transitions[s.status]!;
    const label = (to: string) => t(s.status === 'published' ? 'a_unpublish' : (`a_to_${to}` as Key));
    return adminPage(req, `${t('submission', { n: s.number })}: ${pick(s, 'title', req.lang)}`, html`${errorSummary(e, t)}
      <p>${statusBadge(s, t, true)} ${s.script_id && html`<a href="/${req.lang}/admin/scripts/${s.script_id}">${t('a_editScript')}</a>`}</p>
      <div class="split"><div><dl class="facts">${facts.filter(([, v]) => v).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl></div>
      <div>${next.length > 0 && html`<form method="post" action="${here}/status" class="form panel"><h2>${t('a_decision')}</h2><input type="hidden" name="from" value="${s.status}">
        ${s.status === 'review' && html`${check('checked_release', t('a_checkRelease'), { checked: f?.has('checked_release') ?? false })}${check('checked_rights', t('a_checkRights'), { checked: f?.has('checked_rights') ?? false })}
          ${field('rights_note', t('a_rightsNote'), { rows: 3, max: 2000, value: f ? f.str('rights_note', 2000) : s.rights_note })}`}
        ${field('comment', t('a_comment'), { rows: 4, max: 2000, value: f?.str('comment', 2000) ?? '' })}
        <div class="row">${next.map((to, i) => html`<button class="btn${i > 0 && (to === 'rejected' ? ' quiet red' : ' quiet')}" name="to" value="${to}">${label(to)}</button>`)}</div></form>`}
        ${s.rights_note && s.status !== 'review' && html`<h2>${t('a_rightsNote')}</h2><p>${s.rights_note}</p>`}
        <h2>${t('history')}</h2>${submissionHistory(events, t, req.lang, true)}</div></div>`);
  };
  app.get('/submissions/:id', async (req: Req, reply) => send(reply, await submissionPage(req)));

  app.get('/submissions/:id/file/:kind', async (req: Req, reply) => {
    const col = { script: 'script_file_id', rights: 'rights_file_id' }[req.params.kind!];
    const file = col && await one(`select f.* from submissions s join files f on f.id = s.${col} where s.id = $1`, [uuid(req.params.id)]);
    if (!file) throw new HttpError(404);
    return reply.type(file.mime).header('cache-control', 'private, no-store').header('content-disposition', attachment(file.original_name)).send(openFile(file.id));
  });

  app.post('/submissions/:id/status', async (req: Req, reply) => {
    const t = translator(req.lang), id = uuid(req.params.id), f = await readForm(req), here = `/${req.lang}/admin/submissions/${id}`;
    const from = f.str('from'), to = f.str('to'), comment = f.str('comment', 2000);
    if (!transitions[from]?.includes(to)) return reply.redirect(`${here}?err=transition`, 303);
    if ((to === 'needs_info' || to === 'rejected') && !comment) return send(reply, await submissionPage(req, f, { _: t('err_comment') }), 422);
    if (to === 'approved' && from === 'review' && !(f.has('checked_release') && f.has('checked_rights') && f.has('rights_note'))) return send(reply, await submissionPage(req, f, { _: t('err_checks') }), 422);

    const s = await tx(async (db) => {
      const row = await one(`select s.*, u.email, u.locale from submissions s join users u on u.id = s.user_id where s.id = $1 and status = $2 and withdrawn_at is null for update of s`, [id, from], db);
      if (!row) return null; // кто-то успел раньше
      if (to === 'approved' && from === 'review') {
        await db.query('update submissions set checked_release = true, checked_rights = true, rights_note = $2 where id = $1', [id, f.str('rights_note', 2000)]);
      }
      if (to === 'published') {
        const existing = await one('select id from scripts where submission_id = $1', [id], db);
        const field = row.language === 'ru' ? 'ru' : row.language === 'en' ? 'en' : 'kk';
        const scriptId = existing?.id ?? await insertScript(db, {
          ...Object.fromEntries(scriptFields.map((c) => [c, row[c]])), [`logline_${field}`]: row.logline, [`synopsis_${field}`]: row.synopsis,
          submission_id: id, file_id: row.script_file_id,
        }, row.authors);
        await setPublished(db, scriptId, true);
      } else if (from === 'published') {
        await setPublished(db, (await one('select id from scripts where submission_id = $1', [id], db))!.id, false);
      } else {
        // Возврат на проверку сбрасывает отметки: повторное одобрение требует новой проверки.
        await db.query(`update submissions set status = $2, updated_at = now() ${to === 'review' ? ', checked_release = false, checked_rights = false' : ''} where id = $1`, [id, to]);
      }
      await db.query('insert into submission_events (submission_id, actor_id, by_team, status, comment) values ($1,$2,true,$3,$4)', [id, req.user!.id, to, comment]);
      await audit(db, req.user!.id, `submission.${to}`, `№${row.number}`, pick(row, 'title', 'ru'));
      return row;
    });
    if (!s) return reply.redirect(`${here}?err=transition`, 303);
    const lang: Lang = isLang(s.locale) ? s.locale : 'ru';
    const sent = await notify(s.email, lang, 'm_sub_s', 'm_sub_b', {
      n: String(s.number), title: pick(s, 'title', lang), status: tr(lang, `st_${to}` as Key), comment: comment && `\n${comment}\n`, url: `${config.baseUrl}/${lang}/account/submissions/${id}`,
    });
    return reply.redirect(`${here}?ok=${sent ? 'saved' : 'mailfail'}`, 303);
  });

  // ---- Сценарии ----
  app.get('/scripts', async (req: Req, reply) => {
    const t = translator(req.lang), base = `/${req.lang}/admin`, q = query(req, 'q'), page = pageNumber(query(req, 'page'));
    const { rows, pages } = await findScripts({ q }, page, PER_PAGE, true);
    return send(reply, adminPage(req, t('a_scripts'), html`<div class="head">${search(req, q)}<a class="btn" href="${base}/scripts/new">${t('a_addScript')}</a></div>
      ${table([t('title'), t('authors'), t('filmYear'), t('status'), t('downloadsCount')], rows.map((s) => [
        html`<a href="${base}/scripts/${s.id}">${pick(s, 'title', req.lang)}</a>${s.is_demo && html` <span class="tag">${t('demo')}</span>`}`, authorNames(s, req), s.film_year,
        s.published_at ? html`<span class="status s-published">${t('a_published')}</span>` : html`<span class="status">${t('a_draft')}</span>`, s.downloads]), t('a_empty'))}${pager(req, page, pages)}`));
  });

  const scriptPage = (req: Req, f: Form, e: Errors, s?: Row) => {
    const t = translator(req.lang), base = `/${req.lang}/admin/scripts`, v = (n: string) => f.str(n, 20_000);
    const { film, script } = filmFields(v, f.list('genres'), e, t, false);
    const texts = (name: 'logline' | 'synopsis', rows: number, max: number) => (['kk', 'ru', 'en'] as const).map((l) => field(`${name}_${l}`, `${t(name)}, ${{ kk: 'Қаз', ru: 'Рус', en: 'Eng' }[l]}`, { rows, max, value: v(`${name}_${l}`) }));
    return adminPage(req, s ? pick(s, 'title', req.lang) : t('a_addScript'), html`${errorSummary(e, t)}
      ${s && html`<div class="row">${s.published_at ? html`<span class="status s-published">${t('a_published')}</span> <a href="/${req.lang}/scripts/${s.slug}">${t('a_onSite')}</a>` : html`<span class="status">${t('a_draft')}</span>`}
        <form method="post" action="${base}/${s.id}/publish"><button class="btn quiet" name="publish" value="${s.published_at ? '' : '1'}">${t(s.published_at ? 'a_unpublish' : 'a_to_published')}</button></form></div>
        ${s.is_demo && html`<p class="note">${t('demoScript')}</p>`}`}
      <form method="post" enctype="multipart/form-data" class="form narrow" data-max="${config.maxPdfBytes}" data-toolarge="${t('err_toolarge')}">
        <h2>${t('secFilm')}</h2>${film}<h2>${t('secScript')}</h2>
        ${field('authors', t('authorsField'), { value: v('authors'), required: true, error: e.authors, hint: t('a_authorsHint') })}${script}
        ${texts('logline', 2, 500)}${texts('synopsis', 5, 5000)}
        ${field('excerpt', t('excerpt'), { rows: 10, max: 5000, value: v('excerpt') })}
        ${field('script_file', s ? t('a_onlyScriptPdf') : t('scriptFile'), { type: 'file', accept: 'application/pdf,.pdf', hint: t('fileHint'), required: !s, error: e.script_file })}
        <h2>${t('secRights')}</h2>${field('rights_note', t('a_rightsNote'), { rows: 3, max: 2000, value: v('rights_note'), error: e.rights_note, required: !s?.is_demo })}
        <button class="btn">${t('save')}</button></form>`);
  };
  const loadScript = async (req: Req) => {
    const s = await one(`${scriptSelect} where s.id = $1`, [uuid(req.params.id)]);
    if (!s) throw new HttpError(404);
    return s;
  };
  // Имя для поля «авторы» берём на русском, потому что именно по нему setAuthors найдёт того же автора.
  const scriptForm = (s: Row) => new Form({ ...s, film_year: String(s.film_year), authors: s.authors.map((a: Row) => pick(a, 'name', 'ru')).join(', ') });

  app.get('/scripts/new', async (req: Req, reply) => send(reply, scriptPage(req, new Form({}), {})));
  app.get('/scripts/:id', async (req: Req, reply) => { const s = await loadScript(req); return send(reply, scriptPage(req, scriptForm(s), {}, s)); });

  const saveScript = async (req: Req, s?: Row) => {
    const t = translator(req.lang), f = await readForm(req), e = checkFilm(f, t, false);
    let pdf: CheckedFile | null = null;
    if (f.files.script_file) { if (!(pdf = await checkFile(f.files.script_file, false))) e.script_file = t('err_pdf'); }
    else if (!s) e.script_file = t('err_required');
    if (!s?.is_demo && !f.has('rights_note')) e.rights_note = t('err_rightsnote');
    if (Object.keys(e).length) {
      if (f.files.script_file) e.script_file ??= t('err_reselect');
      return { page: scriptPage(req, f, e, s) };
    }
    const data: Row = { ...filmData(f), excerpt: f.str('excerpt', 5000), rights_note: f.str('rights_note', 2000) };
    for (const l of ['kk', 'ru', 'en']) { data[`logline_${l}`] = f.str(`logline_${l}`, 500); data[`synopsis_${l}`] = f.str(`synopsis_${l}`, 5000); }
    const saved: string[] = [];
    try {
      const id = await tx(async (db) => {
        if (pdf) saved.push(await saveFile(db, pdf));
        let id = s?.id as string;
        if (s) {
          await db.query(`update scripts set ${scriptFields.map((c, i) => `${c} = $${i + 2}`).join(', ')}, file_id = $${scriptFields.length + 2} where id = $1`, [id, ...scriptFields.map((c) => data[c]), saved[0] ?? s.file_id]);
          await setAuthors(db, id, f.str('authors'), s.is_demo);
        } else id = await insertScript(db, { ...data, file_id: saved[0] }, f.str('authors'));
        await audit(db, req.user!.id, s ? 'script.edit' : 'script.create', pick(data, 'title', 'ru'));
        return id;
      });
      if (s && pdf) await sweepFiles([s.file_id]);
      return { id };
    } catch (err) { await removeStored(saved); throw err; }
  };
  app.post('/scripts/new', async (req: Req, reply) => { const r = await saveScript(req); return r.page ? send(reply, r.page, 422) : reply.redirect(`/${req.lang}/admin/scripts/${r.id}?ok=saved`, 303); });
  app.post('/scripts/:id', async (req: Req, reply) => { const r = await saveScript(req, await loadScript(req)); return r.page ? send(reply, r.page, 422) : reply.redirect(`/${req.lang}/admin/scripts/${r.id}?ok=saved`, 303); });

  app.post('/scripts/:id/publish', async (req: Req, reply) => {
    const s = await loadScript(req), publish = (await readForm(req)).has('publish'), here = `/${req.lang}/admin/scripts/${s.id}`;
    const ok = await tx(async (db) => {
      if (s.submission_id) {
        // Публиковать можно только одобренную заявку: возвращённую на проверку нельзя выложить в обход модерации.
        const sub = await one('select status from submissions where id = $1 for update', [s.submission_id], db);
        if (sub!.status !== (publish ? 'approved' : 'published')) return false;
        await db.query('insert into submission_events (submission_id, actor_id, by_team, status) values ($1,$2,true,$3)', [s.submission_id, req.user!.id, publish ? 'published' : 'approved']);
      }
      await setPublished(db, s.id, publish);
      await audit(db, req.user!.id, publish ? 'script.publish' : 'script.unpublish', pick(s, 'title', 'ru'));
      return true;
    });
    return reply.redirect(`${here}?${ok ? 'ok=saved' : 'err=transition'}`, 303);
  });

  // ---- Авторы ----
  app.get('/authors', async (req: Req, reply) => {
    const t = translator(req.lang), q = query(req, 'q'), page = pageNumber(query(req, 'page'));
    const where = `$1 = '' or norm(name_kk || ' ' || name_ru || ' ' || name_en) like norm($2)`, params = [q, like(q)];
    const rows = await many(`select a.*, (select count(*) from script_authors where author_id = a.id) as scripts, count(*) over () as total from authors a where ${where} order by coalesce(nullif(name_ru,''), name_kk), id limit ${PER_PAGE} offset ${(page - 1) * PER_PAGE}`, params);
    return send(reply, adminPage(req, t('a_authors'), html`${search(req, q)}${table([t('a_name'), t('a_scripts')], rows.map((a) => [html`<a href="/${req.lang}/admin/authors/${a.id}">${pick(a, 'name', req.lang)}</a>${a.is_demo && html` <span class="tag">${t('demo')}</span>`}`, a.scripts]), t('a_empty'))}${pager(req, page, Math.ceil((rows[0]?.total ?? 0) / PER_PAGE))}`));
  });
  const authorPage = (req: Req, f: Form, e: Errors) => {
    const t = translator(req.lang), l3 = [['kk', 'Қаз'], ['ru', 'Рус'], ['en', 'Eng']];
    return adminPage(req, t('a_editAuthor'), html`${errorSummary(e, t)}<form method="post" class="form narrow">
      ${l3.map(([l, n]) => field(`name_${l}`, `${t('a_name')}, ${n}`, { value: f.str(`name_${l}`), max: 160, ...(l === 'kk' ? { error: e.name } : {}) }))}
      ${l3.map(([l, n]) => field(`bio_${l}`, `${t('a_bio')}, ${n}`, { value: f.str(`bio_${l}`, 5000), max: 5000, rows: 5 }))}<button class="btn">${t('save')}</button></form>`);
  };
  app.get('/authors/:id', async (req: Req, reply) => {
    const a = await one('select * from authors where id = $1', [uuid(req.params.id)]);
    if (!a) throw new HttpError(404);
    return send(reply, authorPage(req, new Form(a), {}));
  });
  app.post('/authors/:id', async (req: Req, reply) => {
    const id = uuid(req.params.id), f = await readForm(req), t = translator(req.lang);
    // Запятая разделяет авторов в списке, поэтому в самом имени её быть не может.
    const name = (l: string) => f.str(`name_${l}`, 160).replaceAll(',', ' ').replace(/\s+/g, ' ').trim();
    if (!name('kk') && !name('ru') && !name('en')) return send(reply, authorPage(req, f, { name: t('titleHint') }), 422);
    await tx(async (db) => {
      await db.query('update authors set name_kk=$2, name_ru=$3, name_en=$4, bio_kk=$5, bio_ru=$6, bio_en=$7 where id=$1', [id, name('kk'), name('ru'), name('en'), f.str('bio_kk', 5000), f.str('bio_ru', 5000), f.str('bio_en', 5000)]);
      for (const { script_id } of await many('select script_id from script_authors where author_id = $1', [id], db)) await refreshSearch(db, script_id);
      await audit(db, req.user!.id, 'author.edit', name('ru') || name('kk') || name('en'));
    });
    return reply.redirect(`/${req.lang}/admin/authors/${id}?ok=saved`, 303);
  });

  // ---- Только администратор: персональные данные ----
  await app.register(async (adm) => {
    adm.addHook('preHandler', async (req) => { if (req.user?.role !== 'admin') throw new HttpError(403); });

    adm.get('/users', async (req: Req, reply) => {
      const t = translator(req.lang), q = query(req, 'q'), page = pageNumber(query(req, 'page'));
      const rows = await many(`select u.*, (select count(*) from downloads d where d.user_id = u.id) as downloads, count(*) over () as total from users u
        where $1 = '' or norm(first_name || ' ' || last_name || ' ' || email || ' ' || coalesce(phone, '')) like norm($2) order by created_at desc, id limit ${PER_PAGE} offset ${(page - 1) * PER_PAGE}`, [q, like(q)]);
      return send(reply, adminPage(req, t('a_users'), html`${search(req, q)}${table([t('a_name'), t('email'), t('a_type'), t('occupation'), t('a_role'), t('a_registered'), t('downloadsCount')], rows.map((u) => [
        html`<a href="/${req.lang}/admin/users/${u.id}">${u.first_name} ${u.last_name}</a>${u.blocked_at && html` <span class="status s-rejected">${t('a_blocked')}</span>`}`,
        html`${u.email}${!u.email_verified_at && html`<br><span class="hint">${t('a_unverified')}</span>`}`, t(`type_${u.account_type}` as Key), t(`occ_${u.occupation}` as Key), t(`role_${u.role}` as Key), formatDate(u.created_at, req.lang), u.downloads]), t('a_empty'))}${pager(req, page, Math.ceil((rows[0]?.total ?? 0) / PER_PAGE))}`));
    });

    adm.get('/users/:id', async (req: Req, reply) => {
      const t = translator(req.lang), id = uuid(req.params.id), here = `/${req.lang}/admin/users/${id}`;
      const u = await one('select * from users where id = $1', [id]);
      if (!u) throw new HttpError(404);
      const [consents, downloads, submissions] = await Promise.all([
        many('select * from consents where user_id = $1 order by id', [id]), many('select * from downloads where user_id = $1 order by id desc limit 100', [id]), many('select * from submissions where user_id = $1 order by number desc', [id])]);
      const facts: [string, unknown][] = [[t('email'), u.email], ['', u.email_verified_at ? t('a_verified') : t('a_unverified')], [t('phone'), u.phone], [t('city'), u.city], [t('a_type'), t(`type_${u.account_type}` as Key)], [t('occupation'), t(`occ_${u.occupation}` as Key)],
        [t('a_registered'), formatDate(u.created_at, req.lang, true)], [t('a_lastLogin'), formatDate(u.last_login_at, req.lang, true)]];
      return send(reply, adminPage(req, `${u.first_name} ${u.last_name}`, html`<div class="split"><div>
        <dl class="facts">${facts.filter(([, v]) => v).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>
        <h2>${t('a_consents')}</h2>${table([t('a_consents'), t('a_granted'), t('a_revoked')], consents.map((c) => [t(`a_consent_${c.kind}` as Key), formatDate(c.granted_at, req.lang, true), formatDate(c.revoked_at, req.lang, true)]), t('a_empty'))}
        <h2>${t('a_submissions')}</h2>${submissionTable(req, submissions)}
        <h2>${t('a_downloads')}</h2>${table([t('title'), t('date')], downloads.map((d) => [d.script_title, formatDate(d.created_at, req.lang, true)]), t('a_empty'))}</div>
        <div><form method="post" action="${here}" class="form panel">${select('role', t('a_role'), ['user', 'moderator', 'admin'].map((r) => [r, t(`role_${r}` as Key)]), { value: u.role })}<button class="btn">${t('save')}</button></form>
        <form method="post" action="${here}/block" class="panel"><button class="btn quiet red" name="block" value="${u.blocked_at ? '' : '1'}">${t(u.blocked_at ? 'a_unblock' : 'a_block')}</button></form></div></div>`));
    });

    /** Меняет пользователя, не давая остаться без единого действующего администратора. */
    const changeUser = (id: string, actor: string, action: string, sql: string, value: unknown, details = '') => tx(async (db) => {
      await db.query(`select id from users where role = 'admin' for update`);
      const u = await one(sql, [id, value], db);
      if (!u) throw new HttpError(404);
      if (!(await one(`select 1 from users where role = 'admin' and blocked_at is null limit 1`, [], db))) throw new LastAdmin();
      await audit(db, actor, action, u.email, details);
    });
    const guarded = async (work: Promise<void>) => { try { await work; return 'ok=saved'; } catch (e) { if (e instanceof LastAdmin) return 'err=lastadmin'; throw e; } };

    adm.post('/users/:id', async (req: Req, reply) => {
      const id = uuid(req.params.id), role = (await readForm(req)).str('role');
      if (!['user', 'moderator', 'admin'].includes(role)) throw new HttpError(400);
      const r = await guarded(changeUser(id, req.user!.id, 'user.role', 'update users set role = $2 where id = $1 returning email', role, role));
      return reply.redirect(`/${req.lang}/admin/users/${id}?${r}`, 303);
    });
    adm.post('/users/:id/block', async (req: Req, reply) => {
      const id = uuid(req.params.id), block = (await readForm(req)).has('block');
      const r = await guarded(changeUser(id, req.user!.id, block ? 'user.block' : 'user.unblock', 'update users set blocked_at = case when $2 then now() end where id = $1 returning email', block));
      return reply.redirect(`/${req.lang}/admin/users/${id}?${r}`, 303);
    });

    adm.get('/downloads', async (req: Req, reply) => {
      const t = translator(req.lang), q = query(req, 'q'), page = pageNumber(query(req, 'page'));
      const rows = await many(`select d.*, u.first_name, u.last_name, u.email, count(*) over () as total from downloads d left join users u on u.id = d.user_id
        where $1 = '' or norm(concat_ws(' ', d.script_title, u.first_name, u.last_name, u.email)) like norm($2) order by d.id desc limit ${PER_PAGE} offset ${(page - 1) * PER_PAGE}`, [q, like(q)]);
      return send(reply, adminPage(req, t('a_downloads'), html`${search(req, q)}${table([t('date'), t('title'), t('a_who'), t('email')], rows.map((d) => [formatDate(d.created_at, req.lang, true), d.script_title,
        d.user_id ? html`<a href="/${req.lang}/admin/users/${d.user_id}">${d.first_name} ${d.last_name}</a>` : t('a_deletedUser'), d.email]), t('a_empty'))}${pager(req, page, Math.ceil((rows[0]?.total ?? 0) / PER_PAGE))}`));
    });

    adm.get('/export', async (req: Req, reply) => {
      const t = translator(req.lang);
      return send(reply, adminPage(req, t('a_export'), html`<p class="narrow">${t('a_exportText')}</p>${table([t('a_export'), 'Excel', 'CSV'], exportKinds.map((k) => [t(`a_${k}` as Key),
        ...['xlsx', 'csv'].map((x) => html`<form method="post" action="/${req.lang}/admin/export/${k}.${x}"><button class="btn quiet">.${x}</button></form>`)]), '')}`));
    });
    adm.post('/export/:file', async (req: Req, reply) => {
      const [, kind, format] = /^(\w+)\.(xlsx|csv)$/.exec(req.params.file!) ?? [];
      if (!exportKinds.includes(kind as ExportKind)) throw new HttpError(404);
      const { data, count } = await buildExport(kind as ExportKind, format as 'xlsx' | 'csv', req.lang);
      await audit(pool, req.user!.id, 'export', `${kind}.${format}`, String(count));
      return reply.type(format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('cache-control', 'no-store')
        .header('content-disposition', attachment(`qsl-${kind}-${new Date().toISOString().slice(0, 10)}.${format}`)).send(data);
    });

    adm.get('/log', async (req: Req, reply) => {
      const t = translator(req.lang), page = pageNumber(query(req, 'page'));
      const rows = await many(`select l.*, u.first_name || ' ' || u.last_name as actor, count(*) over () as total from audit_log l left join users u on u.id = l.actor_id order by l.id desc limit ${PER_PAGE} offset ${(page - 1) * PER_PAGE}`);
      return send(reply, adminPage(req, t('a_log'), html`${table([t('date'), t('a_who'), t('a_action'), '', t('a_details')], rows.map((l) => [formatDate(l.created_at, req.lang, true), l.actor ?? t('a_deletedUser'), html`<code>${l.action}</code>`, l.entity, l.details]), t('a_empty'))}${pager(req, page, Math.ceil((rows[0]?.total ?? 0) / PER_PAGE))}`));
    });
  });
}
