import { html, Html } from './html.ts';

/**
 * Рисованные постеры. Каждый сценарий получает свою сцену: жанр задаёт цвета и сюжет, адрес страницы задаёт рельеф.
 * Рисунок полностью наш, поэтому права на кадры и афиши не нужны. Верх сцены всегда тёмный: на нём белое название.
 */
type Palette = [top: string, mid: string, low: string, light: string, far: string, middle: string, near: string];
const palettes: Record<string, Palette> = {
  drama: ['#14306a', '#3f6fc0', '#ffb185', '#ffe6bd', '#4a66ac', '#2a4487', '#111f4d'],
  comedy: ['#b83210', '#f07a24', '#ffd45e', '#fff3c4', '#e0641f', '#b5410f', '#6d2008'],
  history: ['#5c2508', '#bd6a1c', '#ffd27a', '#fff0c8', '#a0581c', '#6f3710', '#3a1a06'],
  thriller: ['#08161f', '#1f4354', '#7fb0bd', '#e6f6f7', '#2b5262', '#163443', '#071820'],
  crime: ['#1f0b33', '#7a1d5c', '#ff7a4d', '#ffd8a8', '#5a1a55', '#35103f', '#170720'],
  family: ['#075241', '#1f9a72', '#d9f09a', '#fffbd1', '#2f9d6d', '#127053', '#063e30'],
  romance: ['#651452', '#cf3d83', '#ffc4b8', '#fff0e3', '#b43a80', '#7d1f61', '#430d3a'],
  adventure: ['#074a68', '#1c8fb0', '#ffe0a3', '#fffbe6', '#3c8fa6', '#17617c', '#07364a'],
  horror: ['#120306', '#5c0c18', '#d23b30', '#ff8a6b', '#4d0d17', '#2b070d', '#0d0203'],
  fantasy: ['#150e4a', '#5134c9', '#e79bf5', '#fdf0ff', '#6a45c8', '#392390', '#150c45'],
};

function random(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}
const n = (x: number) => Math.round(x * 10) / 10;

/** Линия рельефа: плавные холмы или острые горы. */
function ridge(r: () => number, y: number, height: number, points: number, sharp = false) {
  const step = 300 / points;
  const p = Array.from({ length: points + 1 }, (_, i) => [i * step, y - r() * height] as const);
  let d = `M0 400V${n(p[0]![1])}`;
  for (let i = 1; i <= points; i++) {
    const [x, v] = p[i]!, [px, pv] = p[i - 1]!;
    d += sharp ? `L${n(px + step / 2)} ${n(Math.max(pv, v) + height * 0.35)}L${n(x)} ${n(v)}` : `C${n(px + step / 2)} ${n(pv)} ${n(x - step / 2)} ${n(v)} ${n(x)} ${n(v)}`;
  }
  return `${d}V400Z`;
}

const yurt = (x: number, y: number, k: number, fill: string, light: string) => html`<g transform="translate(${x} ${y}) scale(${k})"><path d="M-30 0V-17Q-26-31-6-38H6Q26-31 30-17V0Z" fill="${fill}"/><path d="M-6 0V-15H6V0Z" fill="${light}"/><path d="M-30-17H30" stroke="${light}" stroke-width="1.500" opacity=".5"/></g>`;

const scenes: Record<string, (r: () => number, c: Palette) => { back?: Html; front?: Html; sharp?: boolean }> = {
  drama: (_r, c) => ({ front: html`<g fill="${c[6]}"><path d="M196 330V262M196 262H214" stroke="${c[6]}" stroke-width="3"/><circle cx="214" cy="266" r="5" fill="${c[3]}"/><circle cx="150" cy="303" r="5"/><path d="M144 334L146 310H154L156 334Z"/></g>` }),
  comedy: (r, c) => ({ back: html`${[60, 118, 200, 250].map((x) => html`<circle cx="${x}" cy="${n(180 + r() * 70)}" r="${n(7 + r() * 11)}" fill="${c[3]}" opacity=".75"/>`)}` }),
  history: (_r, c) => ({ sharp: true, front: html`${yurt(206, 326, 1.15, c[6], c[3])}${yurt(112, 342, 0.7, c[6], c[3])}` }),
  thriller: (r, c) => ({ back: html`<g stroke="${c[3]}" stroke-width="1.200" opacity=".35">${Array.from({ length: 26 }, () => { const x = r() * 330, y = r() * 330; return html`<path d="M${n(x)} ${n(y)}l-9 34"/>`; })}</g>`, front: html`<path d="M118 400L146 292H154L182 400Z" fill="${c[3]}" opacity=".22"/>` }),
  crime: (r, c) => ({ front: html`${Array.from({ length: 9 }, (_, i) => { const h = 50 + r() * 95, x = i * 34 - 4; return html`<path d="M${x} 400V${n(345 - h)}H${x + 29}V400Z" fill="${c[6]}"/>${Array.from({ length: 5 }, (_, j) => r() > 0.45 && html`<rect x="${x + 6 + (j % 2) * 11}" y="${n(355 - h + Math.floor(j / 2) * 17)}" width="6" height="8" fill="${c[3]}"/>`)}`; })}` }),
  family: (r, c) => ({ front: html`${[44, 104, 236, 276].map((x, i) => { const y = 322 + (i % 2) * 16; return html`<path d="M${x} ${y + 24}V${y}" stroke="${c[6]}" stroke-width="4"/><circle cx="${x}" cy="${y - 13}" r="${n(18 + r() * 7)}" fill="${c[6]}"/>${[-8, 3, 9].map((k) => html`<circle cx="${x + k}" cy="${n(y - 20 + r() * 14)}" r="2.800" fill="#ff6a4d"/>`)}`; })}` }),
  romance: (_r, c) => ({ back: html`<circle cx="112" cy="222" r="44" fill="${c[3]}" opacity=".55"/>`, front: html`<path d="M0 318C70 268 118 356 168 306S262 286 300 322" fill="none" stroke="#ff5d5d" stroke-width="3"/>` }),
  adventure: (_r, c) => ({ sharp: true, front: html`<path d="M150 400C96 372 214 356 168 334S178 314 170 302" fill="none" stroke="${c[3]}" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 11"/>` }),
  horror: (_r, c) => ({ front: html`<path d="M74 330L88 356H214L236 318L186 330V296H160V276H150V296H128V330Z" fill="${c[6]}" transform="rotate(-9 150 330)"/>` }),
  fantasy: (r, c) => ({ back: html`${Array.from({ length: 34 }, () => html`<circle cx="${n(r() * 300)}" cy="${n(90 + r() * 170)}" r="${n(0.6 + r() * 1.3)}" fill="#fff"/>`)}<ellipse cx="196" cy="196" rx="78" ry="15" fill="none" stroke="${c[3]}" stroke-width="5" opacity=".8" transform="rotate(-18 196 196)"/>` }),
};

let counter = 0;

export function art(genre: string, seed: string): Html {
  const c = palettes[genre] ?? palettes.drama!, r = random(seed), id = `a${(counter = (counter + 1) % 1e6)}`;
  const { back, front, sharp } = (scenes[genre] ?? scenes.drama!)(r, c);
  const x = genre === 'fantasy' ? 196 : genre === 'romance' ? 176 : n(90 + r() * 120), y = genre === 'fantasy' ? 196 : n(196 + r() * 36);
  return html`<svg class="art" viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="${id}" x2="0" y2="1"><stop offset=".12" stop-color="${c[0]}"/><stop offset=".45" stop-color="${c[1]}"/><stop offset=".76" stop-color="${c[2]}"/></linearGradient></defs>
    <path d="M0 0H300V400H0Z" fill="url(#${id})"/><circle cx="${x}" cy="${y}" r="74" fill="${c[3]}" opacity=".16"/><circle cx="${x}" cy="${y}" r="${n(38 + r() * 12)}" fill="${c[3]}"/>${back}
    <path d="${ridge(r, 296, sharp ? 88 : 40, sharp ? 5 : 3, sharp)}" fill="${c[4]}"/><path d="${ridge(r, 322, 34, 3)}" fill="${c[5]}"/><path d="${ridge(r, 350, 20, 2)}" fill="${c[6]}"/>${front}</svg>`;
}

/** Время суток в Алматы: от него зависит небо на главной. */
export function timeOfDay(now = new Date()): 'dawn' | 'day' | 'dusk' | 'night' {
  const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Almaty' }).format(now));
  return h < 5 || h >= 21 ? 'night' : h < 9 ? 'dawn' : h < 17 ? 'day' : 'dusk';
}

/** Небо, Алатау и степь для первого экрана. Цвета задаёт CSS по времени суток. */
export function steppe(): Html {
  const r = random('qazaq-script-library');
  return html`<svg class="steppe" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><defs><linearGradient id="sky" x2="0" y2="1"><stop class="s1" offset="0"/><stop class="s2" offset=".5"/><stop class="s3" offset=".82"/></linearGradient></defs>
    <path d="M0 0H1600V900H0Z" fill="url(#sky)"/><g class="stars">${Array.from({ length: 90 }, () => html`<circle cx="${n(r() * 1600)}" cy="${n(r() * 520)}" r="${n(0.7 + r() * 1.6)}"/>`)}</g>
    <circle class="glow" cx="790" cy="560" r="150"/><circle class="sun" cx="790" cy="560" r="62"/>
    <path class="m1" d="M0 900V650L110 560L190 610L330 470L420 560L520 500L640 610L760 520L880 600L1010 450L1130 570L1230 480L1370 600L1480 530L1600 620V900Z"/>
    <path class="snow" d="M1010 450L1052 490L1024 502L1006 485L978 512L970 494ZM1230 480L1262 508L1238 516L1222 504L1204 516L1200 505Z"/>
    <path class="m2" d="M0 900V700C220 630 380 730 620 690S1040 640 1240 700S1500 670 1600 690V900Z"/><path class="m3" d="M0 900V780C300 720 560 800 860 768S1380 748 1600 790V900Z"/>
    <g class="m4">${[[150, 806, 1.5], [262, 818, 1]].map(([x, y, k]) => yurt(x!, y!, k!, 'currentColor', '#ffcf7a'))}
      <path d="M520 822l4-22c-6-4-8-12-3-17l-2-12 9 7c6 2 7 8 5 12l26 2c8-1 12 4 12 10l3 20h-5l-5-15-20-1-4 16h-5l1-16-9 16ZM541 791l-3-20c0-5 9-5 9 0l3 20Z"/><circle cx="542" cy="761" r="5"/>
      <path d="M0 900V836C260 800 620 850 900 826S1400 812 1600 838V900Z"/></g></svg>`;
}
