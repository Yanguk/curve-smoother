import { range } from '../utils/range';
import type { Box, Edge, Segment, SubPath } from '../path/types';
import { add, distance, length, scale, sub, vec, type Vec } from './vec';

export type Cubic = { readonly p0: Vec; readonly c1: Vec; readonly c2: Vec; readonly p3: Vec };

export function cubicPoint(b: Cubic, t: number): Vec {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const bb = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return vec(
    a * b.p0.x + bb * b.c1.x + c * b.c2.x + d * b.p3.x,
    a * b.p0.y + bb * b.c1.y + c * b.c2.y + d * b.p3.y,
  );
}

export function cubicDerivative(b: Cubic, t: number): Vec {
  const mt = 1 - t;
  const d0 = scale(sub(b.c1, b.p0), 3 * mt * mt);
  const d1 = scale(sub(b.c2, b.c1), 6 * mt * t);
  const d2 = scale(sub(b.p3, b.c2), 3 * t * t);
  return add(add(d0, d1), d2);
}

export function cubicSecondDerivative(b: Cubic, t: number): Vec {
  const a = add(sub(b.c2, scale(b.c1, 2)), b.p0);
  const c = add(sub(b.p3, scale(b.c2, 2)), b.c1);
  return add(scale(a, 6 * (1 - t)), scale(c, 6 * t));
}

export const edgeCubic = (e: Edge): Cubic => {
  if (e.seg.kind === 'cubic') {
    return { p0: e.from, c1: e.seg.c1, c2: e.seg.c2, p3: e.seg.to };
  }
  return { p0: e.from, c1: e.from, c2: e.seg.to, p3: e.seg.to };
};

/** 세그먼트 길이의 근사값 (곡선은 현과 제어 다각형 길이의 평균) */
export function edgeLength(e: Edge): number {
  const chord = distance(e.from, e.seg.to);
  if (e.seg.kind === 'line') {
    return chord;
  }
  const net = distance(e.from, e.seg.c1) + distance(e.seg.c1, e.seg.c2) + distance(e.seg.c2, e.seg.to);
  return (chord + net) / 2;
}

/** 길이가 0이 아닌 첫 방향 */
const firstNonZero = (dirs: readonly Vec[]): Vec => dirs.find((d) => length(d) > 1e-9) ?? vec(0, 0);

/** 시작점에서 진행 방향 (정규화하지 않음) */
export function startTangent(e: Edge): Vec {
  if (e.seg.kind === 'line') {
    return sub(e.seg.to, e.from);
  }
  return firstNonZero([sub(e.seg.c1, e.from), sub(e.seg.c2, e.from), sub(e.seg.to, e.from)]);
}

/** 끝점에서 진행 방향 (정규화하지 않음) */
export function endTangent(e: Edge): Vec {
  if (e.seg.kind === 'line') {
    return sub(e.seg.to, e.from);
  }
  return firstNonZero([sub(e.seg.to, e.seg.c2), sub(e.seg.to, e.seg.c1), sub(e.seg.to, e.from)]);
}

/** 하위 경로를 Edge 목록으로 펼친다 */
export function toEdges(sp: SubPath): Edge[] {
  const froms = [sp.start, ...sp.segments.map((s) => s.to)];
  return sp.segments.map((seg, i) => ({ from: froms[i], seg }));
}

export function fromEdges(edges: readonly Edge[], closed: boolean): SubPath {
  return { start: edges[0].from, segments: edges.map((e) => e.seg), closed };
}

/** Edge를 시작점 제외, 끝점 포함 count개의 점으로 샘플링 */
export function sampleEdge(e: Edge, count: number): Vec[] {
  const n = Math.max(1, count);
  const c = edgeCubic(e);
  return range(1, n + 1).map((i) => {
    if (e.seg.kind === 'line') {
      return add(e.from, scale(sub(e.seg.to, e.from), i / n));
    }
    return cubicPoint(c, i / n);
  });
}

/** 하위 경로를 대략 spacing 간격의 점 목록으로 펼친다 (시작점 포함) */
export function flattenSubpath(sp: SubPath, spacing: number): Vec[] {
  const edges = toEdges(sp);
  const pts = edges.flatMap((e) => sampleEdge(e, e.seg.kind === 'line' ? 1 : Math.ceil(edgeLength(e) / spacing) + 2));
  return [sp.start, ...pts];
}

export function segmentCount(subpaths: readonly SubPath[]): number {
  return subpaths.reduce((sum, sp) => sum + sp.segments.length, 0);
}

/** 점 목록의 경계 상자 */
export function pointsBox(points: readonly Vec[]): Box {
  if (points.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
}

/** 하위 경로들의 실제 외곽 경계 상자 (곡선은 샘플링으로 근사) */
export function subpathsBox(subpaths: readonly SubPath[]): Box {
  const spacingFor = (sp: SubPath) => Math.max(1e-3, roughSize(sp) / 200);
  return pointsBox(subpaths.flatMap((sp) => flattenSubpath(sp, spacingFor(sp))));
}

/** 제어점 포함 경계 상자의 대각선 길이. 샘플링 간격 계산용 */
function roughSize(sp: SubPath): number {
  const pts = [sp.start, ...sp.segments.flatMap((s): Vec[] => (s.kind === 'line' ? [s.to] : [s.c1, s.c2, s.to]))];
  const b = pointsBox(pts);
  return Math.hypot(b.width, b.height);
}

export function boxUnion(boxes: readonly Box[]): Box {
  const nonEmpty = boxes.filter((b) => b.width > 0 || b.height > 0);
  if (nonEmpty.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  return pointsBox(nonEmpty.flatMap((b) => [vec(b.x, b.y), vec(b.x + b.width, b.y + b.height)]));
}

/** 세그먼트의 모든 좌표에 함수를 적용 (아핀 변환은 베지어 곡선에 그대로 적용 가능) */
export function mapSegment(seg: Segment, f: (p: Vec) => Vec): Segment {
  if (seg.kind === 'line') {
    return { kind: 'line', to: f(seg.to) };
  }
  return { kind: 'cubic', c1: f(seg.c1), c2: f(seg.c2), to: f(seg.to) };
}

export function mapSubpath(sp: SubPath, f: (p: Vec) => Vec): SubPath {
  return { start: f(sp.start), segments: sp.segments.map((s) => mapSegment(s, f)), closed: sp.closed };
}
