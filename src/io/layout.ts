import { boxUnion, mapSubpath, subpathsBox } from '../geometry/bezier';
import { vec } from '../geometry/vec';
import type { Style, VectorDoc } from '../path/types';

export type LayoutOptions = {
  /** artboard: 원본 아트보드 그대로, fit: 도형 크기에 맞게 자름 */
  readonly mode: 'artboard' | 'fit';
  /** fit일 때 둘레 여백 (원본 단위) */
  readonly margin: number;
  /** 출력 배율 */
  readonly scale: number;
};

export type StyleOptions = {
  /** original: 원본 칠/선 유지, fill: 단색 채움, stroke: 단색 윤곽선 */
  readonly mode: 'original' | 'fill' | 'stroke';
  readonly color: string;
  readonly strokeWidth: number;
};

/** 아트보드를 정하고 모든 좌표를 출력 좌표(원점 0,0)로 옮긴다 */
export function applyLayout(doc: VectorDoc, opts: LayoutOptions): VectorDoc {
  const content = boxUnion(doc.shapes.map((s) => subpathsBox(s.subpaths)));
  const area =
    opts.mode === 'fit'
      ? { x: content.x - opts.margin, y: content.y - opts.margin, width: content.width + opts.margin * 2, height: content.height + opts.margin * 2 }
      : doc.viewBox;
  const k = opts.scale > 0 ? opts.scale : 1;
  const f = (p: { x: number; y: number }) => vec((p.x - area.x) * k, (p.y - area.y) * k);
  return {
    ...doc,
    viewBox: { x: 0, y: 0, width: area.width * k, height: area.height * k },
    shapes: doc.shapes.map((s) => ({ ...s, subpaths: s.subpaths.map((sp) => mapSubpath(sp, f)) })),
  };
}

export function applyStyle(doc: VectorDoc, opts: StyleOptions): VectorDoc {
  if (opts.mode === 'original') {
    return doc;
  }
  if (opts.mode === 'fill') {
    // 글자 속 구멍이나 이중 원의 안쪽 원이 별도 경로로 되어 있는 경우가 많으므로
    // 모든 경로를 하나의 컴파운드 패스로 묶고 evenodd로 채워 겹친 부분을 구멍으로 만든다
    const style: Style = { fill: opts.color, stroke: null, strokeWidth: 0, fillRule: 'evenodd' };
    return { ...doc, shapes: [{ id: 'fill', subpaths: doc.shapes.flatMap((s) => s.subpaths), style }] };
  }
  const style: Style = { fill: null, stroke: opts.color, strokeWidth: opts.strokeWidth, fillRule: 'evenodd' };
  return { ...doc, shapes: doc.shapes.map((s) => ({ ...s, style })) };
}
