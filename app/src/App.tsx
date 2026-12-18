import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Chapter, ChapterRef, Course, Item, ItemRef, ThreadRef } from '../../src/types.ts';
import { allChapters, chapterOf, loadChapter } from './data.ts';
import { I18n, STRINGS, useLang, useT, type Lang } from './i18n.ts';
import { ChecklistBody } from './pages/ChecklistPage.tsx';
import { ExerciseBody } from './pages/ExercisePage.tsx';
import { href, useRoute } from './router.ts';
import { ProgressSection, UpdateNotice } from './Progress.tsx';
import { getItem, useStoreVersion } from './store.ts';
import { setTheme, useTheme } from './theme.ts';
import { Icon } from './icons.tsx';
import { CourseContext, doneCount, Html, ItemList, LevelMark, StatusMenu, StepList, TextStyle } from './ui.tsx';

const RAIL_KEY = 'wb-rail';

export function App({ course, lang: initial }: { course: Course; lang: Lang }) {
  const [lang, setLang] = useState(initial);
  // The rail can be hidden, which is kept in this browser for every page.
  const [railOpen, setRailOpen] = useState(() => localStorage.getItem(RAIL_KEY) !== 'closed');
  const toggleRail = () => {
    if (railOpen) localStorage.setItem(RAIL_KEY, 'closed');
    else localStorage.removeItem(RAIL_KEY);
    setRailOpen(!railOpen);
  };
  const route = useRoute();
  const chapterId = route.page === 'chapter' ? route.id : route.page === 'item' ? chapterOf(course, route.id) : undefined;
  const chapter = chapterId ? allChapters(course).find((c) => c.id === chapterId) : undefined;
  // The thread the page belongs to: its own, or the one an item was reached through, if the item is a step of it.
  const threadId = route.page === 'thread' ? route.id : route.page === 'item' ? route.via : undefined;
  const itemId = route.page === 'item' ? route.id : undefined;
  const thread = course.threads.find((t) => t.id === threadId && (!itemId || t.steps.some((s) => s.id === itemId)));

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  return (
    <I18n.Provider
      value={{
        t: STRINGS[lang],
        lang,
        setLang: (l) => {
          localStorage.setItem('wb-ui-lang', l);
          setLang(l);
        },
      }}
    >
      <CourseContext.Provider value={course}>
      {/* A workbench: one bar that never changes, the rail and the sheets on a desk below it. */}
      <div className={`frame${route.page === 'item' ? ' frame-item' : ''}${railOpen ? '' : ' rail-closed'}`}>
        <Bar
          course={course}
          chapter={chapter}
          thread={thread}
          item={route.page === 'item' && chapter?.built ? route.id : undefined}
          railOpen={railOpen}
          onToggleRail={toggleRail}
        />
        <Rail course={course} chapter={chapter} thread={thread} current={route.page === 'item' ? route.id : undefined} />
        <main className="desk" id="main">
          {route.page === 'home' && <HomePage course={course} />}
          {route.page === 'chapter' && (chapter ? <ChapterPage course={course} chapter={chapter} /> : <NotFound />)}
          {route.page === 'thread' && (thread ? <ThreadPage course={course} thread={thread} /> : <NotFound />)}
          {route.page === 'item' && (chapter ? <ItemPage key={route.id} course={course} chapterId={chapter.id} id={route.id} /> : <NotFound />)}
        </main>
      </div>
      </CourseContext.Provider>
      <UpdateNotice />
    </I18n.Provider>
  );
}

/** The bar on top of every page: where you are, and on an item page its status and the way on: through the thread the
 *  item was reached through, else through its chapter. */
function Bar({
  course,
  chapter,
  thread,
  item,
  railOpen,
  onToggleRail,
}: {
  course: Course;
  chapter?: ChapterRef;
  thread?: ThreadRef;
  item?: string;
  railOpen: boolean;
  onToggleRail: () => void;
}) {
  const t = useT();
  const { lang, setLang } = useLang();
  const theme = useTheme();
  const built = new Set(allChapters(course).filter((c) => c.built).map((c) => c.id));
  const items: { id: string; titleHtml: string }[] = thread
    ? thread.steps.filter((s) => built.has(s.chapter))
    : (chapter?.items ?? []).filter((i): i is Exclude<ItemRef, { kind: 'section' }> => i.kind !== 'section');
  const at = item ? items.findIndex((i) => i.id === item) : -1;
  const step = (i: number) => {
    const it = items[i];
    return it && { id: it.id, title: plain(it.titleHtml) };
  };
  return (
    <header className="bar">
      <button
        type="button"
        className="bar-button rail-toggle"
        onClick={onToggleRail}
        aria-expanded={railOpen}
        aria-controls="rail"
        aria-label={t.navigation}
        title={railOpen ? t.hideNavigation : t.showNavigation}
      >
        <Icon name="sidebar" />
      </button>
      <nav className="crumbs" aria-label={t.home}>
        <a className="bar-course" href={href.home()}>
          {course.title}
        </a>
        {thread ? (
          <>
            <span className="sep" aria-hidden="true">
              /
            </span>
            <a className="bar-chapter bar-thread" href={href.thread(thread.id)}>
              {thread.title}
            </a>
          </>
        ) : (
          chapter && (
            <>
              <span className="sep" aria-hidden="true">
                /
              </span>
              <a className="bar-chapter" href={href.chapter(chapter.id)}>
                {chapter.title}
              </a>
            </>
          )
        )}
      </nav>
      <div className="bar-tools">
        {at >= 0 && (
          <>
            <StatusMenu id={item!} />
            <Pager prev={step(at - 1)} next={step(at + 1)} at={at + 1} of={items.length} via={thread?.id} />
          </>
        )}
        <span className="bar-settings">
          <button type="button" className="rail-lang bar-button" onClick={() => setLang(lang === 'de' ? 'en' : 'de')} lang={lang === 'de' ? 'en' : 'de'}>
            {t.language}
          </button>
          <button
            type="button"
            className="bar-button bar-theme"
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={theme === 'dark' ? t.lightTheme : t.darkTheme}
            title={theme === 'dark' ? t.lightTheme : t.darkTheme}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        </span>
      </div>
    </header>
  );
}

const plain = (html: string) => new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';

function Rail({ course, chapter, thread, current }: { course: Course; chapter?: ChapterRef; thread?: ThreadRef; current?: string }) {
  const t = useT();
  if (thread)
    return (
      <nav id="rail" className="rail rail-thread" aria-label={t.threadNav}>
        <a className="rail-back" href={href.home()}>
          {t.threads}
        </a>
        <a className={`rail-chapter${current ? '' : ' current'}`} href={href.thread(thread.id)} aria-current={current ? undefined : 'page'}>
          <Html as="span" className="" html={thread.titleHtml} />
        </a>
        <StepList course={course} thread={thread} current={current} />
      </nav>
    );
  return (
    <nav id="rail" className="rail" aria-label={t.chapters}>
      {chapter ? (
        <>
          <a className="rail-back" href={href.home()}>
            {t.chapters}
          </a>
          <a className={`rail-chapter${current ? '' : ' current'}`} href={href.chapter(chapter.id)} aria-current={current ? undefined : 'page'}>
            {chapter.title}
          </a>
          <ItemList chapter={chapter} current={current} />
        </>
      ) : (
        <>
          <ChapterLinks course={course} />
          {course.threads.length > 0 && <ThreadLinks course={course} />}
        </>
      )}
    </nav>
  );
}

function ChapterLinks({ course, detailed = false }: { course: Course; detailed?: boolean }) {
  const t = useT();
  useStoreVersion();
  return (
    <>
      {course.parts.map((p, pi) => (
        <section key={pi} className="part">
          <h2 className="part-title">{p.title}</h2>
          {detailed && p.summary && <p className="part-summary">{p.summary}</p>}
          <ol className="chapter-list">
            {p.chapters.map((c) => {
              const [done, of] = doneCount(c);
              return (
                <li key={c.id} className={c.built ? '' : 'unbuilt'}>
                  {c.built ? (
                    <a href={href.chapter(c.id)}>
                      <span className="chapter-name">{c.title}</span>
                      {detailed && <span className="chapter-progress">{t.itemsDone(done, of)}</span>}
                    </a>
                  ) : (
                    <span title={t.notBuilt}>
                      <span className="chapter-name">{c.title}</span>
                      {detailed && <span className="chapter-progress">{t.notBuilt}</span>}
                    </span>
                  )}
                  {detailed && c.summary && <p className="chapter-summary">{c.summary}</p>}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </>
  );
}

function HomePage({ course }: { course: Course }) {
  useEffect(() => {
    document.title = course.title;
  }, [course]);
  return (
    <article className="sheet page home">
      {course.landing ? (
        <>
          <TextStyle text={course.landing} />
          <Html html={course.landing.html} />
        </>
      ) : (
        <h1>{course.title}</h1>
      )}
      <div className="home-chapters">
        <ChapterLinks course={course} detailed />
      </div>
      {course.threads.length > 0 && (
        <div className="home-threads">
          <ThreadLinks course={course} detailed />
        </div>
      )}
      <ProgressSection course={course} />
    </article>
  );
}

/** The threads, laid out as a part: on the home page each with how far the student is, in the rail as plain links. */
function ThreadLinks({ course, detailed = false }: { course: Course; detailed?: boolean }) {
  const t = useT();
  useStoreVersion();
  return (
    <section className="part threads">
      <h2 className="part-title">{t.threads}</h2>
      {detailed && <p className="part-summary">{t.threadsLede}</p>}
      <ol className="chapter-list">
        {course.threads.map((th) => {
          const [done, of] = doneCount(th);
          return (
            <li key={th.id}>
              <a href={href.thread(th.id)}>
                <Html as="span" className="chapter-name" html={th.titleHtml} />
                {detailed && <span className="chapter-progress">{t.itemsDone(done, of)}</span>}
              </a>
              {detailed && th.summary && <p className="chapter-summary">{th.summary}</p>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function ThreadPage({ course, thread }: { course: Course; thread: ThreadRef }) {
  const t = useT();
  useStoreVersion();
  useEffect(() => {
    document.title = `${thread.title} – ${course.title}`;
  }, [thread, course]);
  const built = new Set(allChapters(course).filter((c) => c.built).map((c) => c.id));
  const open = thread.steps.filter((s) => built.has(s.chapter));
  const [done, of] = doneCount(thread);
  // The way on: the first open step not done yet, else the first.
  const next = open.find((s) => getItem(s.id).status !== 'done') ?? open[0];
  return (
    <article className="sheet page thread">
      <h1>
        <Html as="span" className="" html={thread.titleHtml} />
      </h1>
      {thread.summary && <p className="lede">{thread.summary}</p>}
      <p className="thread-facts">
        {t.itemsDone(done, of)}
      </p>
      <StepList course={course} thread={thread} detailed />
      {next && (
        <p>
          <a className="button primary" href={href.item(next.id, thread.id)}>
            {done > 0 && done < of ? t.continueThread : t.next}
          </a>
        </p>
      )}
    </article>
  );
}

function ChapterPage({ course, chapter }: { course: Course; chapter: ChapterRef }) {
  const t = useT();
  const full = useChapter(chapter.id, course.version);
  useEffect(() => {
    document.title = `${chapter.title} – ${course.title}`;
  }, [chapter, course]);
  if (!chapter.built) return <NotFound />;
  const first = chapter.items.find((i) => i.kind !== 'section');
  return (
    <article className="sheet page chapter">
      <h1>{chapter.title}</h1>
      {chapter.summary && <p className="lede">{chapter.summary}</p>}
      {full && full !== 'error' && full.intro && (
        <div className="chapter-intro">
          <TextStyle text={full.intro} />
          <Html html={full.intro.html} />
        </div>
      )}
      <ItemList chapter={chapter} detailed />
      {first && (
        <p>
          <a className="button primary" href={href.item(first.id)}>
            {t.next}
          </a>
        </p>
      )}
    </article>
  );
}

function useChapter(id: string, version: string): Chapter | 'error' | null {
  const [ch, setCh] = useState<Chapter | 'error' | null>(null);
  useEffect(() => {
    let live = true;
    setCh(null);
    loadChapter(id, version).then(
      (c) => live && setCh(c),
      () => live && setCh('error'),
    );
    return () => {
      live = false;
    };
  }, [id, version]);
  return ch;
}

function ItemPage({ course, chapterId, id }: { course: Course; chapterId: string; id: string }) {
  const t = useT();
  const chapter = useChapter(chapterId, course.version);
  const item = chapter && chapter !== 'error' ? chapter.items.find((i): i is Exclude<Item, { kind: 'section' }> => i.kind !== 'section' && i.id === id) : undefined;
  useEffect(() => {
    if (item) document.title = `${item.title} – ${course.title}`;
  }, [item, course]);
  if (chapter === null) return null;
  if (chapter === 'error') return <p className="sheet page">{t.loadFailed}</p>;
  if (!item) return <NotFound />;

  const kindLabel = item.kind === 'exercise' ? t.exercise : item.kind === 'lesson' ? t.lesson : t.checklist;
  // The title opens the first sheet, in the same place on every kind of item.
  const title = (
    <header className="title-block">
      <p className="item-kind">
        <span>{kindLabel}</span>
        {item.kind === 'exercise' && <LevelMark level={item.level} />}
        {item.kind !== 'checklist' && item.extra && <span className="tag">{t.extra}</span>}
      </p>
      <h1>
        <Html as="span" className="" html={item.titleHtml} />
      </h1>
    </header>
  );

  return (
    <div className={`item item-${item.kind}${item.kind === 'exercise' ? ' item-split' : ''}`}>
      <TextStyle text={item.text} />
      {item.kind === 'exercise' ? (
        <ExerciseBody ex={item} title={title} />
      ) : (
        <ReadingSheet title={title}>
          {item.kind === 'checklist' ? <ChecklistBody cl={item} /> : <Html html={item.text.html} />}
        </ReadingSheet>
      )}
    </div>
  );
}

const OUTLINE_KEY = 'wb-outline';

/** A lesson or checklist: one sheet to read, and beside it, on a wide screen, its sections. The list of sections can
 *  be collapsed, which is kept in this browser for every page. */
function ReadingSheet({ title, children }: { title: ReactNode; children: ReactNode }) {
  const t = useT();
  const body = useRef<HTMLDivElement>(null);
  const [heads, setHeads] = useState<HTMLElement[]>([]);
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState(() => localStorage.getItem(OUTLINE_KEY) !== 'closed');
  const toggle = () => {
    if (open) localStorage.setItem(OUTLINE_KEY, 'closed');
    else localStorage.removeItem(OUTLINE_KEY);
    setOpen(!open);
  };
  useEffect(() => {
    const hs = [...(body.current?.querySelectorAll<HTMLElement>('.text h2') ?? [])].filter((h) => !h.closest('[data-widget]'));
    setHeads(hs.length > 1 ? hs : []);
  }, []);
  useEffect(() => {
    if (!heads.length) return;
    const on = () => {
      const i = heads.findLastIndex((h) => h.getBoundingClientRect().top < 140);
      setAt(Math.max(i, 0));
    };
    on();
    addEventListener('scroll', on, { passive: true });
    return () => removeEventListener('scroll', on);
  }, [heads]);
  return (
    <>
      <article className="sheet reading">
        {title}
        <div className="item-body" ref={body}>
          {children}
        </div>
      </article>
      {heads.length > 0 && (
        <nav className="outline" aria-label={t.onThisPage}>
          <h2>
            <button type="button" className="outline-toggle" aria-expanded={open} aria-controls="outline-list" onClick={toggle}>
              {t.onThisPage}
              <Icon name="down" size={14} />
            </button>
          </h2>
          <div className="outline-list" id="outline-list" hidden={!open}>
            {heads.map((h, i) => (
              <button key={i} type="button" aria-current={i === at ? 'location' : undefined} onClick={() => h.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
                {h.textContent}
              </button>
            ))}
          </div>
        </nav>
      )}
    </>
  );
}

/** Previous and next item of the chapter or thread, and where this one is. */
function Pager({ prev, next, at, of, via }: { prev?: { id: string; title: string }; next?: { id: string; title: string }; at: number; of: number; via?: string }) {
  const t = useT();
  const step = (to: { id: string; title: string } | undefined, dir: 'prev' | 'next') => {
    const label = `${dir === 'prev' ? t.previous : t.next}: ${to?.title ?? ''}`;
    const icon = <Icon name={dir === 'prev' ? 'left' : 'right'} />;
    return to ? (
      <a className="pager-step" href={href.item(to.id, via)} rel={dir} aria-label={label} title={label}>
        {icon}
      </a>
    ) : (
      <span className="pager-step" aria-hidden="true">
        {icon}
      </span>
    );
  };
  return (
    <nav className="pager" aria-label={via ? t.threadNav : t.chapterNav}>
      {step(prev, 'prev')}
      <span className="pager-at">{t.position(at, of)}</span>
      {step(next, 'next')}
    </nav>
  );
}

function NotFound() {
  const t = useT();
  return (
    <article className="sheet page">
      <p>{t.notFound}</p>
      <p>
        <a href={href.home()}>{t.home}</a>
      </p>
    </article>
  );
}
