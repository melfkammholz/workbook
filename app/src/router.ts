// Hash routes, so the site works from any static host and from a file path:
//   #/                 home
//   #/chapter/<id>     a chapter
//   #/item/<id>        an exercise, lesson or checklist
import { useEffect, useState } from 'react';

export type Route = { page: 'home' } | { page: 'chapter'; id: string } | { page: 'item'; id: string };

export function parseRoute(hash: string): Route {
  const m = /^#\/(chapter|item)\/([^/?#]+)/.exec(hash);
  if (m) return { page: m[1] as 'chapter' | 'item', id: decodeURIComponent(m[2]!) };
  return { page: 'home' };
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
  item: (id: string) => `#/item/${encodeURIComponent(id)}`,
};
