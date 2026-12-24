import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { config } from './config.ts';
import { type Db, many } from './db.ts';

/** Каталог закрыт от веба: файлы отдают только обработчики с проверкой прав. */
const pathOf = (id: string) => path.join(config.storageDir, id.slice(0, 2), id);

export type Upload = { filename: string; data: Buffer };

/** Определяет тип по содержимому, расширению не доверяет. */
function sniff(data: Buffer): string | null {
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

export type CheckedFile = Upload & { mime: string; pages: number | null };

export async function checkFile(upload: Upload, allowImages: boolean): Promise<CheckedFile | null> {
  const mime = sniff(upload.data);
  if (!mime || (mime !== 'application/pdf' && !allowImages)) return null;
  if (mime !== 'application/pdf') return { ...upload, mime, pages: null };
  try {
    const doc = await PDFDocument.load(upload.data, { updateMetadata: false });
    const pages = doc.getPageCount();
    return pages > 0 ? { ...upload, mime, pages } : null;
  } catch {
    return null; // повреждён или защищён паролем
  }
}

export async function saveFile(db: Db, file: CheckedFile): Promise<string> {
  const id = randomUUID();
  await mkdir(path.dirname(pathOf(id)), { recursive: true });
  await writeFile(pathOf(id), file.data, { flag: 'wx', mode: 0o600 });
  try {
    await db.query(
      'insert into files (id, original_name, mime, size, sha256, pages) values ($1,$2,$3,$4,$5,$6)',
      [id, file.filename.slice(0, 200), file.mime, file.data.length, createHash('sha256').update(file.data).digest('hex'), file.pages],
    );
  } catch (e) {
    await rm(pathOf(id), { force: true });
    throw e;
  }
  return id;
}

export const openFile = (id: string) => createReadStream(pathOf(id));

/** Убирает с диска файлы, записи о которых откатились вместе с транзакцией. */
export const removeStored = (ids: string[]) => Promise.all(ids.map((id) => rm(pathOf(id), { force: true })));

/** Удаляет файлы, на которые больше ничто не ссылается. Вызывать после фиксации транзакции. */
export async function sweepFiles(ids: (string | null | undefined)[]) {
  const candidates = ids.filter((x): x is string => !!x);
  if (!candidates.length) return;
  const gone = await many(
    `delete from files f where id = any($1::uuid[])
       and not exists (select 1 from scripts where file_id = f.id)
       and not exists (select 1 from submissions where script_file_id = f.id or rights_file_id = f.id)
     returning id`, [candidates]);
  for (const { id } of gone) await rm(pathOf(id), { force: true });
}
