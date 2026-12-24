/** HTML с автоматическим экранированием: всё, что не Html, экранируется. */
export class Html {
  readonly text: string;
  constructor(text: string) { this.text = text; }
  toString() { return this.text; }
}

const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => map[c]!);

function render(v: unknown): string {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (v instanceof Html) return v.text;
  if (Array.isArray(v)) return v.map(render).join('');
  return escape(String(v));
}

export function html(parts: TemplateStringsArray, ...values: unknown[]): Html {
  return new Html(parts.reduce((out, part, i) => out + render(values[i - 1]) + part));
}

/** Абзацы из простого текста. */
export const paragraphs = (text: string) =>
  text.split(/\n\s*\n/).filter((p) => p.trim()).map((p) => html`<p>${p.trim()}</p>`);
