// Loading the build's data (data/course.json, data/chapters/<id>.json).
import type { Chapter, Course } from '../../src/types.ts';

const cache = new Map<string, Promise<Chapter>>();

export async function loadCourse(): Promise<Course> {
  const r = await fetch('./data/course.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error(`data/course.json: ${r.status}`);
  return r.json();
}

/** One chapter with all its texts and code; kept once loaded. */
export function loadChapter(id: string, version: string): Promise<Chapter> {
  let p = cache.get(id);
  if (!p) {
    p = fetch(`./data/chapters/${id}.json?v=${version}`).then((r) => {
      if (!r.ok) throw new Error(`data/chapters/${id}.json: ${r.status}`);
      return r.json();
    });
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return p;
}

/** The chapter an item is in, from the course index. */
export function chapterOf(course: Course, itemId: string): string | undefined {
  for (const part of course.parts)
    for (const ch of part.chapters) if (ch.items.some((i) => i.kind !== 'section' && i.id === itemId)) return ch.id;
  return undefined;
}

export const allChapters = (course: Course) => course.parts.flatMap((p) => p.chapters);
