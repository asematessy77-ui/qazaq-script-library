import type { FastifyInstance } from 'fastify';
import { many, one, pool } from '../db.ts';
import { html, paragraphs } from '../html.ts';
import { formats, genres, isLang, type Key, pick, scriptLanguages } from '../i18n.ts';
import { legalPage } from '../legal.ts';
import { findScripts, libraryHasDemo, scriptSelect } from '../scripts.ts';
import { openFile } from '../storage.ts';
import { attachment, HttpError, pageNumber, type Req, send, translator } from '../web.ts';
import { authorNames, cover, field, layout, options, pager, scriptGrid, select } from '../views.ts';

const PER_PAGE = 12;

export default async function publicRoutes(app: FastifyInstance) {
  app.get('/', async (req: Req, reply) => {
    const t = translator(req.lang), base = `/${req.lang}`;
    const [{ rows, total }, counts, hasDemo, sample] = await Promise.all([
      findScripts({}, 1, 6),
      many('select g, count(*) as n from scripts, unnest(genres) g where published_at is not null group by g order by n desc, g'),
      libraryHasDemo(),
      // Страница сценария на первом экране: последний фрагмент из библиотеки, по возможности на языке интерфейса.
      one(`${scriptSelect} where s.published_at is not null and s.excerpt <> '' order by (s.language = $1) desc, s.published_at desc limit 1`, [req.lang]),
    ]);
    return send(reply, layout(req, html`
      <section class="hero"><div>
        <h1>${t('heroTitle')}</h1>
        <p>${t('heroText')}</p>
        <form action="${base}/library" role="search">
          <input type="search" name="q" aria-label="${t('searchPlaceholder')}" placeholder="${t('searchPlaceholder')}" maxlength="100">
          <button class="btn">${t('search')}</button>
        </form></div>
        ${sample && html`<a class="sheet" href="${base}/scripts/${sample.slug}">${sample.is_demo && html`<span class="tag">${t('demo')}</span>`}<span class="sheet-text">${sample.excerpt}</span><span class="sheet-by">${pick(sample, 'title', req.lang)}, ${authorNames(sample, req)}</span></a>`}
      </section>
      ${hasDemo && html`<p class="note">${t('demoLibrary')}</p>`}
      <section>
        <div class="head"><h2>${t('newest')}</h2>${total > 0 && html`<a href="${base}/library">${t('allScripts')} (${total})</a>`}</div>
        ${rows.length ? scriptGrid(rows, req) : html`<p class="empty">${t('emptyLibrary')}</p>`}
      </section>
      ${counts.length > 0 && html`<section><h2>${t('byGenre')}</h2>
        <ul class="genres">${counts.map((c) => html`<li><a class="g-${c.g}" href="${base}/library?genre=${c.g}">${t(`g_${c.g}` as Key)} <span>${c.n}</span></a></li>`)}</ul></section>`}
      <section class="offer">
        <h2>${t('submitTitle')}</h2>
        <div><p>${t('submitText')}</p><a class="btn" href="${base}/submit">${t('submitNav')}</a></div>
      </section>`, { description: t('heroText') }));
  });

  app.get('/library', async (req: Req, reply) => {
    const t = translator(req.lang);
    const q = (name: string) => String([req.query[name] ?? ''].flat()[0]).trim().slice(0, 100);
    const code = (name: string, allowed: string[]) => (allowed.includes(q(name)) ? q(name) : '');
    const year = (name: string) => (/^\d{4}$/.test(q(name)) ? Number(q(name)) : 0);
    const f = {
      q: q('q'), genre: code('genre', genres), format: code('format', formats), language: code('language', scriptLanguages),
      from: year('from'), to: year('to'), sort: code('sort', ['new', 'popular', 'year']),
    };
    const page = pageNumber(q('page'));
    const { rows, total, pages } = await findScripts(f, page, PER_PAGE);
    const filtered = !!(f.q || f.genre || f.format || f.language || f.from || f.to);
    return send(reply, layout(req, html`
      <h1>${t('library')}</h1>
      <div class="catalog">
        <form class="filters" role="search">
          ${field('q', t('search'), { type: 'search', value: f.q, max: 100, hint: t('searchPlaceholder') })}
          <details class="more"${(filtered || f.sort) && html` open`}><summary>${t('filters')}</summary><div>
          ${select('genre', t('genre'), options('g', genres, t), { value: f.genre, empty: t('any') })}
          ${select('format', t('format'), options('f', formats, t), { value: f.format, empty: t('any') })}
          ${select('language', t('scriptLanguage'), options('l', scriptLanguages, t), { value: f.language, empty: t('any') })}
          <div class="pair">${field('from', t('yearFrom'), { type: 'number', value: f.from || '', min: 1900, max: 2100 })}
          ${field('to', t('yearTo'), { type: 'number', value: f.to || '', min: 1900, max: 2100 })}</div>
          ${select('sort', t('sort'), options('sort', ['new', 'popular', 'year'], t), { value: f.sort })}
          </div></details>
          <button class="btn">${t('apply')}</button>
          ${filtered && html`<a href="/${req.lang}/library">${t('reset')}</a>`}
        </form>
        <div>
          <p class="count" role="status">${t('found', { n: total })}</p>
          ${rows.length ? scriptGrid(rows, req)
            : filtered || page > 1 ? html`<div class="empty"><strong>${t('nothing')}</strong><p>${t('nothingHint')}</p></div>`
            : html`<p class="empty">${t('emptyLibrary')}</p>`}
          ${pager(req, page, pages)}
        </div>
      </div>`, { title: t('library'), description: t('heroText'), noindex: filtered }));
  });

  app.get('/scripts/:slug', async (req: Req, reply) => {
    const t = translator(req.lang), base = `/${req.lang}`;
    const s = await one(`${scriptSelect} where s.slug = $1 and s.published_at is not null`, [req.params.slug]);
    if (!s) throw new HttpError(404);
    const title = pick(s, 'title', req.lang), logline = pick(s, 'logline', req.lang), synopsis = pick(s, 'synopsis', req.lang);
    const facts: [string, unknown][] = [
      [t('director'), s.director], [t('studio'), s.studio], [t('filmYear'), s.film_year], [t('format'), t(`f_${s.format}` as Key)],
      [t('genres'), s.genres.map((g: string) => t(`g_${g}` as Key)).join(', ')],
      [t('filmLink'), s.film_url && html`<a href="${s.film_url}" rel="nofollow noopener">${new URL(s.film_url).hostname}</a>`],
    ];
    const verified = !!req.user?.email_verified_at;
    return send(reply, layout(req, html`
      ${s.is_demo && html`<p class="note">${t('demoScript')}</p>`}
      <article class="script">
        <div class="side">
          ${cover(s, req)}
          <form method="post" action="${base}/scripts/${s.slug}/download"><button class="btn">${t('downloadPdf')}</button></form>
          <p class="hint">${!req.user ? t('downloadLogin') : !verified ? t('downloadVerify') : t('downloadUse')}</p>
          <dl class="facts small"><dt>${t('pages')}</dt><dd>${s.pages}</dd><dt>${t('scriptLanguage')}</dt><dd>${t(`l_${s.language}` as Key)}</dd><dt>${t('downloadsCount')}</dt><dd>${s.downloads}</dd></dl>
        </div>
        <div class="main">
          <h1>${title}</h1>
          <p class="by">${t('authors')}: ${s.authors.map((a: any, i: number) => html`${i > 0 && ', '}<a href="${base}/authors/${a.slug}">${pick(a, 'name', req.lang)}</a>`)}</p>
          ${logline && html`<p class="logline">${logline}</p>`}
          ${synopsis && html`<h2>${t('synopsis')}</h2>${paragraphs(synopsis)}`}
          ${s.excerpt && html`<h2>${t('excerpt')}</h2><pre class="excerpt" tabindex="0">${s.excerpt}</pre>`}
          <h2>${t('aboutFilm')}</h2>
          <dl class="facts">${facts.filter(([, v]) => v).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>
        </div>
      </article>`, { title, description: logline, noindex: s.is_demo }));
  });

  // POST, чтобы предзагрузка ссылок и чужие сайты не накручивали историю.
  app.post('/scripts/:slug/download', async (req: Req, reply) => {
    const page = `/${req.lang}/scripts/${req.params.slug}`;
    const s = await one(`${scriptSelect} where s.slug = $1 and s.published_at is not null`, [req.params.slug]);
    if (!s) throw new HttpError(404);
    if (!req.user) return reply.redirect(`/${req.lang}/login?next=${encodeURIComponent(page)}`, 303);
    if (!req.user.email_verified_at) return reply.redirect(`/${req.lang}/check-mail`, 303);
    const title = pick(s, 'title', req.lang);
    const stream = openFile(s.file_id);
    await new Promise((ok, fail) => stream.once('open', ok).once('error', fail)); // запись в историю только если файл есть
    await pool.query('insert into downloads (user_id, script_id, script_title) values ($1,$2,$3)', [req.user.id, s.id, title]);
    return reply.type('application/pdf').header('content-length', s.size).header('cache-control', 'private, no-store')
      .header('content-disposition', attachment(`${title} (${s.film_year}).pdf`)).send(stream);
  });

  app.get('/authors/:slug', async (req: Req, reply) => {
    const t = translator(req.lang);
    const a = await one('select * from authors where slug = $1', [req.params.slug]);
    const rows = a && await many(`${scriptSelect} join script_authors x on x.script_id = s.id and x.author_id = $1 where s.published_at is not null order by s.film_year desc`, [a.id]);
    if (!a || !rows?.length) throw new HttpError(404);
    const name = pick(a, 'name', req.lang);
    return send(reply, layout(req, html`
      ${a.is_demo && html`<p class="note">${t('demoScript')}</p>`}
      <h1>${name}</h1>
      <div class="prose">${paragraphs(pick(a, 'bio', req.lang))}</div>
      <h2>${t('otherByAuthor')}</h2>${scriptGrid(rows, req)}`, { title: name, noindex: a.is_demo }));
  });

  for (const page of ['about', 'terms', 'privacy'] as const) {
    app.get(`/${page}`, async (req: Req, reply) =>
      send(reply, layout(req, html`<article class="prose">${legalPage(page, req.lang)}</article>`, { title: translator(req.lang)(page) })));
  }
}

export const preferredLang = (header: string | undefined, cookie: string | undefined) => {
  if (isLang(cookie)) return cookie;
  for (const part of (header ?? '').split(',')) {
    const code = part.trim().slice(0, 2).toLowerCase();
    if (isLang(code)) return code;
  }
  return 'kk';
};
