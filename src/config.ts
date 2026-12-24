import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const envFile = path.join(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;
const production = env.NODE_ENV === 'production';

export const config = {
  root,
  production,
  port: Number(env.PORT ?? 3000),
  host: env.HOST ?? '127.0.0.1',
  baseUrl: (env.BASE_URL ?? `http://localhost:${env.PORT ?? 3000}`).replace(/\/$/, ''),
  databaseUrl: env.DATABASE_URL ?? 'postgres://localhost/qsl',
  storageDir: path.resolve(root, env.STORAGE_DIR ?? 'var/files'),
  mailDir: path.resolve(root, env.MAIL_DIR ?? 'var/mail'),
  smtpUrl: env.SMTP_URL ?? '',
  mailFrom: env.MAIL_FROM ?? 'QAZAQ SCRIPT LIBRARY <noreply@localhost>',
  moderationEmail: env.MODERATION_EMAIL ?? '',
  operatorName: env.OPERATOR_NAME ?? '',
  operatorContact: env.OPERATOR_CONTACT ?? '',
  trustProxy: env.TRUST_PROXY === '1',
  maxPdfBytes: 25 * 1024 * 1024,
  /** Версия текстов условий и политики. Меняйте при каждой правке текстов. */
  docVersion: '2026-12-draft',
};

/** Без этих настроек платформа в продакшене только делала бы вид, что работает. */
export function assertProductionConfig() {
  if (!production) return;
  const missing = [
    !config.baseUrl.startsWith('https://') && 'BASE_URL (https://…)',
    !config.smtpUrl && 'SMTP_URL',
    !env.MAIL_FROM && 'MAIL_FROM',
    !config.operatorName && 'OPERATOR_NAME',
    !config.operatorContact && 'OPERATOR_CONTACT',
  ].filter(Boolean);
  if (missing.length) throw new Error(`Не заданы настройки: ${missing.join(', ')}`);
}
