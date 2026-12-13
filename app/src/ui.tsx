// Small pieces shared by the pages.
import { createContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './icons.tsx';
import type { ChapterRef, Course, ItemRef, ItemText } from '../../src/types.ts';
import { takeWidgets, type WidgetHost } from './widgets/host.ts';
import { KINDS, Widget } from './widgets/Widget.tsx';
import { href } from './router.ts';
import { getItem, useItem, useStoreVersion } from './store.ts';
import { useT, type Status } from './i18n.ts';

/** The course, for what a text links to (the `practice` widget). */
export const CourseContext = createContext<Course | null>(null);

/** HTML compiled by the build from the author's Typst. Widgets in it come to life (widgets/Widget.tsx). */
export function Html({ html, className = 'text', as: Tag = 'div' }: { html: string; className?: string; as?: 'div' | 'span' }) {
  if (Tag === 'div' && (html.includes('data-widget') || html.includes('data-wb="remark"'))) return <WithWidgets key={html} html={html} className={className} />;
  return <Tag className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

function WithWidgets({ html, className }: { html: string; className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hosts, setHosts] = useState<WidgetHost[]>([]);
  useLayoutEffect(() => {
    if (ref.current) setHosts(takeWidgets(ref.current, (kind) => KINDS.has(kind)));
  }, []);
  return (
    <>
      <div ref={ref} className={className} dangerouslySetInnerHTML={{ __html: html }} />
      {hosts.map((h) => createPortal(<Widget host={h} />, h.el, h.key))}
    </>
  );
}

/** A text's own CSS, if it differs from the shared data/typst.css. */
export function TextStyle({ text }: { text: ItemText }) {
  return text.css ? <style>{text.css}</style> : null;
}

/** The status as a ring: empty, half, full, or with a mark for "review later". */
export function StatusRing({ status, size = 16, decorative = false }: { status: Status; size?: number; decorative?: boolean }) {
  const t = useT();
  const a11y = decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': t.statuses[status] };
  return (
    <svg className={`ring ring-${status}`} width={size} height={size} viewBox="0 0 16 16" {...a11y}>
      <circle cx="8" cy="8" r="6.25" className="ring-track" />
      {status === 'progress' && <path d="M8 1.75 A6.25 6.25 0 0 1 8 14.25 Z" className="ring-fill" />}
      {status === 'done' && <circle cx="8" cy="8" r="6.25" className="ring-fill" />}
      {status === 'done' && <path d="M5 8.2 7.1 10.2 11 6" className="ring-check" />}
      {status === 'review' && <circle cx="8" cy="8" r="2.4" className="ring-fill" />}
    </svg>
  );
}

const STATUSES: Status[] = ['todo', 'progress', 'done', 'review'];

/** The item's status: one button showing it, opening a menu with all four. */
export function StatusMenu({ id }: { id: string }) {
  const t = useT();
  const [state, update] = useItem(id);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const keys = (e: KeyboardEvent) => {
    const items = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => items[(i + items.length) % items.length]?.focus();
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Escape') close();
    else if (e.key === 'Tab') setOpen(false);
    else return;
    if (e.key !== 'Tab') e.preventDefault();
  };

  return (
    <div className="status-menu" ref={box} onKeyDown={open ? keys : undefined}>
      <button
        ref={button}
        type="button"
        className={`status-button status-${state.status}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`${t.status}: ${t.statuses[state.status]}`}
        onClick={() => setOpen((o) => !o)}
      >
        <StatusRing status={state.status} decorative />
        <span>{t.statuses[state.status]}</span>
        <Icon name="down" size={14} />
      </button>
      {open && (
        <div className="status-options" role="menu" id={menuId} aria-label={t.status}>
          {STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              role="menuitemradio"
              aria-checked={state.status === s}
              tabIndex={-1}
              onClick={() => {
                update(() => ({ status: s }));
                close();
              }}
            >
              <StatusRing status={s} decorative />
              <span>{t.statuses[s]}</span>
              {state.status === s && <Icon name="check" size={14} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function LevelMark({ level }: { level: 1 | 2 | 3 }) {
  const t = useT();
  return (
    <span className="level" title={t.level(level)} aria-label={t.level(level)}>
      {[1, 2, 3].map((n) => (
        <i key={n} className={n <= level ? 'on' : ''} />
      ))}
    </span>
  );
}

/** The items of a chapter, for the rail and the chapter page. */
export function ItemList({ chapter, current, detailed = false }: { chapter: ChapterRef; current?: string; detailed?: boolean }) {
  const t = useT();
  useStoreVersion();
  // A checklist that ends a chapter with sections is about the whole chapter, not the last section: set it apart.
  const last = chapter.items.length - 1;
  const divideAt = chapter.items[last]?.kind === 'checklist' && chapter.items.some((i) => i.kind === 'section') ? last : -1;
  return (
    <ol className={`item-list${detailed ? ' detailed' : ''}`}>
      {chapter.items.flatMap((it, i) => [
        ...(i === divideAt ? [<li key="divider" className="item-divider" role="separator" />] : []),
        it.kind === 'section' ? (
          <li key={`s${i}`} className="item-section">
            <Html as="span" className="" html={it.titleHtml} />
          </li>
        ) : (
          <li key={it.id} className={it.id === current ? 'current' : ''}>
            <a href={href.item(it.id)} aria-current={it.id === current ? 'page' : undefined}>
              <StatusRing status={getItem(it.id).status} />
              <Html as="span" className="item-title" html={it.titleHtml} />
              {detailed && <ItemMeta it={it} />}
            </a>
          </li>
        ),
      ])}
      {!chapter.items.length && <li className="item-empty">{t.notBuilt}</li>}
    </ol>
  );
}

function ItemMeta({ it }: { it: Exclude<ItemRef, { kind: 'section' }> }) {
  const t = useT();
  return (
    <span className="item-meta">
      {it.kind === 'exercise' && <LevelMark level={it.level} />}
      {it.kind === 'checklist' && <span className="tag">{t.checklist}</span>}
      {it.kind === 'lesson' && <span className="tag">{t.lesson}</span>}
      {'extra' in it && it.extra && <span className="tag">{t.extra}</span>}
    </span>
  );
}

export function doneCount(chapter: ChapterRef): [number, number] {
  const ids = chapter.items.flatMap((i) => (i.kind === 'section' ? [] : [i.id]));
  return [ids.filter((id) => getItem(id).status === 'done').length, ids.length];
}
