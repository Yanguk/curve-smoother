import { cubicDerivative, cubicPoint, cubicSecondDerivative, type Cubic } from '../geometry/bezier';
import { add, distance, dot, negate, normalize, scale, sub, type Vec } from '../geometry/vec';
import { range } from '../utils/range';

/**
 * 점 목록에 3차 베지어 곡선들을 맞춘다 (Schneider, "An Algorithm for Automatically Fitting Digitized Curves", Graphics Gems 1990).
 * 모든 점이 maxError 안에 들어올 때까지 가장 많이 벗어난 점에서 나누고, 나눈 점에서는 접선을 공유해 매끈하게 잇는다.
 *
 * @param tHat1 시작점에서 곡선 안쪽으로 향하는 단위 접선
 * @param tHat2 끝점에서 곡선 안쪽(뒤쪽)으로 향하는 단위 접선
 */
export function fitCubic(points: readonly Vec[], tHat1: Vec, tHat2: Vec, maxError: number): Cubic[] {
  const pts = dedupe(points);
  if (pts.length < 2) {
    return [];
  }
  return fitRange(pts, 0, pts.length - 1, normalize(tHat1), normalize(tHat2), maxError);
}

const MAX_REFINE = 6;

function dedupe(points: readonly Vec[]): Vec[] {
  return points.filter((p, i) => i === 0 || distance(p, points[i - 1]) > 1e-9);
}

function fitRange(d: readonly Vec[], first: number, last: number, tHat1: Vec, tHat2: Vec, maxError: number): Cubic[] {
  if (last - first === 1) {
    const dist = distance(d[first], d[last]) / 3;
    return [{ p0: d[first], c1: add(d[first], scale(tHat1, dist)), c2: add(d[last], scale(tHat2, dist)), p3: d[last] }];
  }
  const attempt = refine(d, first, last, chordLengthParameterize(d, first, last), tHat1, tHat2, maxError, MAX_REFINE);
  if (attempt.ok) {
    return [attempt.bezier];
  }
  const split = Math.min(last - 1, Math.max(first + 1, attempt.split));
  const center = centerTangent(d, split);
  return [
    ...fitRange(d, first, split, tHat1, center, maxError),
    ...fitRange(d, split, last, negate(center), tHat2, maxError),
  ];
}

type Attempt = { readonly ok: boolean; readonly bezier: Cubic; readonly split: number };

/** 곡선을 만들고, 오차가 조금 넘치면 매개변수를 다시 맞추며(Newton) 몇 번 더 시도한다 */
function refine(
  d: readonly Vec[],
  first: number,
  last: number,
  u: readonly number[],
  tHat1: Vec,
  tHat2: Vec,
  maxError: number,
  triesLeft: number,
): Attempt {
  const bezier = generateBezier(d, first, last, u, tHat1, tHat2);
  const { error, split } = computeMaxError(d, first, last, bezier, u);
  if (error <= maxError) {
    return { ok: true, bezier, split };
  }
  // 오차가 너무 크면 매개변수 보정으로는 못 맞추므로 바로 나눈다
  if (triesLeft === 0 || error > maxError * 4) {
    return { ok: false, bezier, split };
  }
  return refine(d, first, last, reparameterize(d, first, u, bezier), tHat1, tHat2, maxError, triesLeft - 1);
}

/** 끝 접선 방향은 고정하고 제어점 거리(alpha)만 최소제곱으로 구한다 */
function generateBezier(d: readonly Vec[], first: number, last: number, u: readonly number[], tHat1: Vec, tHat2: Vec): Cubic {
  const p0 = d[first];
  const p3 = d[last];
  const sums = u.reduce(
    (acc, t, i) => {
      const mt = 1 - t;
      const b0 = mt * mt * mt;
      const b1 = 3 * mt * mt * t;
      const b2 = 3 * mt * t * t;
      const b3 = t * t * t;
      const a1 = scale(tHat1, b1);
      const a2 = scale(tHat2, b2);
      const tmp = sub(d[first + i], add(scale(p0, b0 + b1), scale(p3, b2 + b3)));
      return {
        c00: acc.c00 + dot(a1, a1),
        c01: acc.c01 + dot(a1, a2),
        c11: acc.c11 + dot(a2, a2),
        x0: acc.x0 + dot(a1, tmp),
        x1: acc.x1 + dot(a2, tmp),
      };
    },
    { c00: 0, c01: 0, c11: 0, x0: 0, x1: 0 },
  );
  const det = sums.c00 * sums.c11 - sums.c01 * sums.c01;
  const alphaL = det === 0 ? 0 : (sums.x0 * sums.c11 - sums.x1 * sums.c01) / det;
  const alphaR = det === 0 ? 0 : (sums.c00 * sums.x1 - sums.c01 * sums.x0) / det;
  const segLength = distance(p0, p3);
  const epsilon = 1e-6 * segLength;
  // 음수/너무 작은/비정상적으로 긴 핸들은 버리고 현 길이의 1/3로 둔다 (Wu-Barsky 휴리스틱)
  const bad = (a: number) => a < epsilon || a > segLength * 2;
  if (bad(alphaL) || bad(alphaR)) {
    const dist = segLength / 3;
    return { p0, c1: add(p0, scale(tHat1, dist)), c2: add(p3, scale(tHat2, dist)), p3 };
  }
  return { p0, c1: add(p0, scale(tHat1, alphaL)), c2: add(p3, scale(tHat2, alphaR)), p3 };
}

function computeMaxError(d: readonly Vec[], first: number, last: number, bezier: Cubic, u: readonly number[]): { error: number; split: number } {
  return range(first + 1, last).reduce(
    (best, i) => {
      const dist = distance(cubicPoint(bezier, u[i - first]), d[i]);
      return dist > best.error ? { error: dist, split: i } : best;
    },
    { error: 0, split: Math.floor((first + last) / 2) },
  );
}

/** Newton-Raphson으로 각 점에 더 가까운 매개변수 t를 찾는다 */
function reparameterize(d: readonly Vec[], first: number, u: readonly number[], bezier: Cubic): number[] {
  return u.map((t, i) => {
    const p = d[first + i];
    const q = cubicPoint(bezier, t);
    const q1 = cubicDerivative(bezier, t);
    const q2 = cubicSecondDerivative(bezier, t);
    const diff = sub(q, p);
    const numerator = dot(diff, q1);
    const denominator = dot(q1, q1) + dot(diff, q2);
    if (denominator === 0) {
      return t;
    }
    return Math.min(1, Math.max(0, t - numerator / denominator));
  });
}

function chordLengthParameterize(d: readonly Vec[], first: number, last: number): number[] {
  const running = { sum: 0 };
  const cumulative = range(first, last + 1).map((i) => {
    if (i > first) {
      running.sum += distance(d[i], d[i - 1]);
    }
    return running.sum;
  });
  const total = cumulative[cumulative.length - 1];
  if (total === 0) {
    return cumulative.map((_, i) => i / Math.max(1, cumulative.length - 1));
  }
  return cumulative.map((c) => c / total);
}

/** 나누는 점에서 앞쪽(이전 점 방향)을 향하는 단위 접선 */
function centerTangent(d: readonly Vec[], center: number): Vec {
  const v1 = sub(d[center - 1], d[center]);
  const v2 = sub(d[center], d[center + 1]);
  const avg = normalize(scale(add(v1, v2), 0.5));
  if (avg.x === 0 && avg.y === 0) {
    return normalize(sub(d[center - 1], d[center + 1]));
  }
  return avg;
}
