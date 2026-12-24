import writeExcelFile from 'write-excel-file/node';
import { many, type Row } from './db.ts';
import { type Key, type Lang, pick } from './i18n.ts';
import { type T, translator } from './web.ts';

type Column = { head: string; width: number; value: (r: Row) => unknown };
export const exportKinds = ['users', 'downloads', 'scripts', 'submissions'] as const;
export type ExportKind = (typeof exportKinds)[number];

const LIMIT = 200_000;

async function source(kind: ExportKind, lang: Lang, t: T): Promise<{ rows: Row[]; columns: Column[] }> {
  const code = (prefix: string, v: string) => (v ? t(`${prefix}_${v}` as Key) : '');
  const genreList = (r: Row) => r.genres.map((g: string) => code('g', g)).join(', ');
  switch (kind) {
    case 'users': return {
      rows: await many(`select u.*, (select count(*) from downloads d where d.user_id = u.id) as downloads,
        (select min(granted_at) from consents c where c.user_id = u.id and kind = 'personal_data' and revoked_at is null) as consent
        from users u order by u.created_at limit ${LIMIT}`),
      columns: [
        { head: t('lastName'), width: 20, value: (r) => r.last_name }, { head: t('firstName'), width: 20, value: (r) => r.first_name },
        { head: t('email'), width: 30, value: (r) => r.email }, { head: t('phone'), width: 18, value: (r) => r.phone },
        { head: t('city'), width: 16, value: (r) => r.city }, { head: t('a_type'), width: 14, value: (r) => code('type', r.account_type) }, { head: t('occupation'), width: 18, value: (r) => code('occ', r.occupation) },
        { head: t('a_role'), width: 16, value: (r) => code('role', r.role) }, { head: t('a_language'), width: 12, value: (r) => r.locale },
        { head: t('a_registered'), width: 18, value: (r) => r.created_at }, { head: t('a_verified'), width: 18, value: (r) => r.email_verified_at },
        { head: t('a_consent_personal_data'), width: 18, value: (r) => r.consent }, { head: t('a_lastLogin'), width: 18, value: (r) => r.last_login_at },
        { head: t('downloadsCount'), width: 14, value: (r) => r.downloads }, { head: t('a_blocked'), width: 18, value: (r) => r.blocked_at },
      ],
    };
    case 'downloads': return {
      rows: await many(`select d.*, u.first_name, u.last_name, u.email, u.occupation, u.city from downloads d left join users u on u.id = d.user_id order by d.id desc limit ${LIMIT}`),
      columns: [
        { head: t('date'), width: 18, value: (r) => r.created_at }, { head: t('title'), width: 36, value: (r) => r.script_title },
        { head: t('a_name'), width: 28, value: (r) => (r.email ? `${r.last_name} ${r.first_name}` : t('a_deletedUser')) }, { head: t('email'), width: 30, value: (r) => r.email },
        { head: t('occupation'), width: 18, value: (r) => code('occ', r.occupation) }, { head: t('city'), width: 16, value: (r) => r.city },
      ],
    };
    case 'scripts': return {
      rows: await many(`select s.*, f.pages, (select count(*) from downloads d where d.script_id = s.id) as downloads,
        coalesce((select json_agg(a order by sa.position) from script_authors sa join authors a on a.id = sa.author_id where sa.script_id = s.id), '[]') as authors
        from scripts s join files f on f.id = s.file_id order by s.created_at limit ${LIMIT}`),
      columns: [
        { head: t('title_kk'), width: 28, value: (r) => r.title_kk }, { head: t('title_ru'), width: 28, value: (r) => r.title_ru }, { head: t('title_en'), width: 28, value: (r) => r.title_en },
        { head: t('authors'), width: 32, value: (r) => r.authors.map((a: Row) => pick(a, 'name', lang)).join(', ') },
        { head: t('director'), width: 24, value: (r) => r.director }, { head: t('filmYear'), width: 12, value: (r) => r.film_year },
        { head: t('format'), width: 18, value: (r) => code('f', r.format) }, { head: t('genres'), width: 24, value: genreList }, { head: t('scriptLanguage'), width: 14, value: (r) => code('l', r.language) },
        { head: t('pages'), width: 10, value: (r) => r.pages }, { head: t('downloadsCount'), width: 14, value: (r) => r.downloads },
        { head: t('a_published'), width: 18, value: (r) => r.published_at }, { head: t('demo'), width: 8, value: (r) => (r.is_demo ? t('demo') : '') },
      ],
    };
    case 'submissions': return {
      rows: await many(`select s.*, u.first_name, u.last_name, u.email, u.phone from submissions s join users u on u.id = s.user_id order by s.number limit ${LIMIT}`),
      columns: [
        { head: t('a_number'), width: 8, value: (r) => r.number }, { head: t('date'), width: 18, value: (r) => r.created_at },
        { head: t('status'), width: 22, value: (r) => (r.withdrawn_at ? t('withdrawn') : code('st', r.status)) }, { head: t('title'), width: 36, value: (r) => pick(r, 'title', lang) },
        { head: t('authors'), width: 32, value: (r) => r.authors }, { head: t('filmYear'), width: 12, value: (r) => r.film_year }, { head: t('director'), width: 24, value: (r) => r.director },
        { head: t('rightsBasis'), width: 36, value: (r) => code('rights', r.rights_basis) }, { head: t('a_rightsNote'), width: 36, value: (r) => r.rights_note },
        { head: t('a_from'), width: 28, value: (r) => `${r.last_name} ${r.first_name}` }, { head: t('email'), width: 30, value: (r) => r.email }, { head: t('phone'), width: 18, value: (r) => r.phone },
      ],
    };
  }
}

/** Excel не знает часовых поясов: сдвигаем время, чтобы в ячейке стояло время Алматы. */
const almaty = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Almaty', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`;
};

export async function buildExport(kind: ExportKind, format: 'xlsx' | 'csv', lang: Lang): Promise<{ data: Buffer; count: number }> {
  const { rows, columns } = await source(kind, lang, translator(lang));
  const cells = rows.map((r) => columns.map((c) => c.value(r) ?? null));
  if (format === 'csv') {
    const cell = (v: unknown) => {
      if (v instanceof Date) return almaty(v).slice(0, 16).replace('T', ' ');
      let s = String(v ?? '');
      if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // иначе Excel выполнит текст пользователя как формулу
      return /[";\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    // BOM и «;»: так файл сразу открывается в Excel с кириллицей и колонками.
    return { data: Buffer.from('\ufeff' + [columns.map((c) => c.head), ...cells].map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n'), count: rows.length };
  }
  const sheet = [
    columns.map((c) => ({ value: c.head, fontWeight: 'bold' as const, backgroundColor: '#F2BE3C' })),
    ...cells.map((r) => r.map((v) =>
      v === null || v === '' ? null
        : v instanceof Date ? { value: new Date(almaty(v)), type: Date, format: 'dd.mm.yyyy hh:mm' }
        : typeof v === 'number' ? { value: v, type: Number } : { value: String(v), type: String })),
  ];
  const data = await writeExcelFile(sheet as any, { columns: columns.map((c) => ({ width: c.width })), stickyRowsCount: 1 }).toBuffer();
  return { data, count: rows.length };
}
