import { useContext } from 'react';
import type { ItemRef } from '../../../src/types.ts';
import { allChapters } from '../data.ts';
import { Icon } from '../icons.tsx';
import { href } from '../router.ts';
import { getItem, useStoreVersion } from '../store.ts';
import { useT } from '../i18n.ts';
import { CourseContext, Html, LevelMark, StatusRing } from '../ui.tsx';
import type { Part } from './host.ts';
import { cx, Frame } from './kit.tsx';
import { useW } from './strings.ts';

type Linked = Exclude<ItemRef, { kind: 'section' }>;

/**
 * Exercises (or lessons) to do next, at the end of a lesson: a list to click through, each with its status. An item
 * whose chapter is not in this build is listed with its title, but not as a link.
 */
export function Practice({ ids, parts, fallback }: { ids: string[]; parts: Part[]; fallback: string }) {
  const t = useT();
  const w = useW();
  const course = useContext(CourseContext);
  useStoreVersion();
  const note = parts.find((p) => p.name === 'note');
  const comment = (id: string) => parts.find((p) => p.name === 'comment' && p.attrs['id'] === id);
  const items = new Map<string, Linked>();
  for (const ch of course ? allChapters(course) : []) for (const i of ch.items) if (i.kind !== 'section') items.set(i.id, i);
  // The titles the build filled into the plain list, for items not in this build.
  const titles = new Map<string, string>();
  const plain = document.createElement('div');
  plain.innerHTML = fallback;
  plain.querySelectorAll<HTMLElement>('[data-xref]').forEach((a) => titles.set(a.dataset['xref']!, a.innerHTML));
  if (!ids.length) return null;

  return (
    <Frame role="practise" title={w.practiceTitle} className="w-practice">
      {note ? <Html html={note.html} className="text w-small w-muted" /> : null}
        <ul>
          {ids.map((id) => {
            const item = items.get(id);
            const remark = comment(id);
            const status = getItem(id).status;
            const inside = (
              <>
                <span className="w-practice-mark">{item?.kind === 'lesson' ? <Icon name="book" size={15} /> : <StatusRing status={status} />}</span>
                <Html as="span" className={cx('w-practice-title', status === 'done' && 'w-muted')} html={item?.titleHtml ?? titles.get(id) ?? id} />
                <span className="w-practice-remark">{remark ? <span dangerouslySetInnerHTML={{ __html: remark.html }} /> : null}</span>
                <span>{item?.kind === 'exercise' ? <LevelMark level={item.level} /> : null}</span>
                {item ? <Icon name="right" size={15} /> : <span />}
              </>
            );
            return (
              <li key={id}>
                {item ? (
                  <a href={href.item(id)}>{inside}</a>
                ) : (
                  <span className="w-practice-pending" title={t.notBuilt}>
                    {inside}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
    </Frame>
  );
}
