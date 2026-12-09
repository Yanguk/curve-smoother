import { edgeLength, endTangent, flattenSubpath, segmentCount, startTangent, toEdges } from '../geometry/bezier';
import { distanceToSegment, turnAngle, type Vec } from '../geometry/vec';
import type { SubPath, VectorDoc } from '../path/types';
import { range } from '../utils/range';

export type Stats = {
  readonly segmentsBefore: number;
  readonly segmentsAfter: number;
  /** 원본과 결과 사이의 최대 거리 (양방향) */
  readonly maxDeviation: number;
};

/** 같은 순서의 도형·하위 경로끼리 비교한 통계 */
export function compareDocs(before: VectorDoc, after: VectorDoc, spacing: number): Stats {
  const pairs = before.shapes.flatMap((s, si) => s.subpaths.map((sp, pi) => [sp, after.shapes[si].subpaths[pi]] as const));
  return {
    segmentsBefore: before.shapes.reduce((n, s) => n + segmentCount(s.subpaths), 0),
    segmentsAfter: after.shapes.reduce((n, s) => n + segmentCount(s.subpaths), 0),
    maxDeviation: pairs.reduce((m, [a, b]) => Math.max(m, hausdorff(a, b, spacing)), 0),
  };
}

/** 두 하위 경로 사이의 양방향 최대 거리 (샘플링 근사) */
export function hausdorff(a: SubPath, b: SubPath, spacing: number): number {
  const pa = flattenSubpath(a, spacing);
  const pb = flattenSubpath(b, spacing);
  return Math.max(oneWay(pa, pb), oneWay(pb, pa));
}

function oneWay(from: readonly Vec[], to: readonly Vec[]): number {
  const segs = range(1, to.length).map((i) => [to[i - 1], to[i]] as const);
  return from.reduce((m, p) => Math.max(m, Math.min(...segs.map(([s, e]) => distanceToSegment(p, s, e)))), 0);
}

/** 모서리로 남긴 꼭짓점을 빼고, 이음매에서 꺾이는 최대 각도(도) */
export function maxSmoothJoinAngle(sp: SubPath, cornerAngle: number): number {
  const edges = toEdges(sp).filter((e) => edgeLength(e) > 1e-9);
  const n = edges.length;
  const joins = range(sp.closed ? n : n - 1).map((i) => turnAngle(endTangent(edges[i]), startTangent(edges[(i + 1) % n])));
  return joins.filter((a) => a <= cornerAngle).reduce((m, a) => Math.max(m, a), 0);
}
