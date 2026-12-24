import type { FastifyInstance, FastifyReply } from 'fastify';
import { checkPassword, createAuthToken, createSession, endSession, hashPassword, sessionDays, useAuthToken } from '../auth.ts';
import { art } from '../art.ts';
import { config } from '../config.ts';
import { many, one, pool, type Row, tx } from '../db.ts';
import { html } from '../html.ts';
import { accountTypes, formatDate, isLang, type Key, type Lang, occupations, pick } from '../i18n.ts';
import { notify } from '../mail.ts';
import { deleteScriptsOf } from '../scripts.ts';
import { sweepFiles } from '../storage.ts';
import { attachment, type Errors, Form, readForm, type Req, send, type T, translator } from '../web.ts';
import { check, errorSummary, field, layout, options, select, statusBadge, table } from '../views.ts';

const validEmail = (s: string) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;".]{2,}$/.test(s) && s.length <= 254;
const goodPassword = (s: string) => s.length >= 10 && s.length <= 200;
/** Пароль берём без обрезки, иначе длинный пароль молча изменился бы. */
const rawPassword = (f: Form) => (typeof f.raw.password === 'string' ? f.raw.password : '');
/** Возврат только на страницы этого же сайта. */
const safeNext = (s: unknown) => (typeof s === 'string' && /^\/(kk|ru|en)(\/[\w\-/]*)?$/.test(s) && !s.includes('//') ? s : '');

async function setSession(reply: FastifyReply, userId: string) {
  const token = await createSession(userId);
  // Без return: reply в Fastify thenable, и await на нём ждал бы отправки ответа.
  reply.setCookie('qsl_session', token, { path: '/', httpOnly: true, sameSite: 'lax', secure: config.production, maxAge: sessionDays * 86400 });
}

async function sendVerify(user: Row, lang: Lang, next = '') {
  const token = await createAuthToken(user.id, 'verify');
  const url = `${config.baseUrl}/${lang}/verify?token=${token}${next && `&next=${encodeURIComponent(next)}`}`;
  return notify(user.email, lang, 'm_verify_s', 'm_verify_b', { url });
}

const typeChoice = (value: string, e: Errors, t: T) => html`<fieldset class="field"><legend>${t('accountType')}</legend><div class="types">
  ${accountTypes.map((k) => html`<label class="type">${art(k === 'writer' ? 'history' : 'drama', `type-${k}`)}<input type="radio" name="account_type" value="${k}" required${value === k && html` checked`}${e.account_type && html` aria-invalid="true"`}>
    <strong>${t(`type_${k}`)}</strong><span>${t(`type_${k}_hint`)}</span></label>`)}</div>
  ${e.account_type && html`<span class="error">${e.account_type}</span>`}<span class="hint">${t('typeChange')}</span></fieldset>`;

/** Сценаристу вопрос о занятии не нужен: ответ уже известен, поле скрывает CSS. */
const occupationOf = (f: Form) => (f.str('account_type') === 'writer' ? 'screenwriter' : f.str('occupation'));

const profileFields = (v: (n: string) => string, e: Errors, t: T) => html`
  ${typeChoice(v('account_type'), e, t)}
  <div class="pair">${field('first_name', t('firstName'), { value: v('first_name'), error: e.first_name, required: true, autocomplete: 'given-name', max: 80 })}
  ${field('last_name', t('lastName'), { value: v('last_name'), error: e.last_name, required: true, autocomplete: 'family-name', max: 80 })}</div>
  <div class="for-reader">${select('occupation', t('occupation'), options('occ', occupations.filter((o) => o !== 'screenwriter'), t), { value: v('occupation'), empty: t('choose'), error: e.occupation })}</div>
  <div class="pair">${field('city', t('city'), { value: v('city'), optional: t('optional'), autocomplete: 'address-level2', max: 80 })}
  ${field('phone', t('phone'), { type: 'tel', value: v('phone'), optional: t('optional'), autocomplete: 'tel', max: 40 })}</div>`;

function checkProfile(f: Form, t: T): Errors {
  const e: Errors = {};
  for (const n of ['first_name', 'last_name']) if (!f.has(n)) e[n] = t('err_required');
  if (!accountTypes.some((k) => k === f.str('account_type'))) e.account_type = t('err_type');
  else if (!occupations.includes(occupationOf(f))) e.occupation = t('err_required');
  return e;
}

export default async function accountRoutes(app: FastifyInstance) {
  const limit = (max: number, minutes: number, byEmail = false) => ({ config: { rateLimit: {
    max, timeWindow: minutes * 60_000, hook: 'preHandler' as const,
    // Вуз часто сидит за одним IP, поэтому вход ограничиваем по паре «IP и почта».
    keyGenerator: (r: any) => `${r.ip}${byEmail ? `|${String(r.body?.email ?? '').toLowerCase().trim().slice(0, 254)}` : ''}`,
  } } });

  // ---- Регистрация ----
  const registerPage = (req: Req, f = new Form({}), e: Errors = {}) => {
    const t = translator(req.lang), base = `/${req.lang}`;
    // Кто пришёл со страницы подачи, скорее всего сценарист.
    const type = f.str('account_type') || (safeNext(req.query.next).endsWith('/submit') ? 'writer' : '');
    const doc = (page: string) => html` (<a href="${base}/${page}" target="_blank">${t('read')}</a>)`;
    return layout(req, html`<div class="narrow"><h1>${t('register')}</h1>${errorSummary(e, t)}
      <form method="post" class="form"><input type="hidden" name="next" value="${safeNext(f.str('next') || req.query.next)}">
        ${profileFields((n) => (n === 'account_type' ? type : f.str(n)), e, t)}
        ${field('email', t('email'), { type: 'email', value: f.str('email'), error: e.email, required: true, autocomplete: 'email', hint: t('contactsPrivate') })}
        ${field('password', t('password'), { type: 'password', error: e.password, required: true, autocomplete: 'new-password', hint: t('passwordHint') })}
        ${check('consent_data', html`${t('consentData')}${doc('privacy')}`, { error: e.consent_data, required: true, checked: f.has('consent_data') })}
        ${check('consent_terms', html`${t('consentTerms')}${doc('terms')}`, { error: e.consent_terms, required: true, checked: f.has('consent_terms') })}
        <button class="btn">${t('createAccount')}</button>
      </form><p>${t('haveAccount')} <a href="${base}/login">${t('login')}</a></p></div>`, { title: t('register'), noindex: true });
  };
  app.get('/register', async (req: Req, reply) => (req.user ? reply.redirect(`/${req.lang}/account`) : send(reply, registerPage(req))));

  const mailSent = (req: Req, email: string, key: Key) => {
    const t = translator(req.lang);
    return layout(req, html`<div class="narrow"><h1>${t('checkMail')}</h1><p>${t(key, { email })}</p></div>`, { title: t('checkMail'), noindex: true });
  };

  app.post('/register', limit(60, 60), async (req: Req, reply) => {
    const t = translator(req.lang), f = await readForm(req);
    const e = checkProfile(f, t), email = f.str('email').toLowerCase(), password = rawPassword(f);
    if (!validEmail(email)) e.email = t('err_email');
    if (!goodPassword(password)) e.password = t('err_password');
    for (const c of ['consent_data', 'consent_terms']) if (!f.has(c)) e[c] = t('err_consent');
    if (Object.keys(e).length) return send(reply, registerPage(req, f, e), 422);

    const hash = await hashPassword(password);
    const user = await tx(async (db) => {
      const row = await one(
        `insert into users (email, password_hash, first_name, last_name, phone, city, occupation, locale, account_type)
         values ($1,$2,$3,$4,nullif($5,''),nullif($6,''),$7,$8,$9) on conflict (email) do nothing returning *`,
        [email, hash, f.str('first_name', 80), f.str('last_name', 80), f.str('phone', 40), f.str('city', 80), occupationOf(f), req.lang, f.str('account_type')], db);
      if (row) await db.query(`insert into consents (user_id, kind, doc_version) values ($1,'personal_data',$2), ($1,'terms',$2)`, [row.id, config.docVersion]);
      return row;
    });
    // Ответ одинаковый, занят адрес или нет: иначе форма выдавала бы, кто зарегистрирован.
    const next = safeNext(f.str('next')) || `/${req.lang}/${f.str('account_type') === 'writer' ? 'submit' : 'library'}`;
    if (user) await sendVerify(user, req.lang, next);
    else await notify(email, req.lang, 'm_exists_s', 'm_exists_b', { url: `${config.baseUrl}/${req.lang}/login` });
    return send(reply, mailSent(req, email, 'checkMailVerify'));
  });

  // Подтверждение нажатием кнопки: почтовые сканеры открывают ссылки сами и сожгли бы одноразовый токен.
  app.get('/verify', async (req: Req, reply) => {
    const t = translator(req.lang);
    return send(reply, layout(req, html`<div class="narrow"><h1>${t('verifyTitle')}</h1><p>${t('verifyText')}</p>
      <form method="post"><input type="hidden" name="token" value="${req.query.token}"><input type="hidden" name="next" value="${safeNext(req.query.next)}">
      <button class="btn">${t('verifyButton')}</button></form></div>`, { title: t('verifyTitle'), noindex: true }));
  });

  const badLink = (req: Req, href: string) => {
    const t = translator(req.lang);
    return layout(req, html`<div class="narrow"><h1>${t('linkBad')}</h1><p>${t('linkBadText')}</p><a class="btn" href="/${req.lang}/${href}">${t('sendLink')}</a></div>`, { title: t('linkBad'), noindex: true });
  };

  app.post('/verify', limit(30, 15), async (req: Req, reply) => {
    const f = await readForm(req);
    const id = await useAuthToken(f.str('token'), 'verify');
    if (!id) return send(reply, badLink(req, 'check-mail'), 410);
    await pool.query('update users set email_verified_at = coalesce(email_verified_at, now()) where id = $1', [id]);
    const next = safeNext(f.str('next')) || `/${req.lang}/account`;
    // Не входим автоматически: ссылку мог открыть не тот, кто задал пароль.
    return reply.redirect(req.user?.id === id ? `${next}?ok=verified` : `/${req.lang}/login?ok=verified&next=${encodeURIComponent(next)}`, 303);
  });

  app.get('/check-mail', async (req: Req, reply) => {
    const t = translator(req.lang);
    if (!req.user) return reply.redirect(`/${req.lang}/login?next=/${req.lang}/check-mail`);
    if (req.user.email_verified_at) return reply.redirect(`/${req.lang}/account`);
    return send(reply, layout(req, html`<div class="narrow"><h1>${t('verifyTitle')}</h1><p>${t('verifyNeeded')} <strong>${req.user.email}</strong></p>
      <form method="post" action="/${req.lang}/resend"><button class="btn">${t('resend')}</button></form></div>`, { title: t('verifyTitle'), noindex: true }));
  });

  app.post('/resend', limit(5, 60), async (req: Req, reply) => {
    if (!req.user) return reply.redirect(`/${req.lang}/login`, 303);
    const ok = req.user.email_verified_at || await sendVerify(req.user, req.lang);
    return reply.redirect(`/${req.lang}/check-mail?${ok ? 'ok=resent' : 'ok=mailfail'}`, 303);
  });

  // ---- Вход ----
  const loginPage = (req: Req, f = new Form({}), error?: string) => {
    const t = translator(req.lang), base = `/${req.lang}`, next = safeNext(f.str('next') || req.query.next);
    const q = next && `?next=${encodeURIComponent(next)}`;
    return layout(req, html`<div class="narrow"><h1>${t('login')}</h1>${error && errorSummary({ _: error }, t)}
      <form method="post" action="${base}/login" class="form"><input type="hidden" name="next" value="${next}">
        ${field('email', t('email'), { type: 'email', value: f.str('email'), required: true, autocomplete: 'username' })}
        ${field('password', t('password'), { type: 'password', required: true, autocomplete: 'current-password' })}
        <button class="btn">${t('login')}</button>
      </form><p><a href="${base}/forgot">${t('forgot')}</a></p><p>${t('noAccount')} <a href="${base}/register${q}">${t('register')}</a></p></div>`, { title: t('login'), noindex: true });
  };
  app.get('/login', async (req: Req, reply) => (req.user ? reply.redirect(`/${req.lang}/account`) : send(reply, loginPage(req))));

  app.post('/login', limit(10, 15, true), async (req: Req, reply) => {
    const t = translator(req.lang), f = await readForm(req);
    const user = await one('select * from users where email = $1', [f.str('email').toLowerCase()]);
    if (!await checkPassword(rawPassword(f), user?.password_hash)) return send(reply, loginPage(req, f, t('err_login')), 401);
    if (user!.blocked_at) return send(reply, loginPage(req, f, t('err_blocked')), 403);
    await setSession(reply, user!.id);
    return reply.redirect(safeNext(f.str('next')) || `/${req.lang}/${user!.email_verified_at ? 'account' : 'check-mail'}`, 303);
  });

  app.post('/logout', async (req: Req, reply) => {
    if (req.cookies.qsl_session) await endSession(req.cookies.qsl_session);
    return reply.clearCookie('qsl_session', { path: '/' }).redirect(`/${req.lang}`, 303);
  });

  // ---- Сброс пароля ----
  app.get('/forgot', async (req: Req, reply) => {
    const t = translator(req.lang);
    return send(reply, layout(req, html`<div class="narrow"><h1>${t('forgotTitle')}</h1><form method="post" class="form">
      ${field('email', t('email'), { type: 'email', required: true, autocomplete: 'email', value: req.user?.email })}
      <button class="btn">${t('sendLink')}</button></form></div>`, { title: t('forgotTitle'), noindex: true }));
  });
  app.post('/forgot', limit(5, 60, true), async (req: Req, reply) => {
    const email = (await readForm(req)).str('email').toLowerCase();
    const user = await one('select * from users where email = $1 and blocked_at is null', [email]);
    if (user) {
      const token = await createAuthToken(user.id, 'reset');
      void notify(email, req.lang, 'm_reset_s', 'm_reset_b', { url: `${config.baseUrl}/${req.lang}/reset?token=${token}` });
    }
    return send(reply, mailSent(req, email, 'checkMailReset'));
  });

  const resetPage = (req: Req, token: string, error?: string) => {
    const t = translator(req.lang);
    return layout(req, html`<div class="narrow"><h1>${t('newPassword')}</h1><form method="post" action="/${req.lang}/reset" class="form"><input type="hidden" name="token" value="${token}">
      ${field('password', t('newPassword'), { type: 'password', required: true, autocomplete: 'new-password', hint: t('passwordHint'), error })}
      <button class="btn">${t('savePassword')}</button></form></div>`, { title: t('newPassword'), noindex: true });
  };
  app.get('/reset', async (req: Req, reply) => send(reply, resetPage(req, String(req.query.token ?? ''))));
  app.post('/reset', limit(30, 15), async (req: Req, reply) => {
    const f = await readForm(req), password = rawPassword(f);
    if (!goodPassword(password)) return send(reply, resetPage(req, f.str('token'), translator(req.lang)('err_password')), 422);
    const hash = await hashPassword(password);
    const done = await tx(async (db) => {
      const id = await useAuthToken(f.str('token'), 'reset', db);
      if (!id) return false;
      // Ссылка пришла на почту, значит адрес заодно подтверждён. Все прежние входы закрываются.
      await db.query('update users set password_hash = $2, email_verified_at = coalesce(email_verified_at, now()) where id = $1', [id, hash]);
      await db.query('delete from sessions where user_id = $1', [id]);
      return true;
    });
    return done ? reply.redirect(`/${req.lang}/login?ok=password`, 303) : send(reply, badLink(req, 'forgot'), 410);
  });

  // ---- Кабинет ----
  await app.register(async (own) => {
    own.addHook('preHandler', async (req, reply) => {
      if (!req.user) return reply.redirect(`/${req.lang}/login?next=/${req.lang}/account`, 303);
    });

    const accountPage = async (req: Req, f?: Form, e: Errors = {}) => {
      const t = translator(req.lang), u = req.user!, base = `/${req.lang}`;
      const [downloads, submissions, consents] = await Promise.all([
        many(`select d.*, s.slug, s.published_at from downloads d left join scripts s on s.id = d.script_id where d.user_id = $1 order by d.created_at desc limit 100`, [u.id]),
        many('select * from submissions where user_id = $1 order by created_at desc', [u.id]),
        many('select * from consents where user_id = $1 and revoked_at is null order by kind', [u.id]),
      ]);
      // Сценаристу важнее его заявки, читателю его скачивания.
      const submissionsPart = html`<section><h2>${t('mySubmissions')}</h2>
          ${table([t('a_number'), t('title'), t('status'), t('date')], submissions.map((s) => [s.number, html`<a href="${base}/account/submissions/${s.id}">${pick(s, 'title', req.lang)}</a>`, statusBadge(s, t), formatDate(s.updated_at, req.lang)]), t('noSubmissions'))}
          <a class="btn quiet" href="${base}/submit">${t('submitNav')}</a></section>`;
      const downloadsPart = html`<section><h2>${t('myDownloads')}</h2>
          ${table([t('title'), t('date')], downloads.map((d) => [d.published_at ? html`<a href="${base}/scripts/${d.slug}">${d.script_title}</a>` : d.script_title, formatDate(d.created_at, req.lang, true)]), t('noDownloads'))}</section>`;
      return layout(req, html`<h1>${t('account')}</h1>${errorSummary(e, t)}
        ${!u.email_verified_at && html`<p class="note">${t('verifyNeeded')} <a href="${base}/check-mail">${t('resend')}</a></p>`}
        ${u.account_type === 'writer' ? [submissionsPart, downloadsPart] : [downloadsPart, submissions.length > 0 && submissionsPart]}
        <section class="narrow"><h2>${t('profile')}</h2><p>${t(`type_${u.account_type}` as Key)}, ${u.email}</p>
          <form method="post" action="${base}/account" class="form">${profileFields((n) => (f ? f.str(n) : (u[n] ?? '')), e, t)}
          <button class="btn">${t('save')}</button></form></section>
        <section class="narrow"><h2>${t('myData')}</h2>
          <ul class="plain">${consents.map((c) => html`<li>${t(`a_consent_${c.kind}` as Key)}. ${t('consentGiven', { date: formatDate(c.granted_at, req.lang) })}</li>`)}</ul>
          <p>${t('exportMyDataText')}</p><a class="btn quiet" href="${base}/account/data">${t('exportMyData')}</a>
          <form method="post" action="${base}/logout" class="out"><button class="btn quiet">${t('logout')}</button></form>
          <details class="danger"${e.password && html` open`}><summary>${t('deleteAccount')}</summary><p>${t('deleteText')}</p>
            <form method="post" action="${base}/account/delete" class="form">${field('password', t('deleteConfirm'), { type: 'password', required: true, autocomplete: 'current-password', error: e.password })}
            <button class="btn red">${t('deleteAccount')}</button></form></details></section>`, { title: t('account'), noindex: true });
    };
    own.get('/account', async (req: Req, reply) => send(reply, await accountPage(req)));

    own.post('/account', async (req: Req, reply) => {
      const f = await readForm(req), e = checkProfile(f, translator(req.lang));
      if (Object.keys(e).length) return send(reply, await accountPage(req, f, e), 422);
      await pool.query(`update users set first_name=$2, last_name=$3, phone=nullif($4,''), city=nullif($5,''), occupation=$6, locale=$7, account_type=$8 where id=$1`,
        [req.user!.id, f.str('first_name', 80), f.str('last_name', 80), f.str('phone', 40), f.str('city', 80), occupationOf(f), req.lang, f.str('account_type')]);
      return reply.redirect(`/${req.lang}/account?ok=saved`, 303);
    });

    own.get('/account/data', async (req: Req, reply) => {
      const id = req.user!.id;
      const data = {
        profile: await one('select email, first_name, last_name, phone, city, account_type, occupation, role, locale, email_verified_at, last_login_at, created_at from users where id = $1', [id]),
        consents: await many('select kind, doc_version, granted_at, revoked_at from consents where user_id = $1', [id]),
        downloads: await many('select script_title, created_at from downloads where user_id = $1 order by created_at', [id]),
        submissions: await many(`select s.number, s.status, s.title_kk, s.title_ru, s.title_en, s.logline, s.synopsis, s.authors, s.language, s.format, s.genres, s.film_year, s.director, s.studio, s.film_url,
            s.rights_basis, s.rights_comment, s.withdrawn_at, s.created_at, sf.original_name as script_file, rf.original_name as rights_file,
            (select json_agg(json_build_object('status', e.status, 'comment', e.comment, 'at', e.created_at) order by e.id) from submission_events e where e.submission_id = s.id) as history
          from submissions s join files sf on sf.id = s.script_file_id left join files rf on rf.id = s.rights_file_id where s.user_id = $1 order by s.number`, [id]),
      };
      return reply.type('application/json; charset=utf-8').header('cache-control', 'no-store')
        .header('content-disposition', attachment('qazaq-script-library-my-data.json')).send(JSON.stringify(data, null, 2));
    });

    own.post('/account/delete', limit(10, 15), async (req: Req, reply) => {
      const t = translator(req.lang), f = await readForm(req), u = req.user!;
      if (!await checkPassword(rawPassword(f), u.password_hash)) return send(reply, await accountPage(req, undefined, { _: t('err_wrongpass'), password: t('err_wrongpass') }), 422);
      const files = await tx(async (db) => {
        if (u.role === 'admin') {
          const admins = await many(`select id from users where role = 'admin' and blocked_at is null for update`, [], db);
          if (admins.length < 2) return null;
        }
        const rows = await many('select id, script_file_id, rights_file_id from submissions where user_id = $1', [u.id], db);
        const scriptFiles = await deleteScriptsOf(db, rows.map((r) => r.id));
        await db.query('delete from users where id = $1', [u.id]);
        return [...scriptFiles, ...rows.flatMap((r) => [r.script_file_id, r.rights_file_id])];
      });
      if (!files) return send(reply, await accountPage(req, undefined, { _: t('err_lastadmin') }), 409);
      await sweepFiles(files);
      return reply.clearCookie('qsl_session', { path: '/' }).redirect(`/${req.lang}?ok=deleted`, 303);
    });
  });

  app.addHook('onSend', async (req, reply) => {
    if (isLang(req.lang) && req.cookies.qsl_lang !== req.lang) {
      reply.setCookie('qsl_lang', req.lang, { path: '/', sameSite: 'lax', secure: config.production, maxAge: 365 * 86400 });
    }
  });
}
