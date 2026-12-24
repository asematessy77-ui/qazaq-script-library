import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { config } from './config.ts';
import { type Key, type Lang, tr } from './i18n.ts';

const smtp = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null;

/** Без SMTP (только при разработке) письмо сохраняется файлом в var/mail. */
export async function sendMail(to: string, subject: string, text: string) {
  if (smtp) {
    await smtp.sendMail({ from: config.mailFrom, to, subject, text });
    return;
  }
  await mkdir(config.mailDir, { recursive: true });
  const file = path.join(config.mailDir, `${Date.now()}-${to.replace(/[^a-z0-9@._-]/gi, '_')}.txt`);
  await writeFile(file, `To: ${to}\nSubject: ${subject}\n\n${text}\n`);
}

/** Письмо по шаблону из словаря. Сбой почты не должен ломать уже выполненное действие. */
export async function notify(to: string, lang: Lang, subject: Key, body: Key, vars: Record<string, string> = {}): Promise<boolean> {
  try {
    await sendMail(to, tr(lang, subject, vars), `${tr(lang, body, vars)}\n\nQAZAQ SCRIPT LIBRARY\n${config.baseUrl}`);
    return true;
  } catch (e) {
    console.error('Письмо не отправлено:', (e as Error).message);
    return false;
  }
}
