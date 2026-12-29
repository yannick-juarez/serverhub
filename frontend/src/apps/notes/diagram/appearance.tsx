import type { ReactElement } from 'react';
import { LuCircle, LuDiamond, LuRectangleHorizontal, LuSquare, LuStickyNote, LuTableProperties, LuType } from 'react-icons/lu';
import type { DiagramShape, EdgeStyle } from './model';

export const SHAPE_ICONS: Record<DiagramShape, ReactElement> = {
  box: <LuSquare />, rounded: <LuRectangleHorizontal />, ellipse: <LuCircle />, diamond: <LuDiamond />,
  class: <LuTableProperties />, sticky: <LuStickyNote />, text: <LuType />,
};

export const EDGE_COLOR = 'rgba(203,213,225,0.75)';
export const SELECTED_COLOR = 'rgba(250,204,21,0.95)';

/** Stroke and markers of a link style: the head sits on the `to` end, a composition diamond on the `from` end. */
export function edgeAppearance(style: EdgeStyle, selected: boolean) {
  const suffix = selected ? 's' : 'n';
  const stroke = selected ? SELECTED_COLOR : EDGE_COLOR;
  switch (style) {
    case 'line': return { stroke, dash: undefined, start: undefined, end: undefined };
    case 'arrow': return { stroke, dash: undefined, start: undefined, end: `url(#dg-arrow-${suffix})` };
    case 'dashed': return { stroke, dash: '6 5', start: undefined, end: `url(#dg-open-${suffix})` };
    case 'inherit': return { stroke, dash: undefined, start: undefined, end: `url(#dg-triangle-${suffix})` };
    case 'compose': return { stroke, dash: undefined, start: `url(#dg-diamond-${suffix})`, end: undefined };
  }
}

