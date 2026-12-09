// 2차원 점/벡터와 기본 연산

export type Vec = { readonly x: number; readonly y: number };

export const vec = (x: number, y: number): Vec => ({ x, y });
export const add = (a: Vec, b: Vec): Vec => vec(a.x + b.x, a.y + b.y);
export const sub = (a: Vec, b: Vec): Vec => vec(a.x - b.x, a.y - b.y);
export const scale = (a: Vec, k: number): Vec => vec(a.x * k, a.y * k);
export const negate = (a: Vec): Vec => vec(-a.x, -a.y);
export const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec, b: Vec): number => a.x * b.y - a.y * b.x;
export const length = (a: Vec): number => Math.hypot(a.x, a.y);
export const distance = (a: Vec, b: Vec): number => length(sub(a, b));
export const lerp = (a: Vec, b: Vec, t: number): Vec => vec(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
export const midpoint = (a: Vec, b: Vec): Vec => lerp(a, b, 0.5);

export function normalize(a: Vec): Vec {
  const len = length(a);
  if (len === 0) {
    return vec(0, 0);
  }
  return scale(a, 1 / len);
}

/** 두 방향 사이의 꺾임 각도(도). 같은 방향이면 0, 정반대면 180 */
export function turnAngle(a: Vec, b: Vec): number {
  const la = length(a);
  const lb = length(b);
  if (la === 0 || lb === 0) {
    return 0;
  }
  const cos = Math.min(1, Math.max(-1, dot(a, b) / (la * lb)));
  return (Math.acos(cos) * 180) / Math.PI;
}

/** 점 p에서 선분 ab까지의 최단 거리 */
export function distanceToSegment(p: Vec, a: Vec, b: Vec): number {
  const ab = sub(b, a);
  const len2 = dot(ab, ab);
  if (len2 === 0) {
    return distance(p, a);
  }
  const t = Math.min(1, Math.max(0, dot(sub(p, a), ab) / len2));
  return distance(p, lerp(a, b, t));
}

/** 점 p에서 a를 지나는 무한 직선(방향 dir)까지의 거리 */
export function distanceToLine(p: Vec, a: Vec, dir: Vec): number {
  const len = length(dir);
  if (len === 0) {
    return distance(p, a);
  }
  return Math.abs(cross(dir, sub(p, a))) / len;
}
