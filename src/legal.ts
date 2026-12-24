import { config } from './config.ts';
import { html, type Html } from './html.ts';
import type { Lang } from './i18n.ts';

const draft = {
  kk: 'Бұл мәтін жоба. Іске қосар алдында оны заңгер тексеруі керек.',
  ru: 'Это черновик. До запуска его должен проверить юрист.',
  en: 'This is a draft. A lawyer must review it before launch.',
};
const missing = { kk: '[оператор көрсетілмеген]', ru: '[оператор не указан]', en: '[operator not set]' };

type Section = [heading: string, text: string];
type Page = { title: string; sections: Section[] };

const about: Record<Lang, Page> = {
  kk: { title: 'Жоба туралы', sections: [
    ['Бұл не', 'Qazaq Script Library экранға шыққан қазақ фильмдерінің сценарийлерін жинайды. Оларды іздеп, оқып, тегін жүктеуге болады.'],
    ['Сценарийлер қайдан келеді', 'Сценарийді авторы немесе құқық иесі ұсынады. Модератор фильмнің шыққанын және құқықтарды тексереді, содан кейін ғана жариялайды.'],
    ['Құқықтар', 'Сценарий құқықтары иелерінде қалады. Автор өз сценарийін кабинетінде кез келген уақытта қайтарып ала алады.'],
  ] },
  ru: { title: 'О проекте', sections: [
    ['Что это', 'Qazaq Script Library собирает сценарии вышедших казахских фильмов. Их можно искать, изучать и бесплатно скачивать.'],
    ['Откуда берутся сценарии', 'Сценарий предлагает автор или правообладатель. Модератор проверяет, что фильм вышел и права подтверждены, и только после этого публикует.'],
    ['Права', 'Права на сценарий остаются у правообладателей. Автор может отозвать свой сценарий в кабинете в любой момент.'],
  ] },
  en: { title: 'About', sections: [
    ['What this is', 'Qazaq Script Library collects the screenplays of released Kazakh films. You can search, study and download them free.'],
    ['Where scripts come from', 'A writer or rights holder submits the script. A moderator checks that the film is released and the rights are confirmed, and only then publishes it.'],
    ['Rights', 'Rights to a script stay with their holders. Writers can withdraw their scripts from their account at any time.'],
  ] },
};

const terms: Record<Lang, Page> = {
  kk: { title: 'Пайдалану шарттары', sections: [
    ['Жүктеу', 'Сценарийлерді жеке оқу, оқыту және зерттеу үшін тегін жүктеуге болады. Құқық иесінің рұқсатынсыз қайта жариялауға, сатуға, қоюға немесе түсіруге болмайды.'],
    ['Сценарий ұсыну', 'Сіз сценарийді тегін таратуға құқығыңыз бар екенін растайсыз. Платформаға ерекше емес, тегін және қайтарып алынатын рұқсат бересіз. Құқықтар сізде қалады.'],
    ['Қайтарып алу', 'Сценарийді кабинетте қайтарып алуға болады, ол сайттан бірден алынады. Бұрын жүктелген көшірмелерді қайтару мүмкін емес.'],
    ['Шағымдар', 'Егер сценарий сіздің құқығыңызды бұзса, бізге жазыңыз. Тексеру кезінде жарияланымды тоқтатамыз.'],
  ] },
  ru: { title: 'Условия использования', sections: [
    ['Скачивание', 'Сценарии можно бесплатно скачивать для личного изучения, обучения и исследований. Без разрешения правообладателя их нельзя публиковать заново, продавать, ставить или экранизировать.'],
    ['Подача сценария', 'Вы подтверждаете, что вправе открыть сценарий для бесплатного распространения, и даёте платформе неисключительное безвозмездное отзывное разрешение. Права остаются у вас.'],
    ['Отзыв', 'Сценарий можно отозвать в кабинете, он сразу исчезнет с сайта. Уже скачанные копии вернуть нельзя.'],
    ['Жалобы', 'Если сценарий нарушает ваши права, напишите нам. На время проверки мы снимем его с публикации.'],
  ] },
  en: { title: 'Terms of use', sections: [
    ['Downloads', 'You may download scripts free for personal study, teaching and research. Without the rights holder’s permission you may not republish, sell, stage or film them.'],
    ['Submitting a script', 'You confirm that you may offer the script for free distribution and give the platform a non-exclusive, royalty-free, revocable licence. The rights stay with you.'],
    ['Withdrawal', 'You can withdraw a script from your account and it leaves the site at once. Copies already downloaded cannot be recalled.'],
    ['Complaints', 'If a script infringes your rights, write to us. We take it down while we check.'],
  ] },
};

const privacy: Record<Lang, Page> = {
  kk: { title: 'Құпиялық саясаты', sections: [
    ['Қандай деректер', 'Аты-жөні, пошта, қызметі, қаласы мен телефоны (егер көрсетсеңіз), құпиясөздің хеші, жүктеулер тарихы, өтінімдер мен олардың файлдары, берілген келісімдер.'],
    ['Не үшін', 'Кіру, жүктеу, өтінімдерді тексеру және сол туралы хат жіберу үшін. Жүктеулер саны статистика үшін керек.'],
    ['Кім көреді', 'Пошта мен телефон сайтта көрсетілмейді, оларды тек әкімші көреді. Модератор тек өтінім берушінің атын көреді.'],
    ['Cookie', 'Екі cookie бар: кіру және тіл. Бақылау мен жарнама жоқ.'],
    ['Сіздің құқықтарыңыз', 'Кабинетте деректеріңізді жүктеп, түзетіп немесе аккаунтты жойып, келісімді қайтарып ала аласыз. Деректер бірден өшіріледі, резервтік көшірмелерден 14 күн ішінде жойылады.'],
  ] },
  ru: { title: 'Политика конфиденциальности', sections: [
    ['Какие данные', 'Имя и фамилия, почта, род занятий, город и телефон (если вы их указали), хеш пароля, история скачиваний, заявки и их файлы, данные вами согласия.'],
    ['Зачем', 'Для входа, скачивания, проверки заявок и писем о них. Число скачиваний нужно для статистики.'],
    ['Кто их видит', 'Почта и телефон не показываются на сайте, их видит только администратор. Модератор видит только имя заявителя.'],
    ['Cookie', 'Их две: вход и язык. Слежки и рекламы нет.'],
    ['Ваши права', 'В кабинете можно скачать свои данные, исправить их или удалить аккаунт и тем самым отозвать согласие. Данные стираются сразу, а из резервных копий в течение 14 дней.'],
  ] },
  en: { title: 'Privacy policy', sections: [
    ['What we hold', 'Your name, email, occupation, city and phone (if you gave them), a password hash, download history, submissions and their files, and the consents you gave.'],
    ['Why', 'For login, downloads, reviewing submissions and emailing you about them. Download counts are used for statistics.'],
    ['Who sees it', 'Your email and phone are never shown on the site; only an administrator sees them. Moderators see only a submitter’s name.'],
    ['Cookies', 'There are two: login and language. No tracking and no ads.'],
    ['Your rights', 'In your account you can download your data, correct it, or delete the account and so withdraw consent. Data is erased at once, and from backups within 14 days.'],
  ] },
};

const operator = { kk: 'Оператор және байланыс', ru: 'Оператор и контакты', en: 'Operator and contact' };

export function legalPage(page: 'about' | 'terms' | 'privacy', lang: Lang): Html {
  const { title, sections } = { about, terms, privacy }[page][lang];
  return html`<h1>${title}</h1>
    ${page !== 'about' && config.docVersion.endsWith('draft') && html`<p class="note">${draft[lang]}</p>`}
    ${sections.map(([h, text]) => html`<h2>${h}</h2><p>${text}</p>`)}
    <h2>${operator[lang]}</h2><p>${config.operatorName || missing[lang]}${config.operatorContact && html`<br>${config.operatorContact}`}</p>`;
}
