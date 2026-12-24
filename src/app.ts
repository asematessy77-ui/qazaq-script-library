import path from 'node:path';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import statics from '@fastify/static';
import Fastify from 'fastify';
import { sessionUser } from './auth.ts';
import { config } from './config.ts';
import { pool } from './db.ts';
import { html } from './html.ts';
import { isLang, type Key } from './i18n.ts';
import accountRoutes from './routes/account.ts';
import adminRoutes from './routes/admin.ts';
import publicRoutes, { preferredLang } from './routes/public.ts';
import submitRoutes from './routes/submit.ts';
import { HttpError, type Req, send, translator } from './web.ts';
import { layout } from './views.ts';

export async function buildApp() {
  // Журнал запросов выключен: в адресах подтверждения и сброса есть секретные токены.
  const app = Fastify({ logger: { level: 'error' }, trustProxy: config.trustProxy, routerOptions: { ignoreTrailingSlash: true } });
  app.decorateRequest('lang', 'kk');
  app.decorateRequest('user', null);

  await app.register(cookie);
  await app.register(formbody);
  await app.register(multipart, { limits: { fileSize: config.maxPdfBytes, files: 2, fields: 60, fieldSize: 100_000 } });
  await app.register(rateLimit, { global: false });
  await app.register(statics, { root: path.join(config.root, 'public'), prefix: '/static/', maxAge: config.production ? '1h' : 0 });

  const origin = new URL(config.baseUrl).origin;

  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'content-security-policy': "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; font-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      ...(config.production ? { 'strict-transport-security': 'max-age=31536000' } : {}),
    });
    const segment = req.url.split(/[/?]/)[1];
    req.lang = isLang(segment) ? segment : preferredLang(req.headers['accept-language'], req.cookies.qsl_lang);
    // Защита от CSRF: браузер всегда присылает Origin вместе с POST.
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== origin) throw new HttpError(403);
    if (req.url.startsWith('/static/')) return;
    const token = req.cookies.qsl_session;
    if (token) req.user = (await sessionUser(token)) ?? null;
  });

  app.setErrorHandler(async (error: any, req, reply) => {
    const status: number = error.statusCode ?? 500;
    if (status >= 500) console.error(error); // без адреса запроса: в нём может быть токен
    return errorPage(req as Req, reply, status, status === 413 ? 'err_toolarge' : status === 409 ? 'err_transition' : undefined);
  });
  app.setNotFoundHandler(async (req, reply) => errorPage(req as Req, reply, 404));

  const errorPage = (req: Req, reply: any, status: number, custom?: Key) => {
    const t = translator(req.lang);
    const known = [403, 404, 429].includes(status) ? status : 500;
    return send(reply, layout(req, html`<div class="narrow"><h1>${t(custom ?? (`e${known}` as Key))}</h1>${!custom && html`<p>${t(`e${known}t` as Key)}</p>`}<a class="btn" href="/${req.lang}">${t('toHome')}</a></div>`,
      { title: t(custom ?? (`e${known}` as Key)), noindex: true }), status);
  };

  app.get('/', async (req, reply) => reply.redirect(`/${preferredLang(req.headers['accept-language'], req.cookies.qsl_lang)}`, 302));
  app.get('/healthz', async () => { await pool.query('select 1'); return { ok: true }; });
  app.get('/robots.txt', async (_req, reply) => reply.type('text/plain').send('User-agent: *\nDisallow: /*/admin\nDisallow: /*/account\n'));

  await app.register(async (site) => {
    await site.register(publicRoutes);
    await site.register(accountRoutes);
    await site.register(submitRoutes);
    await site.register(adminRoutes, { prefix: '/admin' });
  }, { prefix: '/:lang(kk|ru|en)' });

  return app;
}
