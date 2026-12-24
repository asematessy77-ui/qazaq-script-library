import type { FastifyReply, FastifyRequest } from 'fastify';
import { type Row } from './db.ts';
import { Html } from './html.ts';
import { type Key, type Lang, tr } from './i18n.ts';
import type { Upload } from './storage.ts';

declare module 'fastify' {
  interface FastifyRequest {
    lang: Lang;
    user: Row | null;
  }
}

export type Req = FastifyRequest<{ Params: Record<string, string>; Querystring: Record<string, string | string[]>; Body: unknown }>;
export type T = (key: Key, vars?: Record<string, string | number>) => string;
export type Errors = Record<string, string>;

export const translator = (lang: Lang): T => (key, vars) => tr(lang, key, vars);

export class HttpError extends Error {
  readonly statusCode: number;
  constructor(statusCode: number) { super(String(statusCode)); this.statusCode = statusCode; }
}

export const send = (reply: FastifyReply, page: Html, status = 200) =>
  reply.code(status).type('text/html; charset=utf-8').header('cache-control', 'private, no-store').send(page.text);

export const isTeam = (u: Row | null) => u?.role === 'moderator' || u?.role === 'admin';

/** Поля формы: одиночные строки и списки, лишние пробелы убраны. */
export class Form {
  readonly raw: Record<string, unknown>;
  readonly files: Record<string, Upload>;
  constructor(raw: Record<string, unknown>, files: Record<string, Upload> = {}) { this.raw = raw; this.files = files; }
  str(name: string, max = 300): string {
    const v = this.raw[name];
    const s = Array.isArray(v) ? v[0] : v;
    return typeof s === 'string' ? s.replaceAll('\0', '').replace(/\r\n/g, '\n').trim().slice(0, max) : '';
  }
  list(name: string): string[] {
    const v = this.raw[name];
    return (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string');
  }
  has(name: string) { return this.str(name) !== ''; }
}

export async function readForm(req: FastifyRequest): Promise<Form> {
  if (!req.isMultipart()) return new Form((req.body ?? {}) as Record<string, unknown>);
  const raw: Record<string, unknown> = {};
  const files: Record<string, Upload> = {};
  for await (const part of req.parts()) {
    if (part.type === 'file') {
      const data = await part.toBuffer(); // превышение размера: ошибка 413
      if (part.filename && data.length) files[part.fieldname] = { filename: part.filename, data };
    } else {
      const prev = raw[part.fieldname];
      raw[part.fieldname] = prev === undefined ? part.value : [prev, part.value].flat();
    }
  }
  return new Form(raw, files);
}

export const uuid = (s: string | undefined): string => {
  if (!s || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s)) throw new HttpError(404);
  return s;
};

export const isHttpUrl = (s: string) => {
  try { return ['http:', 'https:'].includes(new URL(s).protocol); } catch { return false; }
};

/** Имя файла для скачивания, безопасное для заголовка и любых алфавитов. */
export const attachment = (name: string) =>
  `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))}`;

export const pageNumber = (v: unknown) => Math.min(Math.max(Number.parseInt(String(v ?? '1'), 10) || 1, 1), 10_000);
