import type { FastifyInstance } from 'fastify';
import { config } from '../config.ts';
import { many, one, type Row, tx } from '../db.ts';
import { html, type Html } from '../html.ts';
import { formatDate, formats, genres, type Key, pick, rightsBases, scriptLanguages } from '../i18n.ts';
import { notify } from '../mail.ts';
import { deleteScriptsOf } from '../scripts.ts';
import { type CheckedFile, checkFile, removeStored, saveFile, sweepFiles } from '../storage.ts';
import { type Errors, Form, HttpError, isHttpUrl, readForm, type Req, send, type T, translator, uuid } from '../web.ts';
import { check, errorSummary, field, layout, options, select, statusBadge } from '../views.ts';

export const currentYear = () => new Date().getFullYear();

/** Общие поля фильма и сценария: используются в заявке и в редакторе админ-панели. */
export function filmFields(v: (n: string) => string, chosenGenres: string[], e: Errors, t: T, urlRequired: boolean): { film: Html; script: Html } {
  const film = html`
    ${(['kk', 'ru', 'en'] as const).map((l) => field(`title_${l}`, t(`title_${l}`), { value: v(`title_${l}`), max: 200, ...(l === 'kk' ? { hint: t('titleHint'), error: e.title } : {}) }))}
    <div class="pair">${field('film_year', t('filmYear'), { type: 'number', value: v('film_year'), min: 1900, max: currentYear(), required: true, error: e.film_year })}
    ${field('director', t('director'), { value: v('director'), required: true, error: e.director, max: 200 })}</div>
    ${field('studio', t('studio'), { value: v('studio'), optional: t('optional'), max: 200 })}
    ${field('film_url', t('filmUrl'), { type: 'url', value: v('film_url'), hint: t('filmUrlHint'), required: urlRequired, error: e.film_url, max: 500, ...(urlRequired ? {} : { optional: t('optional') }) })}`;
  const script = html`
    <div class="pair">${select('format', t('format'), options('f', formats, t), { value: v('format'), empty: t('choose'), required: true, error: e.format })}
    ${select('language', t('scriptLanguage'), options('l', scriptLanguages, t), { value: v('language'), empty: t('choose'), required: true, error: e.language })}</div>
    <fieldset class="field"><legend>${t('genres')}</legend><div class="checks">${genres.map((g) => check('genres', t(`g_${g}` as Key), { value: g, checked: chosenGenres.includes(g) }))}</div>
    ${e.genres && html`<span class="error">${e.genres}</span>`}</fieldset>`;
  return { film, script };
}

export function checkFilm(f: Form, t: T, urlRequired: boolean): Errors {
  const e: Errors = {};
  if (!f.has('title_kk') && !f.has('title_ru') && !f.has('title_en')) e.title = t('titleHint');
  const year = Number(f.str('film_year'));
  if (!Number.isInteger(year) || year < 1900 || year > currentYear()) e.film_year = t('err_year', { y: currentYear() });
  if (!f.has('director')) e.director = t('err_required');
  if ((urlRequired || f.has('film_url')) && !isHttpUrl(f.str('film_url', 500))) e.film_url = t('err_url');
  if (!formats.includes(f.str('format'))) e.format = t('err_required');
  if (!scriptLanguages.includes(f.str('language'))) e.language = t('err_required');
  if (!f.list('genres').some((g) => genres.includes(g))) e.genres = t('err_required');
  if (!f.str('authors').split(',').some((a) => a.trim())) e.authors = t('err_required');
  return e;
}

export const filmData = (f: Form): Row => ({
  title_kk: f.str('title_kk', 200), title_ru: f.str('title_ru', 200), title_en: f.str('title_en', 200),
  film_year: Number(f.str('film_year')), director: f.str('director', 200), studio: f.str('studio', 200), film_url: f.str('film_url', 500),
  format: f.str('format'), language: f.str('language'), genres: genres.filter((g) => f.list('genres').includes(g)),
});

export const submissionHistory = (events: Row[], t: T, lang: Req['lang'], showActor = false) => html`<ol class="history">${events.map((e) => html`<li>
  <span class="status s-${e.status}">${t(`st_${e.status}` as Key)}</span> <time>${formatDate(e.created_at, lang, true)}</time>
  <span class="who">${e.by_team ? (showActor && e.actor) || t('a_team') : t('author')}</span>${e.comment && html`<p>${e.comment}</p>`}</li>`)}</ol>`;

export default async function submitRoutes(app: FastifyInstance) {
  const formPage = (req: Req, f: Form, e: Errors, existing?: Row) => {
    const t = translator(req.lang), v = (n: string) => f.str(n, 5000);
    const { film, script } = filmFields(v, f.list('genres'), e, t, true);
    const heading = existing ? t('submission', { n: existing.number }) : t('submitPageTitle');
    const keep = (name?: string) => (name ? ` ${t('fileKeep', { name })}` : '');
    return layout(req, html`<div class="narrow"><h1>${heading}</h1><p class="note">${t('submitRule')}</p>${errorSummary(e, t)}
      <form method="post" enctype="multipart/form-data" class="form" data-max="${config.maxPdfBytes}" data-toolarge="${t('err_toolarge')}">
        <h2>${t('secFilm')}</h2>${film}
        <h2>${t('secScript')}</h2>
        ${field('authors', t('authorsField'), { value: v('authors'), required: true, error: e.authors })}
        ${script}
        ${field('logline', t('logline'), { value: v('logline'), hint: t('loglineHint'), rows: 3, max: 500, required: true, error: e.logline })}
        ${field('synopsis', t('synopsis'), { value: v('synopsis'), rows: 7, max: 5000, optional: t('optional') })}
        ${field('script_file', t('scriptFile'), { type: 'file', accept: 'application/pdf,.pdf', hint: t('fileHint') + '.' + keep(existing?.script_name), required: !existing, error: e.script_file })}
        <h2>${t('secRights')}</h2>
        <fieldset class="field"><legend>${t('rightsBasis')}</legend>${rightsBases.map((r) => check('rights_basis', t(`rights_${r}` as Key), { type: 'radio', value: r, checked: v('rights_basis') === r, required: true }))}
        ${e.rights_basis && html`<span class="error">${e.rights_basis}</span>`}</fieldset>
        ${field('rights_file', t('rightsFile'), { type: 'file', accept: '.pdf,.jpg,.jpeg,.png', hint: t('rightsFileHint') + keep(existing?.rights_name), error: e.rights_file })}
        ${field('rights_comment', t('rightsComment'), { value: v('rights_comment'), rows: 3, max: 2000, optional: t('optional') })}
        ${check('declare', t('rightsDeclare'), { required: true, checked: f.has('declare'), error: e.declare })}
        ${existing && field('answer', t('answerComment'), { value: v('answer'), rows: 3, max: 2000, optional: t('optional') })}
        <button class="btn">${t('sendForReview')}</button>
      </form></div>`, { title: heading, noindex: !!existing });
  };

  /** Проверяет и сохраняет новую заявку или ответ на запрос сведений. */
  const save = async (req: Req, f: Form, existing?: Row): Promise<{ errors: Errors } | { row: Row }> => {
    const t = translator(req.lang), e = checkFilm(f, t, true);
    if (!f.has('logline')) e.logline = t('err_required');
    if (!rightsBases.includes(f.str('rights_basis'))) e.rights_basis = t('err_required');
    if (!f.has('declare')) e.declare = t('err_consent');
    const { script_file, rights_file } = f.files;
    let script: CheckedFile | null = null, rights: CheckedFile | null = null;
    if (script_file) { if (!(script = await checkFile(script_file, false))) e.script_file = t('err_pdf'); }
    else if (!existing) e.script_file = t('err_required');
    if (rights_file) { if (!(rights = await checkFile(rights_file, true))) e.rights_file = t('err_file'); }
    else if (!existing?.rights_file_id && f.str('rights_basis') !== 'sole_author') e.rights_file = t('err_rightsfile');
    if (Object.keys(e).length) {
      // Браузер не возвращает выбранные файлы в форму, поэтому прямо просим выбрать их ещё раз.
      if (script_file) e.script_file ??= t('err_reselect');
      if (rights_file) e.rights_file ??= t('err_reselect');
      return { errors: e };
    }

    const saved: string[] = [];
    try {
      const row = await tx(async (db) => {
        if (script) saved.push(await saveFile(db, script));
        const scriptId = script ? saved.at(-1) : existing!.script_file_id;
        if (rights) saved.push(await saveFile(db, rights));
        const rightsId = rights ? saved.at(-1) : (existing?.rights_file_id ?? null);
        const data: Row = {
          ...filmData(f), logline: f.str('logline', 500), synopsis: f.str('synopsis', 5000),
          authors: f.str('authors'), rights_basis: f.str('rights_basis'), rights_comment: f.str('rights_comment', 2000),
          script_file_id: scriptId, rights_file_id: rightsId, status: existing ? 'review' : 'new',
        };
        const cols = Object.keys(data), vals = Object.values(data);
        // Данные изменились, поэтому прежние отметки модератора больше ничего не подтверждают.
        const result = existing
          ? await one(`update submissions set ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, checked_release = false, checked_rights = false, updated_at = now()
              where id = $1 and status = 'needs_info' and withdrawn_at is null returning *`, [existing.id, ...vals], db)
          : await one(`insert into submissions (user_id, ${cols.join(', ')}) values ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}) returning *`, [req.user!.id, ...vals], db);
        if (!result) throw new HttpError(409);
        // Читатель, который предложил сценарий, становится сценаристом.
        if (!existing) await db.query(`update users set account_type = 'writer' where id = $1`, [req.user!.id]);
        await db.query('insert into submission_events (submission_id, actor_id, by_team, status, comment) values ($1,$2,false,$3,$4)', [result.id, req.user!.id, result.status, f.str('answer', 2000)]);
        return result;
      });
      if (existing) await sweepFiles([script && existing.script_file_id, rights && existing.rights_file_id]);
      return { row };
    } catch (err) {
      await removeStored(saved);
      throw err;
    }
  };

  const tellModerators = (row: Row) => config.moderationEmail
    ? notify(config.moderationEmail, 'ru', 'm_mod_s', 'm_mod_b', { n: String(row.number), title: pick(row, 'title', 'ru'), url: `${config.baseUrl}/ru/admin/submissions/${row.id}` })
    : true;

  const uploadLimit = { config: { rateLimit: { max: 20, timeWindow: 60 * 60_000 } } };

  app.get('/submit', async (req: Req, reply) => {
    const t = translator(req.lang), base = `/${req.lang}`;
    if (req.user?.email_verified_at) return send(reply, formPage(req, new Form({}), {}));
    return send(reply, layout(req, html`<div class="narrow"><h1>${t('submitPageTitle')}</h1><p>${t('submitText')}</p><p class="note">${t('submitRule')}</p>
      ${req.user ? html`<p>${t('verifyNeeded')}</p><a class="btn" href="${base}/check-mail">${t('resend')}</a>`
        : html`<p>${t('submitLogin')}</p><p class="row"><a class="btn" href="${base}/register?next=${base}/submit">${t('createAccount')}</a> <a href="${base}/login?next=${base}/submit">${t('login')}</a></p>`}</div>`, { title: t('submitPageTitle'), description: t('submitText') }));
  });

  app.post('/submit', uploadLimit, async (req: Req, reply) => {
    if (!req.user?.email_verified_at) throw new HttpError(403); // до чтения файлов
    const f = await readForm(req), result = await save(req, f);
    if ('errors' in result) return send(reply, formPage(req, f, result.errors), 422);
    const { row } = result, t = translator(req.lang), url = `/${req.lang}/account/submissions/${row.id}`;
    await notify(req.user.email, req.lang, 'm_sub_s', 'm_sub_b', { n: String(row.number), title: pick(row, 'title', req.lang), status: t('st_new'), comment: '', url: config.baseUrl + url });
    await tellModerators(row);
    return reply.redirect(`${url}?ok=submitted`, 303);
  });

  const mine = async (req: Req) => {
    if (!req.user) throw new HttpError(403);
    const s = await one(`select s.*, sf.original_name as script_name, rf.original_name as rights_name from submissions s
      join files sf on sf.id = s.script_file_id left join files rf on rf.id = s.rights_file_id where s.id = $1 and s.user_id = $2`, [uuid(req.params.id), req.user.id]);
    if (!s) throw new HttpError(404);
    return s;
  };

  app.get('/account/submissions/:id', async (req: Req, reply) => {
    const t = translator(req.lang);
    if (!req.user) return reply.redirect(`/${req.lang}/login?next=/${req.lang}/account/submissions/${uuid(req.params.id)}`);
    const s = await mine(req), here = `/${req.lang}/account/submissions/${s.id}`;
    const [events, script] = await Promise.all([
      many('select * from submission_events where submission_id = $1 order by id desc', [s.id]),
      one('select slug from scripts where submission_id = $1 and published_at is not null', [s.id]),
    ]);
    return send(reply, layout(req, html`<div class="narrow"><p><a href="/${req.lang}/account">${t('account')}</a></p>
      <h1>${pick(s, 'title', req.lang)}</h1><p>${t('submission', { n: s.number })} ${statusBadge(s, t)}</p>
      ${script && html`<p><a class="btn" href="/${req.lang}/scripts/${script.slug}">${t('a_onSite')}</a></p>`}
      ${s.status === 'needs_info' && !s.withdrawn_at && html`<p><a class="btn" href="${here}/edit">${t('editAnswer')}</a></p>`}
      <h2>${t('history')}</h2>${submissionHistory(events, t, req.lang)}
      ${!s.withdrawn_at && s.status !== 'rejected' && html`<details class="danger"><summary>${t('withdraw')}</summary><p>${t('withdrawText')}</p>
        <form method="post" action="${here}/withdraw"><button class="btn red">${t('withdraw')}</button></form></details>`}</div>`, { title: t('submission', { n: s.number }), noindex: true }));
  });

  app.get('/account/submissions/:id/edit', async (req: Req, reply) => {
    const s = await mine(req);
    if (s.status !== 'needs_info' || s.withdrawn_at) return reply.redirect(`/${req.lang}/account/submissions/${s.id}`);
    return send(reply, formPage(req, new Form({ ...s, film_year: String(s.film_year) }), {}, s));
  });

  app.post('/account/submissions/:id/edit', uploadLimit, async (req: Req, reply) => {
    const s = await mine(req), back = `/${req.lang}/account/submissions/${s.id}`;
    if (s.status !== 'needs_info' || s.withdrawn_at) return reply.redirect(`${back}?err=transition`, 303);
    const f = await readForm(req), result = await save(req, f, s);
    if ('errors' in result) return send(reply, formPage(req, f, result.errors, s), 422);
    await tellModerators(result.row);
    return reply.redirect(`${back}?ok=submitted`, 303);
  });

  app.post('/account/submissions/:id/withdraw', async (req: Req, reply) => {
    const s = await mine(req);
    const files = await tx(async (db) => {
      const removed = await deleteScriptsOf(db, [s.id]);
      await db.query(`update submissions set withdrawn_at = coalesce(withdrawn_at, now()), updated_at = now(),
        status = case when status = 'published' then 'approved' else status end where id = $1`, [s.id]);
      return removed;
    });
    await sweepFiles(files);
    return reply.redirect(`/${req.lang}/account/submissions/${s.id}?ok=withdrawn`, 303);
  });
}
