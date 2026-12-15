// An SLD tree, drawn from what sldcheck read: goals as boxes, steps as edges with the renamed rule and the
// substitution, pruned alternatives and failures as dashed stubs. It shows what is written, wrong or not. Drag or
// scroll to pan, Ctrl+scroll or the buttons to zoom. What the cursor is at is marked, a click goes to the line, and
// what the check found is marked red or amber. Pointing at a node or edge lights up its line in the editor. The nodes
// are one tab stop (a roving tabindex): arrows walk the tree, Enter goes to the line.
//
// From sldcheck's web page (web/src/components/SldTreeView.tsx, which came from the old workbook), with the
// workbook's colours and icons instead of Tailwind's, and text measured as the page draws it (the code font is
// Recursive with its mono axis set by CSS, which a canvas cannot measure).
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { Icon } from '../icons.tsx';
import { useT } from '../i18n.ts';
import { layoutSld, sldAtLine, substLineOf, type SldBox, type SldEdge, type SldMetrics, type SldTree } from './layout.ts';

/** What a check found at a line: errors and warnings mark the node or edge written there. Notes do not. */
export interface Problem {
  line: number;
  severity: 'error' | 'warning' | 'info';
}

const FONT_SIZE = 12.5;
const LINE = 18;
const PAD_X = 10;
const PAD_Y = 6;
const LABEL_PAD = 4;
const MARGIN = 24;
const MIN_SCALE = 0.15;
const MAX_SCALE = 3;
/** A tree that does not fit is shown at least this large, so that its text stays readable; the rest is a pan away. */
const LEAST_FIT = 0.5;
/** In a text, the picture is as high as its tree, up to this. */
const MAX_HEIGHT = 640;
/** A picture narrower than this has its tools above the tree, not beside its root. */
const NARROW = 520;
const TOOLS = 36;
/** ↦ and ✂ are small in a code font: drawn in the sans font, this much larger. */
const GLYPH_SCALE = 1.3;
const GLYPH_FONT = 'system-ui, sans-serif';
/** ↦ sits low in that font: lifted to the middle of the line. */
const ARROW_LIFT = 1;
const GLYPHS = /([↦✂])/;
/** The name of a node, to the right of its box. */
const NAME_SIZE = 11;
const NAME_GAP = 6;

/** `geometricPrecision`: at every zoom the text is as wide as it was measured, so that it fills its box. */
const mono: CSSProperties = { fontFamily: 'var(--mono)', fontVariationSettings: 'var(--code)', fontSize: FONT_SIZE, whiteSpace: 'pre', textRendering: 'geometricPrecision' };
const mix = (color: string, pct: number, base = 'transparent') => `color-mix(in srgb, var(${color}) ${pct}%, ${base})`;

interface Props {
  /** Null: there is none to show. */
  tree: SldTree | null;
  /** The text has a syntax error, so this is the last tree that could be read. */
  stale: boolean;
  /** What the check found, for the text as it is now. */
  problems: Problem[];
  /** The line of the editor's cursor. */
  cursorLine: number;
  /** The text of the tree, to find the line of each step's substitution. */
  source: string;
  onSelectLine: (line: number) => void;
  /** A node or edge is pointed at or focused: the line it is written at, or null when that ends. */
  onHoverLine: (line: number | null) => void;
  /** A picture in a text, without an editor: as high as its tree, all of its width in view, and the page scrolls past it. */
  inText?: boolean;
}

interface View {
  x: number;
  y: number;
  k: number;
}

export function SldTreeView({ tree, stale, problems, cursorLine, source, onSelectLine, onHoverLine, inText = false }: Props) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const probe = useRef<SVGTextElement>(null);
  const glyphProbe = useRef<SVGTextElement>(null);
  const [measure, setMeasure] = useState<((text: string) => number) | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  // Until the student moves the picture, it follows the pane and the tree.
  const following = useRef(true);

  // The width of text as the page draws it, once the fonts are there.
  useEffect(() => {
    const make = () => {
      const text = probe.current;
      const glyph = glyphProbe.current;
      if (!text || !glyph) return;
      const cache = new Map<string, number>();
      const width = (el: SVGTextElement, s: string) => {
        const key = (el === glyph ? '\u0001' : '') + s;
        let w = cache.get(key);
        if (w === undefined) {
          el.textContent = s;
          w = el.getComputedTextLength();
          cache.set(key, w);
        }
        return w;
      };
      setMeasure(() => (s: string) => s.split(GLYPHS).reduce((w, part, i) => w + (part ? width(i % 2 ? glyph : text, part) : 0), 0));
    };
    make();
    void document.fonts?.ready.then(make);
  }, []);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(() => {
    if (!tree || !measure || (!tree.tree && tree.negations.length === 0)) return null;
    const metrics: SldMetrics = { measure, nameWidth: (name) => (measure(`@${name}`) * NAME_SIZE) / FONT_SIZE + NAME_GAP, lineHeight: LINE, padX: PAD_X, padY: PAD_Y, gapX: 26, minGapY: 60, labelPad: LABEL_PAD, maxChars: 46, labelChars: 32 };
    const wide = layoutSld(tree, metrics);
    // In a text, a tree too wide for the page has its goals and substitutions broken earlier, so that it shrinks less.
    return inText && wide.width > size.w - 2 * MARGIN ? layoutSld(tree, { ...metrics, maxChars: 26, labelChars: 22 }) : wide;
  }, [tree, measure, inText, size.w]);
  const top = MARGIN + (inText && size.w < NARROW ? TOOLS : 0);

  const fit = useCallback(() => {
    if (!layout || size.w === 0 || size.h === 0) return;
    const k = Math.max(LEAST_FIT, Math.min(1, (size.w - 2 * MARGIN) / Math.max(1, layout.width), (size.h - 2 * MARGIN) / Math.max(1, layout.height)));
    setView({ k, x: (size.w - layout.width * k) / 2, y: Math.max(MARGIN, (size.h - layout.height * k) / 2) });
  }, [layout, size]);
  /** At its real size, so that the text reads as in the editor: all of it if it fits, otherwise its root at the top centre. */
  const start = useCallback(() => {
    if (!layout || size.w === 0 || size.h === 0) return;
    if (inText && size.w < layout.width + 2 * MARGIN) {
      const k = widthScale(layout.width, size.w);
      const root = layout.boxes[0]!;
      const fits = layout.width * k <= size.w - 2 * MARGIN + 1;
      return setView({ k, x: fits ? (size.w - layout.width * k) / 2 : size.w / 2 - (root.x + root.w / 2) * k, y: top });
    }
    if (layout.width <= size.w - 2 * MARGIN) return setView({ k: 1, x: (size.w - layout.width) / 2, y: top });
    const root = layout.boxes.find((b) => !layout.edges.some((e) => e.to === b.id)) ?? layout.boxes[0];
    setView({ k: 1, x: root ? size.w / 2 - (root.x + root.w / 2) : MARGIN, y: MARGIN });
  }, [layout, size, inText, top]);
  useEffect(() => {
    if (following.current) start();
  }, [start]);

  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    following.current = false;
    setView((v) => {
      const k = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.k * factor));
      return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
    });
  }, []);

  // Not React's own onWheel, which cannot keep the page from scrolling along.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (inText && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - rect.left, e.clientY - rect.top);
      else {
        following.current = false;
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt, inText]);

  // Dragging pans; a press that does not move is a click, which goes to the line of what is under it.
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean; target: Element } | null>(null);
  const onPointerDown = (e: PointerEvent) => {
    if ((e.target as Element).closest('button')) return;
    // What was pressed: once the pointer is captured, it is no longer the target of its release.
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false, target: e.target as Element };
    host.current?.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    d.moved = true;
    following.current = false;
    setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }));
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const line = Number(d.target.closest('[data-line]')?.getAttribute('data-line'));
    if (line > 0) onSelectLine(line);
  };

  // The light in the editor must not outlive the picture.
  const onHoverLineRef = useRef(onHoverLine);
  onHoverLineRef.current = onHoverLine;
  useEffect(() => () => onHoverLineRef.current(null), []);

  // The keyboard: the tree's shape, the node that is the tab stop, and whether it shows a focus ring.
  const nav = useMemo(() => {
    if (!layout) return null;
    const parent = new Map<string, string>();
    const kids = new Map<string, string[]>();
    for (const e of layout.edges) {
      parent.set(e.to, e.from);
      const list = kids.get(e.from);
      if (list) list.push(e.to);
      else kids.set(e.from, [e.to]);
    }
    const byId = new Map(layout.boxes.map((b) => [b.id, b]));
    // The query's tree and the trees of its negations are neighbours.
    const roots = layout.boxes.filter((b) => !parent.has(b.id)).map((b) => b.id);
    const level = (id: string) => {
      let n = 1;
      for (let at = parent.get(id); at; at = parent.get(at)) n++;
      return n;
    };
    return { parent, kids, byId, roots, level };
  }, [layout]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [ring, setRing] = useState(false);
  const tabStop = nav && focusId && nav.byId.has(focusId) ? focusId : (nav?.roots[0] ?? null);

  /** Pans the least it takes to show a box, with a margin; a box larger than the view is centred. */
  const reveal = (b: SldBox) => {
    setView((v) => {
      const shift = (lo: number, hi: number, room: number) => (hi - lo > room - 2 * MARGIN ? room / 2 - (lo + hi) / 2 : lo < MARGIN ? MARGIN - lo : hi > room - MARGIN ? room - MARGIN - hi : 0);
      const dx = shift(v.x + b.x * v.k, v.x + (b.x + b.w) * v.k, size.w);
      const dy = shift(v.y + b.y * v.k, v.y + (b.y + b.h) * v.k, size.h);
      if (!dx && !dy) return v;
      following.current = false;
      return { ...v, x: v.x + dx, y: v.y + dy };
    });
  };
  const onNodeFocus = (b: SldBox, el: Element) => {
    setFocusId(b.id);
    onHoverLine(b.line);
    // A click focuses too, but only the keyboard gets a ring and moves the picture.
    const keyboard = el.matches(':focus-visible');
    setRing(keyboard);
    if (keyboard) reveal(b);
  };
  const onNodeBlur = () => {
    setRing(false);
    onHoverLine(null);
  };
  const onTreeKey = (e: KeyboardEvent) => {
    if (!nav || !tabStop) return;
    const at = nav.byId.get(tabStop);
    if (!at) return;
    const up = nav.parent.get(tabStop);
    const siblings = up ? (nav.kids.get(up) ?? []) : nav.roots;
    const i = siblings.indexOf(tabStop);
    let to: string | undefined;
    switch (e.key) {
      case 'ArrowUp':
        to = up;
        break;
      case 'ArrowDown':
        to = nav.kids.get(tabStop)?.[0];
        break;
      case 'ArrowLeft':
        to = siblings[i - 1];
        break;
      case 'ArrowRight':
        to = siblings[i + 1];
        break;
      case 'Home':
        to = nav.roots[0];
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        onSelectLine(at.line);
        return;
      default:
        return;
    }
    e.preventDefault();
    if (!to) return;
    setFocusId(to);
    svg.current?.querySelector<SVGGElement>(`[data-node="${CSS.escape(to)}"]`)?.focus({ preventScroll: true });
  };

  const worst = useMemo(() => {
    const m = new Map<number, 'error' | 'warning'>();
    for (const p of problems) if (p.severity !== 'info' && m.get(p.line) !== 'error') m.set(p.line, p.severity);
    return m;
  }, [problems]);
  const active = useMemo(() => (layout ? sldAtLine(layout, cursorLine) : new Set<string>()), [layout, cursorLine]);

  // Pointing at the substitution in an edge's label goes to its own line, below the rule's.
  const substLines = useMemo(() => {
    const lines = new Map<string, number>();
    if (!layout) return lines;
    const starts = new Set([...layout.boxes, ...layout.edges].map((x) => x.line));
    for (const e of layout.edges) {
      const at = substLineOf(source, e.line, starts);
      if (at !== null) lines.set(e.id, at);
    }
    return lines;
  }, [layout, source]);
  // Pointing at a box traces its path from the root: the boxes and edges that led to it.
  const [hovered, setHovered] = useState<string | null>(null);
  const path = useMemo(() => {
    const ids = new Set<string>();
    if (!layout || !hovered) return ids;
    const into = new Map(layout.edges.map((e) => [e.to, e]));
    for (let at: string | undefined = hovered; at; at = into.get(at)?.from) {
      ids.add(at);
      const e = into.get(at);
      if (e) ids.add(e.id);
    }
    return ids;
  }, [layout, hovered]);

  const save = () => {
    const content = svg.current?.querySelector<SVGGElement>('g[data-content]');
    if (!content || !layout) return;
    // The colours come from the page's styles, which a file on its own does not have: write them into the drawing.
    const copy = content.cloneNode(true) as SVGGElement;
    const from = [content, ...content.querySelectorAll('*')];
    const to = [copy, ...copy.querySelectorAll('*')];
    from.forEach((el, i) => {
      const css = getComputedStyle(el);
      const target = to[i] as SVGElement;
      target.removeAttribute('class');
      target.removeAttribute('style');
      for (const p of ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'font-family', 'font-size', 'font-weight', 'font-variation-settings', 'white-space', 'opacity']) target.style.setProperty(p, css.getPropertyValue(p));
    });
    const w = layout.width + 2 * MARGIN;
    const h = layout.height + 2 * MARGIN;
    const background = getComputedStyle(document.documentElement).getPropertyValue('--surface') || '#ffffff';
    const out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-MARGIN} ${-MARGIN} ${w} ${h}" width="${w}" height="${h}"><rect x="${-MARGIN}" y="${-MARGIN}" width="${w}" height="${h}" fill="${background}"/>${copy.outerHTML}</svg>`;
    const url = URL.createObjectURL(new Blob([out], { type: 'image/svg+xml;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'sld-tree.svg';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const height = inText && layout && size.w ? { height: Math.min(MAX_HEIGHT, layout.height * widthScale(layout.width, size.w) + top + MARGIN) } : undefined;
  const centre = () => [size.w / 2, size.h / 2] as const;
  const message = !layout ? (stale ? t.sldFixSyntax : t.sldNoTree) : null;

  return (
    <div ref={host} className={inText ? 'sld-view sld-in-text' : 'sld-view'} style={height} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => (drag.current = null)}>
      <svg ref={svg} role="group" aria-label={inText ? t.sldTree : t.sldPicture}>
        <text ref={probe} style={mono} opacity={0} aria-hidden="true">
          M
        </text>
        <text ref={glyphProbe} style={{ ...mono, fontFamily: GLYPH_FONT, fontVariationSettings: 'normal', fontSize: FONT_SIZE * GLYPH_SCALE }} opacity={0} aria-hidden="true">
          ↦
        </text>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          <g data-content role="tree" aria-label={inText ? t.sldNodesOnly : t.sldNodes} onKeyDown={onTreeKey} style={{ opacity: stale ? 0.45 : 1 }}>
            {layout?.titles.map((title) => (
              <text key={title.tree} x={title.x} y={title.y} dominantBaseline="central" style={{ fill: 'var(--muted)', fontFamily: 'var(--text)', fontSize: 12 }}>
                {title.text}
              </text>
            ))}
            {layout?.edges.map((e) => (
              <Edge key={e.id} e={e} state={worst.get(e.line) ?? (active.has(e.id) ? 'active' : null)} onPath={path.has(e.id)} substLine={substLines.get(e.id) ?? null} onHover={onHoverLine} />
            ))}
            {layout?.boxes.map((b) => (
              <Box
                key={b.id}
                b={b}
                state={worst.get(b.line) ?? (active.has(b.id) ? 'active' : null)}
                onPath={path.has(b.id)}
                measure={measure}
                onHover={(on) => {
                  setHovered(on ? b.id : null);
                  onHoverLine(on ? b.line : null);
                }}
                tabStop={b.id === tabStop}
                ring={ring && b.id === focusId}
                level={nav?.level(b.id) ?? 1}
                onFocus={(el) => onNodeFocus(b, el)}
                onBlur={onNodeBlur}
              />
            ))}
          </g>
        </g>
      </svg>

      {message && <p className="sld-message">{message}</p>}
      {stale && layout && <p className="sld-stale">{t.sldStale}</p>}

      {layout && (
        <div className="sld-tools">
          <button type="button" className="tool" title={t.zoomIn} aria-label={t.zoomIn} onClick={() => zoomAt(1.25, ...centre())}>
            <Icon name="zoomIn" />
          </button>
          <button type="button" className="tool" title={t.zoomOut} aria-label={t.zoomOut} onClick={() => zoomAt(0.8, ...centre())}>
            <Icon name="zoomOut" />
          </button>
          <button
            type="button"
            className="tool"
            title={t.zoomFit}
            aria-label={t.zoomFit}
            onClick={() => {
              following.current = true;
              fit();
            }}
          >
            <Icon name="fit" />
          </button>
          <button type="button" className="tool" title={t.saveSvg} aria-label={t.saveSvg} onClick={save}>
            <Icon name="download" />
          </button>
        </div>
      )}
    </div>
  );
}

/** The scale at which a tree is as wide as the picture, but neither enlarged nor too small to read. */
const widthScale = (tree: number, picture: number) => Math.max(LEAST_FIT, Math.min(1, (picture - 2 * MARGIN) / Math.max(1, tree)));

type State = 'error' | 'warning' | 'active' | null;

const strokeOf = (state: State, normal: string) => (state === 'error' ? 'var(--bad)' : state === 'warning' ? 'var(--flag)' : state === 'active' ? 'var(--accent)' : normal);
const widthOf = (state: State) => (state ? 1.75 : 1);

/** A text with ↦ and ✂ drawn larger, in the sans font, and ↦ lifted to the middle of the line. */
function Glyphs({ text }: { text: string }) {
  const parts = text.split(GLYPHS);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 0 ? (
          // After a lifted ↦, the text goes back down to the line.
          parts[i - 1] === '↦' ? (
            <tspan key={i} dy={ARROW_LIFT}>
              {part}
            </tspan>
          ) : (
            part
          )
        ) : (
          <tspan key={i} dy={part === '↦' ? -ARROW_LIFT : undefined} style={{ fontSize: FONT_SIZE * GLYPH_SCALE, fontFamily: GLYPH_FONT, fontVariationSettings: 'normal' }}>
            {part}
          </tspan>
        ),
      )}
    </>
  );
}

/** A curve from the parent down into the child; with a label, it stops at the label and goes on below it, so no line runs through text. */
function edgePath(e: SldEdge): string[] {
  const curve = (x1: number, y1: number, x2: number, y2: number) => {
    const my = (y1 + y2) / 2;
    return `M${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
  };
  if (e.lw <= 0) return [curve(e.x1, e.y1, e.x2, e.y2)];
  const top = e.ly - e.lh / 2 - 2;
  const bottom = e.ly + e.lh / 2 + 2;
  return bottom < e.y2 ? [curve(e.x1, e.y1, e.x2, top), `M${e.x2} ${bottom} V${e.y2}`] : [curve(e.x1, e.y1, e.x2, top)];
}

function Edge({ e, state, onPath, substLine, onHover }: { e: SldEdge; state: State; onPath: boolean; substLine: number | null; onHover: (line: number | null) => void }) {
  const d = edgePath(e);
  // The substitution in the label points at its own line (and is clicked to it); the rest at the step's.
  const subst = (text: string, key?: number) =>
    substLine === null ? (
      <Glyphs key={key} text={text} />
    ) : (
      <tspan key={key} data-line={substLine} onPointerEnter={() => onHover(substLine)} onPointerLeave={() => onHover(e.line)}>
        <Glyphs text={text} />
      </tspan>
    );
  // Where the substitution starts: after the tag, or at the first line in braces under a renamed rule.
  const tagged = /^(\(\d+\)|builtin)( |$)/.test(e.label[0] ?? '');
  const firstSubst = tagged ? 0 : e.label.findIndex((l) => l.startsWith('{'));
  return (
    <g data-line={e.line} className="sld-edge" onPointerEnter={() => onHover(e.line)} onPointerLeave={() => onHover(null)}>
      {d.map((p, i) => (
        <path key={`h${i}`} d={p} fill="none" stroke="transparent" strokeWidth={12} />
      ))}
      {d.map((p, i) => (
        <path
          key={i}
          d={p}
          fill="none"
          strokeLinecap="round"
          style={{ stroke: state ? strokeOf(state, '') : onPath ? 'var(--accent)' : 'var(--rule-strong)' }}
          strokeWidth={state ? widthOf(state) : onPath ? 1.75 : 1.25}
          strokeDasharray={e.dashed ? '3 4' : undefined}
        />
      ))}
      {e.lw > 0 && (
        <>
          {state && <rect x={e.lx - e.lw / 2} y={e.ly - e.lh / 2} width={e.lw} height={e.lh} rx={5} style={{ fill: 'transparent', stroke: strokeOf(state, '') }} strokeWidth={1.25} />}
          {e.label.map((line, i) => {
            // `(2)` or `builtin` first, in the accent; the substitution quieter; a renamed clause as written.
            const tag = /^(\(\d+\)|builtin)( |$)/.exec(line)?.[1];
            const inSubst = firstSubst >= 0 && i >= firstSubst;
            return (
              <text
                key={i}
                x={e.lx - e.lw / 2 + LABEL_PAD}
                y={e.ly - e.lh / 2 + LABEL_PAD + LINE * (i + 0.5)}
                dominantBaseline="central"
                style={{ ...mono, fill: tag || line.startsWith('{') || line.startsWith(' ') ? 'var(--muted)' : 'var(--ink)' }}
              >
                {tag ? (
                  <>
                    <tspan style={{ fill: 'var(--accent)', fontWeight: 600 }}>{tag}</tspan>
                    {subst(line.slice(tag.length))}
                  </>
                ) : inSubst ? (
                  subst(line)
                ) : (
                  <Glyphs text={line} />
                )}
              </text>
            );
          })}
        </>
      )}
    </g>
  );
}

// Fill, border and the drop under the box, each from the theme.
const KINDS: Record<SldBox['kind'], { fill: string; stroke: string; drop: string; dashed: boolean }> = {
  goal: { fill: 'var(--surface)', stroke: 'var(--rule-strong)', drop: 'var(--rule)', dashed: false },
  success: { fill: 'var(--good-soft)', stroke: mix('--good', 45), drop: mix('--good', 25), dashed: false },
  failure: { fill: 'var(--bad-soft)', stroke: mix('--bad', 35), drop: mix('--bad', 15), dashed: false },
  pruned: { fill: 'var(--code-bg)', stroke: mix('--muted', 60), drop: 'var(--rule)', dashed: true },
  missing: { fill: mix('--flag', 12, 'var(--surface)'), stroke: mix('--flag', 60), drop: mix('--flag', 20), dashed: true },
};

/** The literal the selection function picks next: the leftmost one, up to the first comma outside brackets. */
function selected(goal: string): [string, string] | null {
  if (!goal.startsWith('?- ') || goal === '?- .') return null;
  const body = goal.slice(3);
  let depth = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) return [body.slice(0, i), body.slice(i)];
  }
  // One literal: all of it but the end dot. A goal broken over lines has no dot on its first line.
  return body.endsWith('.') ? [body.slice(0, -1), '.'] : null;
}

interface BoxProps {
  b: SldBox;
  state: State;
  onPath: boolean;
  measure: ((text: string) => number) | null;
  onHover: (on: boolean) => void;
  /** The one node that Tab reaches. */
  tabStop: boolean;
  /** Focused by the keyboard. */
  ring: boolean;
  level: number;
  onFocus: (el: Element) => void;
  onBlur: () => void;
}

function Box({ b, state, onPath, measure, onHover, tabStop, ring, level, onFocus, onBlur }: BoxProps) {
  const kind = KINDS[b.kind];
  // The answer of a success is written under its box, not in it.
  const inside = b.lines.filter((l) => l.role !== 'answer');
  const answer = b.lines.filter((l) => l.role === 'answer');
  const w = answer.length && measure ? Math.max(...inside.map((l) => measure(l.text))) + 2 * PAD_X : b.w;
  const h = inside.length * LINE + 2 * PAD_Y;
  const x = b.x + (b.w - w) / 2;
  const first = inside[0]?.role === 'goal' ? selected(inside[0].text) : null;
  const stroke = state ? strokeOf(state, '') : onPath ? mix('--accent', 60) : kind.stroke;
  return (
    <g
      data-line={b.line}
      data-node={b.id}
      role="treeitem"
      aria-level={level}
      aria-label={b.lines.map((l) => l.text.trim()).join(' ')}
      tabIndex={tabStop ? 0 : -1}
      className="sld-node"
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      onFocus={(e) => onFocus(e.currentTarget)}
      onBlur={onBlur}
    >
      {ring && <rect x={x - 4} y={b.y - 4} width={w + 8} height={h + 8} rx={12} style={{ fill: 'none', stroke: 'var(--accent)' }} strokeWidth={2} />}
      <rect x={x} y={b.y + 1.5} width={w} height={h} rx={9} style={{ fill: kind.drop }} />
      <rect x={x} y={b.y} width={w} height={h} rx={9} style={{ fill: kind.fill, stroke }} strokeWidth={widthOf(state)} strokeDasharray={kind.dashed ? '4 3' : undefined} />
      {first && measure && <rect x={x + PAD_X + measure('?- ') - 2.5} y={b.y + PAD_Y + 1} width={measure(first[0]) + 5} height={LINE - 2} rx={4} style={{ fill: mix('--accent', 10) }} />}
      {inside.map((l, i) => (
        <text key={i} x={x + PAD_X} y={b.y + PAD_Y + LINE * (i + 0.5)} dominantBaseline="central" style={{ ...mono, fill: b.kind === 'failure' ? 'var(--bad)' : l.role === 'note' ? 'var(--muted)' : 'var(--ink)' }}>
          {l.role === 'goal' && l.text.startsWith('?- ') ? (
            <>
              <tspan style={{ fill: 'var(--accent)' }}>?-</tspan>
              {l.text.slice(2)}
            </>
          ) : (
            <Glyphs text={l.text} />
          )}
        </text>
      ))}
      {answer.map((l, i) => (
        <text key={`a${i}`} x={b.x + b.w / 2} y={b.y + h + 6 + LINE * (i + 0.5)} textAnchor="middle" dominantBaseline="central" style={{ ...mono, fill: 'var(--good)', fontWeight: 600 }}>
          <Glyphs text={l.text} />
        </text>
      ))}
      {b.name && (
        <text x={x + w + NAME_GAP} y={b.y + PAD_Y + LINE / 2} dominantBaseline="central" style={{ ...mono, fill: 'var(--accent)', fontSize: NAME_SIZE }}>
          @{b.name}
        </text>
      )}
    </g>
  );
}
