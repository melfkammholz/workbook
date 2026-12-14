// Hash routes, so the site works from any static host and from a file path:
//   #/                          home
//   #/chapter/<id>              a chapter
//   #/thread/<id>               a thread: a path through items of several chapters
//   #/item/<id>                 an exercise, lesson or checklist
//   #/item/<id>?via=<thread>    the same, reached through a thread: the way on follows the thread
import { useEffect, useState } from 'react';

export type Route =
  | { page: 'home' }
  | { page: 'chapter'; id: string }
  | { page: 'thread'; id: string }
  | { page: 'item'; id: string; via?: string };

export function parseRoute(hash: string): Route {
  const m = /^#\/(chapter|thread|item)\/([^/?#]+)(?:\?([^#]*))?/.exec(hash);
  if (!m) return { page: 'home' };
  const id = decodeURIComponent(m[2]!);
  if (m[1] !== 'item') return { page: m[1] as 'chapter' | 'thread', id };
  const via = new URLSearchParams(m[3] ?? '').get('via');
  return via ? { page: 'item', id, via } : { page: 'item', id };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parseRoute(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const href = {
  home: () => '#/',
  chapter: (id: string) => `#/chapter/${encodeURIComponent(id)}`,
  thread: (id: string) => `#/thread/${encodeURIComponent(id)}`,
  item: (id: string, via?: string) => `#/item/${encodeURIComponent(id)}${via ? `?via=${encodeURIComponent(via)}` : ''}`,
};
