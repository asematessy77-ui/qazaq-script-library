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
  return html`<!doctype html>
<html lang="${req.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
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
<header class="top">
  <a class="brand" href="${base}">Qazaq Script Library</a>
  <nav class="desk">${nav}</nav>
  <div class="desk personal">${personal}</div>
  <div class="langs desk">${langLinks}</div>
  <details class="mob"><summary>${t('menu')}</summary><div>${nav}${personal}<div class="langs">${langLinks}</div></div></details>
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
</body>
</html>`;
}

/** Обложка: лист цветной бумаги, которой в кино помечают редакции сценария. Цвет задаёт жанр. */
export const cover = (s: Row, req: Req) => {
  const t = translator(req.lang);
  return html`<span class="cover g-${s.genres[0]}">
    ${s.is_demo && html`<span class="tag">${t('demo')}</span>`}
    <span class="cover-title">${pick(s, 'title', req.lang)}</span>
    <span class="cover-kind">${t('screenplay')}</span>
    <span class="cover-by">${authorNames(s, req)}</span>
  </span>`;
};

export const authorNames = (s: Row, req: Req) => (s.authors as Row[]).map((a) => pick(a, 'name', req.lang)).join(', ');

export const scriptGrid = (scripts: Row[], req: Req) => {
  const t = translator(req.lang);
  return html`<ul class="grid">${scripts.map((s) => html`<li>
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
