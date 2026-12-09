import {
  boxUnion,
  edgeLength,
  endTangent,
  fromEdges,
  sampleEdge,
  startTangent,
  subpathsBox,
  toEdges,
} from '../geometry/bezier';
import { add, cross, distance, distanceToSegment, midpoint, negate, normalize, scale, sub, turnAngle, type Vec } from '../geometry/vec';
import { cubicTo, lineTo, type Edge, type Segment, type SubPath, type VectorDoc } from '../path/types';
import { None, Some, type Option } from '../utils/option';
import { range } from '../utils/range';
import { fitCubic } from './fitCurve';

export type SmoothOptions = {
  /** 원래 모양에서 벗어나도 되는 최대 거리 (문서 단위) */
  readonly tolerance: number;
  /** 이 각도(도)보다 크게 꺾이는 점은 모서리로 남긴다 */
  readonly cornerAngle: number;
  /** 이보다 짧은 조각(모서리의 미세한 깎임 등)은 한 점으로 합친다 */
  readonly minFeature: number;
  /** 이보다 길고 주변 조각보다 충분히 긴 직선은 곧은 획으로 보고 그대로 둔다 */
  readonly minLineLength: number;
};

/** 직선을 "곧은 획"으로 볼 때 이웃 조각보다 몇 배 길어야 하는지 */
const LINE_RATIO = 3;
/** 이 각도(도)보다 덜 꺾인 연속 직선은 하나로 합친다 */
const COLLINEAR_DEG = 0.5;
/** 원래 곡선끼리의 이음매가 이 각도(도) 이하면 이미 매끈한 것으로 본다 */
const SMOOTH_JOIN_DEG = 2;

/** 문서 크기에 비례한 권장 설정 */
export function suggestOptions(doc: VectorDoc): SmoothOptions {
  const box = boxUnion(doc.shapes.map((s) => subpathsBox(s.subpaths)));
  const diag = Math.hypot(box.width, box.height) || Math.hypot(doc.viewBox.width, doc.viewBox.height) || 1000;
  const tolerance = roundSignificant(diag * 0.0005);
  return {
    tolerance,
    cornerAngle: 40,
    minFeature: roundSignificant(tolerance * 1.5),
    minLineLength: roundSignificant(diag * 0.01),
  };
}

export function roundSignificant(n: number, digits = 2): number {
  if (n === 0) {
    return 0;
  }
  const p = Math.pow(10, digits - 1 - Math.floor(Math.log10(Math.abs(n))));
  return Math.round(n * p) / p;
}

export function smoothDoc(doc: VectorDoc, opts: SmoothOptions): VectorDoc {
  return {
    ...doc,
    shapes: doc.shapes.map((shape) => ({ ...shape, subpaths: shape.subpaths.map((sp) => smoothSubpath(sp, opts)) })),
  };
}

export function smoothSubpath(sp: SubPath, opts: SmoothOptions): SubPath {
  const raw = toEdges(sp).filter((e) => edgeLength(e) > 1e-9);
  if (raw.length < 2) {
    return sp;
  }
  const edges = mergeCollinear(collapseMicro(raw, sp.closed, opts.minFeature));
  if (edges.length < 2) {
    return fromEdges(edges, sp.closed);
  }
  const pieces = splitPieces(edges, sp.closed, opts);
  const fitted = pieces.map((piece) => fitPiece(piece, opts.tolerance));
  // 합치거나 다시 맞춘 곳이 없으면 시작점 위치까지 원본 그대로 돌려준다
  if (edges.length === raw.length && fitted.every((f) => !f.changed)) {
    return sp;
  }
  return { start: pieces[0].edges[0].from, segments: fitted.flatMap((f) => f.segments), closed: sp.closed };
}

// ---------------------------------------------------------------------------
// 1단계: 미세 조각 합치기

type Group = { readonly short: boolean; readonly edges: readonly Edge[] };

/**
 * minFeature보다 짧은 조각이 연달아 있는 구간을 앞뒤 조각의 연장선이 만나는 한 점으로 합친다.
 * Illustrator 내보내기에서 모서리마다 생기는 0.x 단위의 깎임/둥근 처리가 여기서 사라진다.
 */
function collapseMicro(edges: readonly Edge[], closed: boolean, minFeature: number): Edge[] {
  const isShort = (e: Edge) => distance(e.from, e.seg.to) < minFeature;
  if (edges.every(isShort) || !edges.some(isShort)) {
    return [...edges];
  }
  const ordered = closed ? rotate(edges, edges.findIndex((e) => !isShort(e))) : edges;
  const groups = groupRuns(ordered, isShort);
  const neighbor = (gi: number, step: number): Option<number> => {
    const j = gi + step;
    if (closed) {
      return Some((j + groups.length) % groups.length);
    }
    return j >= 0 && j < groups.length ? Some(j) : None;
  };

  const junctions = groups.map((g, gi): Option<Vec> => {
    const prev = neighbor(gi, -1);
    const next = neighbor(gi, 1);
    if (!g.short || prev.none || next.none || groups.length < 2) {
      return None;
    }
    const a = g.edges[0].from;
    const b = g.edges[g.edges.length - 1].seg.to;
    // 짧은 조각이 모여 제법 큰 모양을 이루면 실제 디테일이므로 남긴다
    if (distance(a, b) > minFeature * 3) {
      return None;
    }
    const prevEdges = groups[prev.value].edges;
    return Some(junctionPoint(prevEdges[prevEdges.length - 1], groups[next.value].edges[0], minFeature));
  });

  const junctionAt = (gi: number, step: number): Option<Vec> => {
    const j = neighbor(gi, step);
    return j.some ? junctions[j.value] : None;
  };

  return groups.flatMap((g, gi) => {
    if (g.short) {
      return junctions[gi].some ? [] : [...g.edges];
    }
    const before = junctionAt(gi, -1);
    const after = junctionAt(gi, 1);
    return g.edges.map((e, ei) => {
      const moved = ei === 0 && before.some ? moveStart(e, before.value) : e;
      return ei === g.edges.length - 1 && after.some ? moveEnd(moved, after.value) : moved;
    });
  });
}

/** 앞 조각의 끝 방향과 뒤 조각의 시작 방향 연장선이 만나는 점. 너무 멀거나 평행하면 중간점 */
function junctionPoint(prev: Edge, next: Edge, minFeature: number): Vec {
  const a = prev.seg.to;
  const b = next.from;
  const mid = midpoint(a, b);
  const dPrev = normalize(endTangent(prev));
  const dNext = normalize(startTangent(next));
  const denom = cross(dPrev, dNext);
  if (Math.abs(denom) < 0.02) {
    return mid;
  }
  const s = cross(sub(b, a), dNext) / denom;
  const x = add(a, scale(dPrev, s));
  return distance(x, mid) > minFeature * 2 ? mid : x;
}

function moveStart(e: Edge, p: Vec): Edge {
  if (e.seg.kind === 'line') {
    return { from: p, seg: e.seg };
  }
  return { from: p, seg: cubicTo(add(e.seg.c1, sub(p, e.from)), e.seg.c2, e.seg.to) };
}

function moveEnd(e: Edge, p: Vec): Edge {
  if (e.seg.kind === 'line') {
    return { from: e.from, seg: lineTo(p) };
  }
  return { from: e.from, seg: cubicTo(e.seg.c1, add(e.seg.c2, sub(p, e.seg.to)), p) };
}

function groupRuns(edges: readonly Edge[], isShort: (e: Edge) => boolean): Group[] {
  const state = { groups: [] as { short: boolean; edges: Edge[] }[] };
  for (const e of edges) {
    const short = isShort(e);
    const last = state.groups[state.groups.length - 1];
    if (last && last.short === short) {
      last.edges.push(e);
    } else {
      state.groups.push({ short, edges: [e] });
    }
  }
  return state.groups;
}

const rotate = <T>(items: readonly T[], start: number): T[] => [...items.slice(start), ...items.slice(0, start)];

/** 거의 일직선으로 이어지는 직선 조각들을 하나로 합친다 */
function mergeCollinear(edges: readonly Edge[]): Edge[] {
  const state = { out: [] as Edge[] };
  for (const e of edges) {
    const last = state.out[state.out.length - 1];
    if (last && last.seg.kind === 'line' && e.seg.kind === 'line' && turnAngle(sub(last.seg.to, last.from), sub(e.seg.to, e.from)) < COLLINEAR_DEG) {
      state.out[state.out.length - 1] = { from: last.from, seg: lineTo(e.seg.to) };
    } else {
      state.out.push(e);
    }
  }
  return state.out;
}

// ---------------------------------------------------------------------------
// 2단계: 모서리와 곧은 획을 기준으로 구간 나누기

type Piece = {
  readonly edges: readonly Edge[];
  /** 그대로 남길 곧은 획 */
  readonly anchor: boolean;
  /** 모서리가 하나도 없는 닫힌 고리 */
  readonly loop: boolean;
  /** 이웃한 곧은 획과 매끈하게 이어야 할 때의 접선 (곡선 안쪽 방향) */
  readonly startTangent: Option<Vec>;
  readonly endTangent: Option<Vec>;
};

function splitPieces(edges: readonly Edge[], closed: boolean, opts: SmoothOptions): Piece[] {
  const n = edges.length;
  /** 닫힌 경로는 한 바퀴 돌고, 열린 경로는 범위를 벗어나면 None */
  const offset = (i: number, step: number): Option<number> => {
    if (closed) {
      return Some((i + step + n) % n);
    }
    const j = i + step;
    return j >= 0 && j < n ? Some(j) : None;
  };
  const prevIdx = (i: number) => offset(i, -1);
  const nextIdx = (i: number) => offset(i, 1);
  const len = edges.map(edgeLength);

  /** 꼭짓점 i (= edges[i]의 시작점)가 모서리인가 */
  const corner = range(n).map((i) => {
    const p = prevIdx(i);
    if (p.none) {
      return true;
    }
    return turnAngle(endTangent(edges[p.value]), startTangent(edges[i])) > opts.cornerAngle;
  });
  const cornerAtEnd = (i: number) => {
    const nx = nextIdx(i);
    return nx.none ? true : corner[nx.value];
  };
  const anchor = range(n).map((i) => {
    if (edges[i].seg.kind !== 'line' || len[i] < opts.minLineLength) {
      return false;
    }
    const p = prevIdx(i);
    const nx = nextIdx(i);
    const startOk = corner[i] || (p.some && len[p.value] * LINE_RATIO <= len[i]);
    const endOk = cornerAtEnd(i) || (nx.some && len[nx.value] * LINE_RATIO <= len[i]);
    return startOk && endOk;
  });
  const isBreak = (i: number) => {
    const p = prevIdx(i);
    return corner[i] || anchor[i] || (p.some && anchor[p.value]);
  };

  const breaks = range(n).filter(isBreak);
  if (breaks.length === 0) {
    return [{ edges, anchor: false, loop: true, startTangent: None, endTangent: None }];
  }
  const order = closed ? rotate(range(n), breaks[0]) : range(n);
  const runs = order.reduce<number[][]>((acc, i) => {
    if (acc.length === 0 || isBreak(i)) {
      return [...acc, [i]];
    }
    return [...acc.slice(0, -1), [...acc[acc.length - 1], i]];
  }, []);

  return runs.map((idxs): Piece => {
    const first = idxs[0];
    const last = idxs[idxs.length - 1];
    const p = prevIdx(first);
    const nx = nextIdx(last);
    const startTangentOf = (): Option<Vec> => {
      if (corner[first] || p.none || !anchor[p.value]) {
        return None;
      }
      return Some(normalize(startTangent(edges[p.value])));
    };
    const endTangentOf = (): Option<Vec> => {
      if (nx.none || corner[nx.value] || !anchor[nx.value]) {
        return None;
      }
      return Some(normalize(negate(startTangent(edges[nx.value]))));
    };
    return {
      edges: idxs.map((i) => edges[i]),
      anchor: idxs.length === 1 && anchor[first],
      loop: false,
      startTangent: startTangentOf(),
      endTangent: endTangentOf(),
    };
  });
}

// ---------------------------------------------------------------------------
// 3단계: 구간마다 곡선 맞추기

type Fitted = { readonly segments: readonly Segment[]; readonly changed: boolean };

function fitPiece(piece: Piece, tolerance: number): Fitted {
  const { edges } = piece;
  const unchanged: Fitted = { segments: edges.map((e) => e.seg), changed: false };
  if (piece.anchor || isAlreadySmooth(edges)) {
    return unchanged;
  }
  const pts = samplePiece(edges, tolerance);
  const p0 = pts[0];
  const pn = pts[pts.length - 1];
  if (!piece.loop && pts.every((p) => distanceToSegment(p, p0, pn) <= tolerance * 0.5)) {
    return { segments: [lineTo(pn)], changed: true };
  }
  const [t1, t2] = endTangents(piece, pts);
  const cubics = fitCubic(pts, t1, t2, tolerance);
  if (cubics.length === 0) {
    return unchanged;
  }
  return { segments: cubics.map((c) => cubicTo(c.c1, c.c2, c.p3)), changed: true };
}

/**
 * 곡선 양 끝의 접선 (둘 다 곡선 안쪽을 향함).
 * 고리는 시작점에서 앞뒤 점으로 구한 같은 접선을, 곧은 획과 닿는 끝은 그 획의 방향을,
 * 모서리에 닿는 끝은 첫/마지막 조각의 방향을 쓴다.
 */
function endTangents(piece: Piece, pts: readonly Vec[]): [Vec, Vec] {
  const { edges } = piece;
  if (piece.loop) {
    const t = normalize(sub(pts[1], pts[pts.length - 2]));
    return [t, negate(t)];
  }
  const t1 = piece.startTangent.some ? piece.startTangent.value : normalize(startTangent(edges[0]));
  const t2 = piece.endTangent.some ? piece.endTangent.value : normalize(negate(endTangent(edges[edges.length - 1])));
  return [t1, t2];
}

/**
 * 구간 안의 이음매가 모두 매끈하면 건드리지 않는다 (원, 이미 정리된 곡선, 곡선에 접하는 직선).
 * 직선을 이어 붙여 흉내 낸 곡선은 이음매마다 조금씩 꺾여 있으므로 여기서 걸러진다.
 */
function isAlreadySmooth(edges: readonly Edge[]): boolean {
  return range(1, edges.length).every((i) => turnAngle(endTangent(edges[i - 1]), startTangent(edges[i])) <= SMOOTH_JOIN_DEG);
}

/**
 * 곡선 맞춤에 쓸 점 목록. 꼭짓점은 모두 넣고,
 * 긴 직선은 성기게, 원래 곡선은 촘촘하게 중간 점을 넣는다.
 */
function samplePiece(edges: readonly Edge[], tolerance: number): Vec[] {
  const lineSpacing = tolerance * 8;
  const curveSpacing = tolerance * 2;
  const count = (e: Edge) => {
    const len = edgeLength(e);
    if (e.seg.kind === 'line') {
      return Math.max(1, Math.ceil(len / lineSpacing));
    }
    return Math.max(4, Math.ceil(len / curveSpacing));
  };
  return [edges[0].from, ...edges.flatMap((e) => sampleEdge(e, count(e)))];
}
