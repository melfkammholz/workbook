// One family for prose and code: Recursive, its MONO axis set to 0 for text and 1 for code.
import '@fontsource-variable/recursive/full.css';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { loadCourse } from './data.ts';
import { initialLang, STRINGS } from './i18n.ts';
import { registerOffline } from './offline.ts';
import { initTheme } from './theme.ts';
import { openStore } from './store.ts';
import './styles.css';
import './widgets/widgets.css';

initTheme();
registerOffline();

const root = createRoot(document.getElementById('root')!);

try {
  const [course] = await Promise.all([loadCourse(), openStore()]);
  // Typst's CSS that most texts share (MathML layout), versioned with the content.
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = `./data/typst.css?v=${course.version}`;
  document.head.append(css);
  document.title = course.title;
  root.render(<App course={course} lang={initialLang(course.language)} />);
} catch (e) {
  console.error(e);
  const t = STRINGS[navigator.language.startsWith('de') ? 'de' : 'en'];
  root.render(<p className="page">{t.loadFailed}</p>);
}
