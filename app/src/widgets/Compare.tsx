import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Html } from '../ui.tsx';
import type { Part } from './host.ts';
import { Choice, cx, Frame, kClass } from './kit.tsx';
import { useW } from './strings.ts';

const MARK_CLOSE = 0xe0ff;
const isMarkOpen = (c: number) => c > 0xe100 && c <= 0xe1fe;

/**
 * The build turns `[[id|text]]` in the code into private-use characters (U+E101 + n opens mark n, U+E0FF closes it),
 * which survive highlighting. A mark may run across highlighted tokens, so every piece of text in it gets a
 * `span.w-mark[data-mark]` of its own, and the characters go.
 */
function wrapMarks(root: HTMLElement): void {
  if (!/[-]/.test(root.textContent ?? '')) return;
  const texts: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
  let mark: number | null = null;
  for (const text of texts) {
    const value = text.data;
    const pieces: { text: string; mark: number | null }[] = [];
    let start = 0;
    let changed = mark !== null;
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i);
      if (!isMarkOpen(c) && c !== MARK_CLOSE) continue;
      if (i > start) pieces.push({ text: value.slice(start, i), mark });
      mark = c === MARK_CLOSE ? null : c - 0xe100;
      start = i + 1;
      changed = true;
    }
    if (start < value.length) pieces.push({ text: value.slice(start), mark });
    if (!changed) continue;
    const frag = document.createDocumentFragment();
    for (const p of pieces) {
      if (p.mark === null) {
        frag.appendChild(document.createTextNode(p.text));
        continue;
      }
      const span = document.createElement('span');
      span.className = 'w-mark';
      span.dataset['mark'] = String(p.mark);
      span.textContent = p.text;
      frag.appendChild(span);
    }
    text.replaceWith(frag);
  }
}

/** Two pieces of code side by side: pick what to compare, and it lights up in both, with a line between. */
export function Compare({ parts, config }: { parts: Part[]; config: string }) {
  const t = useW();
  const pairs = useMemo(() => {
    try {
      return (JSON.parse(config) as { pairs?: Record<string, string> }).pairs ?? {};
    } catch {
      return {};
    }
  }, [config]);
  const ids = Object.keys(pairs);
  const sides = parts.filter((p) => p.name === 'side').slice(0, 2);
  const notes = new Map(parts.filter((p) => p.name === 'note').map((p) => [p.attrs['id'] ?? '', p.html]));
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const [line, setLine] = useState<{ d: string; head: string } | null>(null);
  const [tick, setTick] = useState(0);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    wrapMarks(el);
    const ro = new ResizeObserver(() => setTick((n) => n + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const mark = String(at + 1);
    const k = kClass(at);
    el.querySelectorAll<HTMLElement>('.w-mark').forEach((span) => {
      const on = span.dataset['mark'] === mark;
      span.classList.remove('w-k1', 'w-k2', 'w-k3', 'w-k4');
      span.classList.toggle('on', on);
      if (on) span.classList.add(k);
    });
    // The line joins the first marked piece on the left with the first on the right, between the two pieces of code.
    const [left, right] = [...el.querySelectorAll<HTMLElement>('[data-side]')].map((s) => s.querySelector<HTMLElement>(`.w-mark[data-mark="${mark}"]`));
    if (!left || !right) return setLine(null);
    const b = el.getBoundingClientRect();
    const l = left.getBoundingClientRect();
    const r = right.getBoundingClientRect();
    const [lp, rp] = [left, right].map((x) => x.closest('pre')?.getBoundingClientRect() ?? x.getBoundingClientRect());
    const x1 = lp!.right - b.left + 2;
    const y1 = l.top + l.height / 2 - b.top;
    const x2 = rp!.left - b.left - 9;
    const y2 = r.top + r.height / 2 - b.top;
    if (x2 < x1 + 12) return setLine(null); // one above the other: the colours say enough
    const mx = (x1 + x2) / 2;
    setLine({ d: `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`, head: `${x2 + 7},${y2} ${x2},${y2 - 5} ${x2},${y2 + 5}` });
  }, [at, tick]);

  return (
    <Frame role="views" title={t.compare}>
      <Choice options={ids.map((id) => pairs[id]!)} at={at} onPick={setAt} label={t.compare} />
      <div ref={box} className="w-compare">
        {sides.map((s, i) => (
          <div key={i} data-side={i}>
            <Html html={s.html} />
          </div>
        ))}
        {line ? (
          <svg aria-hidden className={cx(kClass(at), 'w-overlay')}>
            <path key={at} d={line.d} pathLength={1} className="w-arrow" />
            <polygon key={`h${at}`} points={line.head} className="w-arrow-head" />
          </svg>
        ) : null}
      </div>
      {notes.get(ids[at] ?? '') ? (
        <div key={at} className="w-settle w-note">
          <Html html={notes.get(ids[at]!)!} />
        </div>
      ) : null}
    </Frame>
  );
}
