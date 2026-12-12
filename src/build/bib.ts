// Reading a workbook's `references.bib`: the works that `#cite-work("key")` names. Ported from the old app's
// bibliography import (BibTeX only; the course has no Hayagriva file).

export interface Work {
  key: string;
  title: string;
  authors: string;
  year: number | null;
  venue: string;
  doi: string;
  url: string;
}

const ACCENTS: Record<string, string> = { '`': '̀', "'": '́', '^': '̂', '~': '̃', '"': '̈', '=': '̄', '.': '̇', u: '̆', v: '̌', H: '̋', c: '̧', k: '̨' };
const LETTERS: Record<string, string> = { ss: 'ß', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', o: 'ø', O: 'Ø', aa: 'å', AA: 'Å', l: 'ł', L: 'Ł', i: 'ı', j: 'ȷ' };

/** LaTeX in a BibTeX value as plain text: accents, ligatures, protective braces, a few escapes. */
export function unLatex(s: string): string {
  let t = s;
  // \"{u}, \"u, {\"u}, \c{c}, \v{s}
  t = t.replace(/\\([`'^~"=.])\s*\{?\\?([A-Za-z])\}?/g, (_m, a: string, c: string) => (c === 'i' ? 'i' : c === 'j' ? 'j' : c) + ACCENTS[a]!);
  t = t.replace(/\\([uvHck])\s*\{([A-Za-z])\}/g, (_m, a: string, c: string) => c + ACCENTS[a]!);
  t = t.replace(/\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L|i|j)(?![A-Za-z])\s*/g, (_m, l: string) => LETTERS[l]!);
  t = t.replace(/\\([&%$#_{}])/g, '$1').replace(/\\textemdash|---/g, '—').replace(/\\textendash|--/g, '–').replace(/\\(?:emph|textit|textbf|textsc|mathrm)\s*\{([^{}]*)\}/g, '$1');
  t = t.replace(/\\(?:url|href)\s*\{([^{}]*)\}/g, '$1').replace(/~/g, ' ').replace(/\$([^$]*)\$/g, '$1');
  t = t.replace(/[{}]/g, '').replace(/\\\s/g, ' ');
  return t.normalize('NFC').replace(/\s+/g, ' ').trim();
}

interface RawEntry {
  type: string;
  key: string;
  fields: Map<string, string>;
}

/** The entries of a BibTeX text. Unknown or broken pieces are skipped, never thrown on. */
export function parseBibtexEntries(text: string): RawEntry[] {
  const out: RawEntry[] = [];
  const macros = new Map<string, string>([
    ['jan', 'January'], ['feb', 'February'], ['mar', 'March'], ['apr', 'April'], ['may', 'May'], ['jun', 'June'],
    ['jul', 'July'], ['aug', 'August'], ['sep', 'September'], ['oct', 'October'], ['nov', 'November'], ['dec', 'December'],
  ]);
  let i = 0;
  const n = text.length;
  const ws = () => {
    while (i < n && /\s/.test(text[i]!)) i++;
  };
  /** A balanced `{...}` starting at i (text[i] is `{`); returns the inside. */
  const braced = (): string => {
    let depth = 0;
    const start = i + 1;
    for (; i < n; i++) {
      const c = text[i]!;
      if (c === '\\') i++;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return text.slice(start, i++);
    }
    return text.slice(start);
  };
  const quoted = (): string => {
    const start = ++i;
    let depth = 0;
    for (; i < n; i++) {
      const c = text[i]!;
      if (c === '\\') i++;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '"' && depth === 0) return text.slice(start, i++);
    }
    return text.slice(start);
  };
  /** A value: pieces joined with `#`; numbers and macro names stand for themselves. */
  const value = (): string => {
    let v = '';
    for (;;) {
      ws();
      const c = text[i];
      if (c === '{') v += braced();
      else if (c === '"') v += quoted();
      else {
        const m = /^[^\s,#{}()="]+/.exec(text.slice(i, i + 100));
        if (!m) break;
        i += m[0].length;
        v += macros.get(m[0].toLowerCase()) ?? m[0];
      }
      ws();
      if (text[i] === '#') i++;
      else break;
    }
    return v;
  };
  for (;;) {
    const at = text.indexOf('@', i);
    if (at < 0) break;
    i = at + 1;
    const head = /^([A-Za-z]+)\s*([{(])/.exec(text.slice(i, i + 40));
    if (!head) continue;
    i += head[0].length;
    const type = head[1]!.toLowerCase();
    const close = head[2] === '{' ? '}' : ')';
    if (type === 'comment' || type === 'preamble') {
      // Skip to the end of the group so a `@` inside it is not an entry.
      i--;
      if (text[i] === '{') braced();
      else {
        const end = text.indexOf(')', i);
        i = end < 0 ? n : end + 1;
      }
      continue;
    }
    if (type === 'string') {
      ws();
      const name = /^[^\s=]+/.exec(text.slice(i, i + 100))?.[0];
      if (name) {
        i += name.length;
        ws();
        if (text[i] === '=') {
          i++;
          macros.set(name.toLowerCase(), value());
        }
      }
      continue;
    }
    ws();
    const key = /^[^\s,{}]*/.exec(text.slice(i, i + 200))![0];
    i += key.length;
    const fields = new Map<string, string>();
    for (;;) {
      ws();
      while (text[i] === ',') {
        i++;
        ws();
      }
      if (i >= n || text[i] === close) {
        i++;
        break;
      }
      const name = /^[A-Za-z][\w:.-]*/.exec(text.slice(i, i + 60))?.[0];
      if (!name) {
        // Not a field: lost; read on from the next `@`.
        break;
      }
      i += name.length;
      ws();
      if (text[i] !== '=') continue;
      i++;
      fields.set(name.toLowerCase(), value());
    }
    out.push({ type, key, fields });
  }
  return out;
}

/** "Last, First and Last2, First2" (or "First Last and ...") as "First Last, First2 Last2". */
export function bibtexAuthors(s: string): string {
  const people = s.split(/\s+and\s+/i).map((p) => unLatex(p)).filter(Boolean);
  const names = people.map((p) => {
    if (/^others$/i.test(p)) return 'et al.';
    const parts = p.split(',').map((x) => x.trim());
    return parts.length >= 2 ? [parts.slice(1).join(' '), parts[0]].filter(Boolean).join(' ') : p;
  });
  return names.join(', ').replace(/, et al\.$/, ' et al.');
}

const DOI_PREFIX = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i;
const cleanDoi = (s: string) => unLatex(s).replace(DOI_PREFIX, '').trim();

const yearOf = (s: string): number | null => {
  const m = /(?<!\d)(1[5-9]\d\d|20\d\d)(?!\d)/.exec(s);
  return m ? Number(m[1]) : null;
};

/** The works of a BibTeX text. Entries without a title are kept: the build reports them. */
export function fromBibtex(text: string): Work[] {
  const works: Work[] = [];
  for (const e of parseBibtexEntries(text)) {
    const f = e.fields;
    const get = (k: string) => unLatex(f.get(k) ?? '');
    const title = get('title');
    const venue = get('journal') || get('journaltitle') || get('booktitle') || get('series') || get('publisher') || get('school') || get('institution') || get('howpublished');
    works.push({
      key: e.key,
      title: title.slice(0, 300),
      authors: bibtexAuthors(f.get('author') ?? f.get('editor') ?? '').slice(0, 400),
      year: yearOf(get('year') || get('date')),
      venue: venue.slice(0, 300),
      doi: cleanDoi(f.get('doi') ?? ''),
      url: /^https?:/i.test(get('url')) ? get('url').split(/\s/)[0]! : '',
    });
  }
  return works;
}
