import path from 'node:path';
import PDFDocument from 'pdfkit';
import { config } from '../src/config.ts';
import { many, pool, type Row, tx } from '../src/db.ts';
import { insertScript, refreshSearch, setPublished } from '../src/scripts.ts';
import { checkFile, saveFile, sweepFiles } from '../src/storage.ts';

/** Все фильмы, люди и тексты здесь вымышлены. Каждая запись помечена is_demo и видна на сайте как «Демо». */
type Demo = { title: [string, string, string]; logline: [string, string, string]; author: [string, string, string]; director: string; year: number; lang: string; format: string; genres: string[]; excerpt: string };

const demos: Demo[] = [
  { title: ['Соңғы бекет', 'Последняя станция', 'The Last Station'], author: ['Демо Автор А', 'Демо Автор А', 'Demo Writer A'], director: 'Демо Режиссёр А', year: 2019, lang: 'ru', format: 'feature', genres: ['drama', 'family'],
    logline: ['Жабылуға тиіс теміржол бекетінің күзетшісі соңғы пойызды күтіп жүріп, жиырма жыл көрмеген ұлын қарсы алады.', 'Смотритель закрываемого разъезда ждёт последний поезд и встречает сына, которого не видел двадцать лет.', 'The keeper of a rail halt due to close waits for the last train and meets the son he has not seen in twenty years.'],
    excerpt: 'НАТ. РАЗЪЕЗД В СТЕПИ. РАССВЕТ\n\nОдинокая платформа. Фонарь ещё горит. ЕРЖАН (62) сметает снег с рельсов, хотя поезд уже давно ходит по другой ветке.\n\nВдалеке появляется человек с сумкой.\n\n                    ЕРЖАН\n          Поезда сегодня нет.\n\n                    ДАНИЯР\n          Я не на поезд.\n\nЕржан опирается на метлу. Узнаёт голос раньше, чем лицо.' },
  { title: ['Апорт', 'Апорт', 'Aport'], author: ['Демо Автор Б', 'Демо Автор Б', 'Demo Writer B'], director: 'Демо Режиссёр Б', year: 2021, lang: 'kk', format: 'feature', genres: ['comedy', 'family'],
    logline: ['Үш ағайынды атасының алма бағын сатпақ болады, бірақ сатып алушы бақты қайта гүлдетуді талап етеді.', 'Трое братьев хотят продать дедовский яблоневый сад, но покупатель требует, чтобы сначала сад снова зацвёл.', 'Three brothers want to sell their grandfather’s apple orchard, but the buyer insists they make it bloom first.'],
    excerpt: 'СЫРТ. АЛМА БАҒЫ. ТАҢ\n\nҚураған ағаштар қатары. Үш ағайынды қолдарында күрек, бір-біріне қарап тұр.\n\n                    САМАТ\n          Интернетте оңай көрінген.\n\n                    НҰРЛАН\n          Интернетте күрек қисық емес еді.\n\nКіші інісі ӘЛІ бірінші болып жерді қазады. Күрек тасқа тиеді.' },
  { title: ['Керуен ізі', 'След каравана', 'The Caravan’s Trail'], author: ['Демо Автор В', 'Демо Автор В', 'Demo Writer C'], director: 'Демо Режиссёр В', year: 2016, lang: 'mixed', format: 'feature', genres: ['history', 'adventure'],
    logline: ['XVIII ғасыр. Жас аудармашы келіссөзге апара жатқан хаттың мәтіні ауыстырылғанын біледі.', 'XVIII век. Юная переводчица везёт письмо на переговоры и узнаёт, что его текст подменили.', 'The 18th century. A young interpreter carries a letter to peace talks and learns that its text has been switched.'],
    excerpt: '' },
  { title: ['Түнгі ауысым', 'Ночная смена', 'Night Shift'], author: ['Демо Автор Г', 'Демо Автор Г', 'Demo Writer D'], director: 'Демо Режиссёр Г', year: 2023, lang: 'ru', format: 'series', genres: ['crime', 'thriller'],
    logline: ['Жедел жәрдем диспетчері бір дауыстың әр түнде әртүрлі мекенжайдан қоңырау шалатынын байқайды.', 'Диспетчер скорой замечает, что один и тот же голос каждую ночь звонит с разных адресов.', 'An ambulance dispatcher notices the same voice calling every night from a different address.'],
    excerpt: 'ИНТ. ДИСПЕТЧЕРСКАЯ. НОЧЬ\n\nДвенадцать мониторов, работает один человек. АСЕЛЬ (34) поправляет гарнитуру.\n\n                    АСЕЛЬ\n          Скорая, слушаю вас.\n\nТишина. Потом дыхание.\n\n                    ГОЛОС (В.З.)\n          Вы вчера сказали, что приедете.' },
  { title: ['Қызыл жіп', 'Красная нить', 'Red Thread'], author: ['Демо Автор А', 'Демо Автор А', 'Demo Writer A'], director: 'Демо Режиссёр Д', year: 2018, lang: 'kk', format: 'short', genres: ['romance'],
    logline: ['Кілем тоқушы қыз бейтаныс адамға хатты өрнекпен жазады.', 'Ткачиха пишет незнакомцу письма узором на ковре.', 'A weaver writes letters to a stranger in the pattern of a carpet.'],
    excerpt: '' },
  { title: ['Арал көлеңкесі', 'Тень Арала', 'Shadow of the Aral'], author: ['Демо Автор Д', 'Демо Автор Д', 'Demo Writer E'], director: 'Демо Режиссёр Е', year: 2022, lang: 'ru', format: 'feature', genres: ['horror', 'drama'],
    logline: ['Құрғап қалған теңіз түбіндегі кеме бір түнде орнынан жылжиды.', 'Корабль на дне высохшего моря за ночь сдвигается с места.', 'A ship on the bed of a dried-up sea moves overnight.'],
    excerpt: '' },
  { title: ['Орбита 9', 'Орбита 9', 'Orbit 9'], author: ['Демо Автор Е', 'Демо Автор Е', 'Demo Writer F'], director: 'Демо Режиссёр Ж', year: 2020, lang: 'en', format: 'animation', genres: ['fantasy', 'family'],
    logline: ['Ауыл балалары ұшырылымнан қалған робот көмекшіні тауып алады.', 'Дети из степного посёлка находят робота, забытого после запуска ракеты.', 'Children from a steppe village find a robot left behind after a rocket launch.'],
    excerpt: 'EXT. STEPPE. DAY\n\nHeat haze. Something metal blinks in the grass. AIGERIM (9) pokes it with a stick.\n\n                    ROBOT\n          Countdown resumed.\n\n                    AIGERIM\n          Countdown to what?\n\nThe robot considers this for a long time.' },
  { title: ['Бапкер', 'Тренер', 'The Coach'], author: ['Демо Автор Б', 'Демо Автор Б', 'Demo Writer B'], director: 'Демо Режиссёр Б', year: 2024, lang: 'mixed', format: 'feature', genres: ['drama'],
    logline: ['Бұрынғы балуан ауыл мектебінде қыздар командасын жинайды.', 'Бывший борец собирает в сельской школе команду девочек.', 'A former wrestler puts together a girls’ team at a village school.'],
    excerpt: '' },
];

const notice = ['ДЕМО-ФАЙЛ', 'Фильм, адамдар және мәтін ойдан шығарылған.', 'Фильм, люди и текст вымышлены.', 'The film, people and text are fictional.'];

function demoPdf(d: Demo): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 72, bottom: 72, left: 108, right: 72 }, info: { Title: `ДЕМО: ${d.title[1]}` } });
  const font = (n: string) => path.join(config.root, 'node_modules/dejavu-fonts-ttf/ttf', n);
  doc.registerFont('m', font('DejaVuSansMono.ttf')).registerFont('b', font('DejaVuSansMono-Bold.ttf'));
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((ok) => doc.on('end', () => ok(Buffer.concat(chunks))));
  doc.font('b').fontSize(20).text(d.title.filter((x, i, a) => a.indexOf(x) === i).join('\n').toUpperCase(), 108, 230, { align: 'center' });
  doc.font('m').fontSize(12).moveDown().text(d.author[1], { align: 'center' }).moveDown(6).text(notice.join('\n'), { align: 'center' });
  doc.addPage().font('b').fontSize(10).text(notice[0]!).moveDown(2).font('m').fontSize(11).text(d.excerpt || d.logline.join('\n\n'), { lineGap: 3 });
  doc.end();
  return done;
}

if (process.argv[2] === 'remove') {
  const rows = await tx(async (db) => {
    const files = await many('delete from scripts where is_demo returning file_id', [], db);
    await db.query('delete from authors where is_demo');
    return files;
  });
  await sweepFiles(rows.map((r: Row) => r.file_id));
  console.log(`Удалено демо-записей: ${rows.length}`);
} else if ((await many('select 1 from scripts where is_demo limit 1')).length) {
  console.log('Демо-записи уже есть');
} else {
  for (const d of demos) {
    const file = await checkFile({ filename: 'demo.pdf', data: await demoPdf(d) }, false);
    if (!file) throw new Error('Не удалось создать демо-PDF');
    await tx(async (db) => {
      const id = await insertScript(db, {
        title_kk: d.title[0], title_ru: d.title[1], title_en: d.title[2], logline_kk: d.logline[0], logline_ru: d.logline[1], logline_en: d.logline[2],
        excerpt: d.excerpt, language: d.lang, format: d.format, genres: d.genres, film_year: d.year, director: d.director, file_id: await saveFile(db, file), is_demo: true,
      }, d.author[1]);
      await db.query('update authors set name_kk = $2, name_en = $3 where id in (select author_id from script_authors where script_id = $1)', [id, d.author[0], d.author[2]]);
      await refreshSearch(db, id);
      await setPublished(db, id, true);
    });
  }
  console.log(`Добавлено демо-записей: ${demos.length}`);
}
await pool.end();
