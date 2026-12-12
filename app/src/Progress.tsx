// Where the student's work lives: saving it to a file and loading it back, whether the workbook works offline, and
// the notice that a new version is ready.
import { useRef, useState } from 'react';
import type { Course } from '../../src/types.ts';
import { useLang, useT } from './i18n.ts';
import { Icon } from './icons.tsx';
import { applyUpdate, useOffline } from './offline.ts';
import { makeBackup, readBackup, restoreBackup } from './store.ts';

const slug = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'workbook';

export function ProgressSection({ course }: { course: Course }) {
  const t = useT();
  const { lang } = useLang();
  const offline = useOffline();
  const file = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);

  const save = () => {
    const b = makeBackup(course.title);
    const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 1)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug(course.title)}-${t.progressFile}-${b.exported.slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage(null);
  };

  const load = async (f: File) => {
    const b = readBackup(await f.text());
    if (!b) return setMessage({ text: t.notABackup, bad: true });
    const n = Object.keys(b.items).length;
    const when = b.exported ? new Date(b.exported).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }) : '';
    if (!confirm(t.loadConfirm(n, when, b.course && b.course !== course.title ? b.course : ''))) return;
    await restoreBackup(b);
    setMessage({ text: t.loaded(n) });
  };

  return (
    <section className="progress" aria-labelledby="progress-title">
      <h2 id="progress-title">{t.yourProgress}</h2>
      <p>{t.progressWhere}</p>
      <div className="progress-actions">
        <button type="button" className="secondary with-icon" onClick={save}>
          <Icon name="download" />
          {t.saveProgress}
        </button>
        <button type="button" className="secondary with-icon" onClick={() => file.current?.click()}>
          <Icon name="upload" />
          {t.loadProgress}
        </button>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) load(f);
          }}
        />
      </div>
      {message && (
        <p className={`progress-message${message.bad ? ' bad' : ''}`} role="status">
          {message.text}
        </p>
      )}
      {offline.supported && (
        <p className="progress-offline">
          {offline.app ? (
            <>
              <Icon name="check" /> {t.offlineReady} {course.runtimes.includes('haskell') && (offline.runtime ? t.offlineRuntime : t.offlineNoRuntime)}
            </>
          ) : (
            t.offlinePending
          )}
        </p>
      )}
    </section>
  );
}

export function UpdateNotice() {
  const t = useT();
  const { update } = useOffline();
  if (!update) return null;
  return (
    <div className="update-notice" role="status">
      <span>{t.updateReady}</span>
      <button type="button" className="primary small" onClick={applyUpdate}>
        {t.reload}
      </button>
    </div>
  );
}
