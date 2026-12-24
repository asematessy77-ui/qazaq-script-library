import { art } from './art.ts';
import type { Row } from './db.ts';
import { html, Html } from './html.ts';
import { isKey, type Key, langNames, langs, pick } from './i18n.ts';
import { type Errors, isTeam, type Req, type T, translator } from './web.ts';

export type PageOptions = { title?: string; description?: string; wide?: boolean; noindex?: boolean };

const switchLang = (req: Req, lang: string) => {
  // ok/err: разовые сообщения, token: секрет. В ссылки их не переносим.
  const [path, query] = req.url.split('?');
  const q = new URLSearchParams(query);
  for (const k of ['ok', 'err']) q.delete(k);
  return path!.replace(/^\/[a-z]{2}(?=\/|$)/, `/${lang}`) + (q.size ? `?${q}` : '');
};

const icon = (d: string) => html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const icons = {
  home: icon('M4 11l8-7 8 7v8a1.500 1.500 0 0 1-1.500 1.500H15v-6H9v6H5.500A1.500 1.500 0 0 1 4 19Z'),
  library: icon('M5 4h3v16H5ZM10.500 4h3v16h-3ZM16 5l2.900-.8 3.600 15-2.900.8Z'),
  plus: icon('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 8v8M8 12h8'),
  person: icon('M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4.500 20.500c.6-4 3.700-6 7.500-6s6.900 2 7.500 6'),
  admin: icon('M4 7h9M17 7h3M4 17h3M11 17h9M15 4.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400ZM9 14.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400Z'),
};

export function layout(req: Req, body: Html, { title, description, noindex }: PageOptions = {}): Html {
  const t = translator(req.lang);
  const base = `/${req.lang}`;
  const at = (p: string) => (req.url.split('?')[0]!.startsWith(base + p) ? html` aria-current="page"` : '');
  const name = 'QAZAQ SCRIPT LIBRARY';
  const flash = (kind: 'ok' | 'err') => {
    const key = `${kind}_${String(req.query?.[kind] ?? '')}`;
    return isKey(key) ? html`<p class="flash ${kind}" role="status">${t(key)}</p>` : '';
  };
  const nav = html`
    <a href="${base}/library"${at('/library')}>${t('library')}</a>
    <a href="${base}/submit"${at('/submit')}>${t('submitNav')}</a>
    <a href="${base}/about"${at('/about')}>${t('about')}</a>`;
  const personal = req.user
    ? html`${isTeam(req.user) && html`<a href="${base}/admin"${at('/admin')}>${t('adminPanel')}</a>`}
        <a href="${base}/account"${at('/account')}>${t('account')}</a>
        <form method="post" action="${base}/logout"><button class="link">${t('logout')}</button></form>`
    : html`<a href="${base}/login"${at('/login')}>${t('login')}</a>
        <a href="${base}/register"${at('/register')}>${t('register')}</a>`;
  const langLinks = langs.map((l) => html`<a href="${switchLang(req, l)}" hreflang="${l}" lang="${l}"${l === req.lang ? html` aria-current="true"` : ''} title="${langNames[l]}">${{ kk: 'Қаз', ru: 'Рус', en: 'Eng' }[l]}</a>`);
  const path = req.url.split('?')[0]!;
  const tabs: [string, Html, string][] = [['', icons.home, t('tabHome')], ['/library', icons.library, t('library')], ['/submit', icons.plus, t('tabSubmit')],
    ...(isTeam(req.user) ? [['/admin', icons.admin, t('tabAdmin')] as [string, Html, string]] : []),
    req.user ? ['/account', icons.person, t('tabAccount')] : ['/login', icons.person, t('login')]];
  return html`<!doctype html>
<html lang="${req.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title ? `${title} | ${name}` : name}</title>
${description && html`<meta name="description" content="${description}">`}
${noindex
    ? html`<meta name="robots" content="noindex">`
    : langs.map((l) => html`<link rel="alternate" hreflang="${l}" href="${switchLang(req, l)}">`)}
<link rel="icon" href="/static/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/static/style.css">
<script src="/static/app.js" defer></script>
</head>
<body>
<a class="skip" href="#main">${t('skip')}</a>
<header class="top glass">
  <a class="brand" href="${base}">Qazaq Script Library</a>
  <nav class="desk">${nav}</nav>
  <div class="desk personal">${personal}</div>
  <div class="langs desk">${langLinks}</div>
</header>
<main id="main">
${flash('ok')}${flash('err')}
${body}
</main>
<footer>
  <span>Qazaq Script Library</span>
  <a href="${base}/about">${t('about')}</a>
  <a href="${base}/terms">${t('terms')}</a>
  <a href="${base}/privacy">${t('privacy')}</a>
</footer>
<nav class="tabbar glass" aria-label="${t('menu')}">${tabs.map(([p, icon, label]) => html`<a href="${base}${p}"${(p ? at(p) : path === base) && html` aria-current="page"`}>${icon}<span>${label}</span></a>`)}</nav>
</body>
</html>`;
}

/** Постер: рисованная сцена, название и автор. */
export const cover = (s: Row, req: Req) => {
  const t = translator(req.lang);
  return html`<span class="cover">${art(s.genres[0], s.slug)}
    ${s.is_demo && html`<span class="tag">${t('demo')}</span>`}
    <span class="cover-title">${pick(s, 'title', req.lang)}</span>
    <span class="cover-by">${authorNames(s, req)}</span>
  </span>`;
};

export const authorNames = (s: Row, req: Req) => (s.authors as Row[]).map((a) => pick(a, 'name', req.lang)).join(', ');

export const scriptGrid = (scripts: Row[], req: Req, shelf = false) => {
  const t = translator(req.lang);
  return html`<ul class="${shelf ? 'shelf' : 'grid'}">${scripts.map((s) => html`<li>
    <a href="/${req.lang}/scripts/${s.slug}">${cover(s, req)}
      <span class="under"><strong>${pick(s, 'title', req.lang)}</strong>
      <span>${s.film_year}, ${t(`g_${s.genres[0]}` as Key).toLowerCase()}</span></span></a>
  </li>`)}</ul>`;
};

export const statusBadge = (s: Row, t: T, forTeam = false) =>
  s.withdrawn_at
    ? html`<span class="status s-rejected">${t('withdrawn')}</span>`
    : html`<span class="status s-${s.status}">${t(forTeam && s.status === 'new' ? 'a_new' : (`st_${s.status}` as Key))}</span>`;

// ---- Элементы форм ----

type FieldOptions = {
  type?: string; value?: unknown; hint?: string; error?: string | undefined; required?: boolean; optional?: string;
  autocomplete?: string; rows?: number; max?: number; accept?: string; min?: number;
};

export function field(name: string, label: string, o: FieldOptions = {}): Html {
  const described = [o.hint && `${name}-h`, o.error && `${name}-e`].filter(Boolean).join(' ');
  const attrs = html`id="${name}" name="${name}"${o.required && html` required`}${described && html` aria-describedby="${described}"`}${o.error && html` aria-invalid="true"`}${o.autocomplete && html` autocomplete="${o.autocomplete}"`}`;
  const limit = o.type === 'number' || o.type === 'file' ? '' : html` maxlength="${o.max ?? 300}"`;
  const control = o.rows
    ? html`<textarea ${attrs} rows="${o.rows}"${limit}>${o.value}</textarea>`
    : html`<input ${attrs} type="${o.type ?? 'text'}"${limit}${o.type !== 'file' && html` value="${o.value ?? ''}"`}${o.accept && html` accept="${o.accept}"`}${o.min !== undefined && html` min="${o.min}"`}${o.type === 'number' && o.max !== undefined && html` max="${o.max}"`}>`;
  return html`<div class="field"><label for="${name}">${label}${o.optional && html` <span class="opt">${o.optional}</span>`}</label>
    ${o.hint && html`<span class="hint" id="${name}-h">${o.hint}</span>`}${control}
    ${o.error && html`<span class="error" id="${name}-e">${o.error}</span>`}</div>`;
}

export function select(name: string, label: string, options: [string, string][], o: { value?: string; empty?: string; error?: string | undefined; required?: boolean } = {}): Html {
  return html`<div class="field"><label for="${name}">${label}</label>
    <select id="${name}" name="${name}"${o.required && html` required`}${o.error && html` aria-invalid="true" aria-describedby="${name}-e"`}>
    ${o.empty !== undefined && html`<option value="">${o.empty}</option>`}
    ${options.map(([v, text]) => html`<option value="${v}"${v === o.value && html` selected`}>${text}</option>`)}</select>
    ${o.error && html`<span class="error" id="${name}-e">${o.error}</span>`}</div>`;
}

export const check = (name: string, label: unknown, o: { value?: string; checked?: boolean; error?: string | undefined; required?: boolean; type?: 'checkbox' | 'radio' } = {}) =>
  html`<div class="check"><label><input type="${o.type ?? 'checkbox'}" name="${name}" value="${o.value ?? '1'}"${o.checked && html` checked`}${o.required && html` required`}${o.error && html` aria-invalid="true"`}> <span>${label}</span></label>
  ${o.error && html`<span class="error">${o.error}</span>`}</div>`;

export const options = (prefix: string, codes: string[], t: T): [string, string][] => codes.map((c) => [c, t(`${prefix}_${c}` as Key)]);

export const errorSummary = (errors: Errors, t: T) =>
  Object.keys(errors).length ? html`<p class="flash err" role="alert">${errors._ ?? t('err_check')}</p>` : '';

export function pager(req: Req, page: number, pageCount: number): Html | '' {
  if (pageCount < 2) return '';
  const t = translator(req.lang);
  const [path, query] = req.url.split('?');
  const href = (n: number) => { const q = new URLSearchParams(query); q.set('page', String(n)); return `${path}?${q}`; };
  return html`<nav class="pager">${page > 1 && html`<a class="btn quiet" href="${href(page - 1)}" rel="prev">${t('prev')}</a>`}
    <span>${t('pageOf', { n: page, m: pageCount })}</span>
    ${page < pageCount && html`<a class="btn quiet" href="${href(page + 1)}" rel="next">${t('next')}</a>`}</nav>`;
}

export const table = (head: string[], rows: unknown[][], empty: string) => rows.length
  ? html`<div class="scroll"><table><thead><tr>${head.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead>
    <tbody>${rows.map((r) => html`<tr>${r.map((c) => html`<td>${c}</td>`)}</tr>`)}</tbody></table></div>`
  : html`<p class="empty">${empty}</p>`;
