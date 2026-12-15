// sld-tree: an SLD tree in a text, in the viewer of the SLD exercises. The build has checked and read it (`data-results`).
import { useMemo } from 'react';
import { parseSldTree } from '../sld/parse.ts';
import { SldTreeView } from '../sld/SldTreeView.tsx';

const nothing = () => {};

export function SldPicture({ source, results }: { source: string; results: string | undefined }) {
  const tree = useMemo(() => parseSldTree(results ?? ''), [results]);
  // The build fails on a tree it cannot read; the dev server still shows the page, with the tree as written.
  if (!tree) return <pre>{source}</pre>;
  return <SldTreeView inText tree={tree} stale={false} problems={[]} cursorLine={0} source={source} onSelectLine={nothing} onHoverLine={nothing} />;
}
