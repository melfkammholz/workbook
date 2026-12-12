import { useState } from 'react';
import type { Checklist } from '../../../src/types.ts';
import { useT } from '../i18n.ts';
import { useItem } from '../store.ts';
import { Html } from '../ui.tsx';

export function ChecklistBody({ cl }: { cl: Checklist }) {
  return (
    <>
      <Html html={cl.text.html} />
      <ol className="questions">
        {cl.text.questions.map((q) => (
          <Question key={q.id} itemId={cl.id} id={q.id} html={q.html} />
        ))}
      </ol>
    </>
  );
}

function Question({ itemId, id, html }: { itemId: string; id: string; html: string }) {
  const t = useT();
  const [state, update] = useItem(itemId);
  const answer = state.ratings[id] ?? { rating: 0, note: '' };
  const [noteOpen, setNoteOpen] = useState(!!answer.note);
  const set = (patch: Partial<typeof answer>) => update((s) => ({ ratings: { ...s.ratings, [id]: { ...(s.ratings[id] ?? { rating: 0, note: '' }), ...patch } } }));
  return (
    <li className="question">
      <Html html={html} />
      <div className="rating" role="radiogroup" aria-label={t.status}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={answer.rating === n}
            className={answer.rating === n ? 'on' : answer.rating > n ? 'below' : ''}
            onClick={() => set({ rating: answer.rating === n ? 0 : n })}
          >
            {t.rating(n)}
          </button>
        ))}
      </div>
      {noteOpen ? (
        <textarea className="question-note" aria-label={t.note} placeholder={t.note} value={answer.note} onChange={(e) => set({ note: e.target.value })} />
      ) : (
        <button type="button" className="quiet small" onClick={() => setNoteOpen(true)}>
          {t.note}
        </button>
      )}
    </li>
  );
}
