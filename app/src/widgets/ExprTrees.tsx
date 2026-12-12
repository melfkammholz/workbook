import { useMemo } from 'react';
import { nodeOf } from '../../../src/widgets/evaluations.ts';
import type { Term } from '../../../src/widgets/fold.ts';
import { TreePicture } from './FoldTree.tsx';
import { Code, Frame } from './kit.tsx';

/** Splits an application into its pieces at the top level: `f 1 (g 2) "s"` → f, 1, (g 2), "s". */
function pieces(src: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  let quote = false;
  for (const ch of src.trim()) {
    if (ch === '"') quote = !quote;
    if (!quote && '(['.includes(ch)) depth++;
    if (!quote && ')]'.includes(ch)) depth--;
    if (!quote && depth === 0 && /\s/.test(ch)) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

/** Any application as a tree: the function above, its arguments below. */
function treeOf(src: string, colors: Record<string, number>): Term {
  let s = src.trim();
  while (s.startsWith('(') && s.endsWith(')') && pieces(s).length === 1 && s.length > 2) s = s.slice(1, -1).trim();
  const ps = pieces(s);
  const color = (name: string) => (colors[name] ? colors[name]! - 1 : null);
  if (ps.length <= 1) return { ci: color(s), text: s, children: [] };
  const [head, ...args] = ps;
  return { ci: color(head!) ?? 2, text: head!, children: args.map((a) => treeOf(a, colors)) };
}

/** A few expressions drawn as trees side by side, each with a caption. */
export function ExprTrees({ config }: { config: string }) {
  const cfg = useMemo(() => JSON.parse(config) as { trees: { expr: string; caption?: string }[]; colors?: Record<string, number> }, [config]);
  return (
    <Frame>
      <div className="w-two">
        {cfg.trees.map((t, i) => (
          <div key={i} className="w-column">
            <TreePicture tree={nodeOf(treeOf(t.expr, cfg.colors ?? {}))} label={(n) => n.term.text} done={new Set()} valueOf={() => ''} aria={t.expr} />
            <p className="w-caption">
              <Code>{t.caption ?? t.expr}</Code>
            </p>
          </div>
        ))}
      </div>
    </Frame>
  );
}
