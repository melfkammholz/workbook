// A handle between two panes that the student drags to share the room between them. It sets one CSS variable on
// the parent, the first pane's share (0 to 1), which the stylesheet turns into flex-grow on both panes, so a pane
// swapped for another (the solution for the editor) keeps the size. The share is remembered in this browser.
import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';

interface Props {
  /** The CSS variable's name, without `--`; also where the share is remembered. */
  name: string;
  /** row: the panes are side by side; column: one above the other. */
  axis: 'row' | 'column';
  label: string;
  min?: number;
  max?: number;
}

const key = (name: string) => `wb.split.${name}`;

export function Splitter({ name, axis, label, min = 0.2, max = 0.8 }: Props) {
  const handle = useRef<HTMLDivElement>(null);
  const clamp = (f: number) => Math.min(max, Math.max(min, f));
  const set = (f: number, save: boolean) => {
    const parent = handle.current?.parentElement;
    if (!parent) return;
    parent.style.setProperty(`--${name}`, String(f));
    handle.current!.setAttribute('aria-valuenow', String(Math.round(f * 100)));
    if (save) localStorage.setItem(key(name), String(f));
  };
  useLayoutEffect(() => {
    const saved = Number(localStorage.getItem(key(name)));
    if (saved > 0 && saved < 1) set(clamp(saved), false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  const least = (el: Element | null) => {
    if (!el) return 0;
    const cs = getComputedStyle(el);
    return parseFloat(axis === 'row' ? cs.minWidth : cs.minHeight) || 0;
  };
  const size = (el: Element | null) => (el ? (axis === 'row' ? el.getBoundingClientRect().width : el.getBoundingClientRect().height) : 0);
  const share = () => {
    const a = size(handle.current!.previousElementSibling);
    const b = size(handle.current!.nextElementSibling);
    return a + b > 0 ? a / (a + b) : 0.5;
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    const a = size(el.previousElementSibling);
    const total = a + size(el.nextElementSibling);
    if (!total) return;
    const start = axis === 'row' ? e.clientX : e.clientY;
    el.setPointerCapture(e.pointerId);
    document.body.classList.add(`dragging-${axis}`);
    // Clamp in pixels to the panes' own minimum sizes as well, so the handle never runs ahead of a pane that
    // has stopped and then sits still on the way back.
    const lo = least(el.previousElementSibling);
    const hi = total - least(el.nextElementSibling);
    let last = a / total;
    const move = (m: globalThis.PointerEvent) => {
      const px = Math.min(hi, Math.max(lo, a + (axis === 'row' ? m.clientX : m.clientY) - start));
      last = clamp(px / total);
      set(last, false);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      document.body.classList.remove(`dragging-${axis}`);
      set(last, true);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === (axis === 'row' ? 'ArrowLeft' : 'ArrowUp') ? -0.03 : e.key === (axis === 'row' ? 'ArrowRight' : 'ArrowDown') ? 0.03 : 0;
    if (!step) return;
    e.preventDefault();
    set(clamp(share() + step), true);
  };

  return (
    <div
      ref={handle}
      className={`splitter splitter-${axis}`}
      role="separator"
      aria-orientation={axis === 'row' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuemin={Math.round(min * 100)}
      aria-valuemax={Math.round(max * 100)}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => {
        handle.current?.parentElement?.style.removeProperty(`--${name}`);
        localStorage.removeItem(key(name));
      }}
    />
  );
}
