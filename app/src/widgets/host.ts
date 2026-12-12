// Finding widgets in compiled text: Typst writes a `div[data-widget]` whose parts (`div[data-part]`) are ordinary
// compiled Typst. The host is emptied and its component mounted in its place (Text in ui.tsx).

export interface Part {
  name: string;
  attrs: Record<string, string>;
  /** The part as compiled, sub-parts included. */
  html: string;
  parts: Part[];
}

export interface WidgetHost {
  key: string;
  el: HTMLElement;
  kind: string;
  /** The widget's `data-*` attributes, as `dataset` names them (`data-config` → `config`). */
  attrs: Record<string, string>;
  parts: Part[];
  /** What Typst wrote inside, for a kind this app does not know. */
  html: string;
}

const dataOf = (el: HTMLElement): Record<string, string> => ({ ...el.dataset }) as Record<string, string>;

function partsOf(el: Element): Part[] {
  return [...el.children]
    .filter((c): c is HTMLElement => c instanceof HTMLElement && c.dataset['part'] !== undefined)
    .map((c) => ({ name: c.dataset['part']!, attrs: dataOf(c), html: c.innerHTML, parts: partsOf(c) }));
}

let counter = 0;
/** What was read from a host before it was emptied: effects may run twice on the same element. */
const taken = new WeakMap<HTMLElement, WidgetHost>();

/** Finds the outermost widgets of a text and empties them. A widget inside a part is left to that part's own text. */
export function takeWidgets(root: HTMLElement, known: (kind: string) => boolean): WidgetHost[] {
  // A remark the author put in the text (`aside[data-wb=remark]`) is shown as a widget too.
  const kindOf = (el: HTMLElement) => el.dataset['widget'] ?? 'remark';
  const hosts = [...root.querySelectorAll<HTMLElement>('div[data-widget], aside[data-wb="remark"]')].filter((el) => {
    const outer = el.parentElement?.closest('[data-widget], aside[data-wb="remark"]');
    return (!outer || !root.contains(outer)) && known(kindOf(el));
  });
  return hosts.map((el) => {
    let host = taken.get(el);
    if (!host) {
      host = { key: `w${counter++}`, el, kind: kindOf(el), attrs: dataOf(el), parts: partsOf(el), html: el.innerHTML };
      taken.set(el, host);
      el.replaceChildren();
    }
    return host;
  });
}
