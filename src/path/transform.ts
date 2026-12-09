import { vec, type Vec } from '../geometry/vec';

/** 2D 아핀 행렬 [a, b, c, d, e, f] (SVG matrix()와 같은 순서) */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** 부모 행렬 m1 × 자식 행렬 m2. 결과는 자식 좌표를 부모 좌표로 바꾼다 */
export function multiply(m1: Matrix, m2: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export const applyMatrix = (m: Matrix, p: Vec): Vec => vec(m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5]);

/** 선 두께 등에 곱할 평균 배율 */
export const matrixScale = (m: Matrix): number => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

export const isIdentity = (m: Matrix): boolean => m.every((v, i) => v === IDENTITY[i]);

/** transform 속성 문자열을 행렬로. 모르는 함수는 무시한다 */
export function parseTransform(text: string | null): Matrix {
  if (!text) {
    return IDENTITY;
  }
  const calls = [...text.matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)];
  return calls.reduce<Matrix>((acc, [, name, args]) => multiply(acc, transformFunction(name, parseArgs(args))), IDENTITY);
}

const parseArgs = (args: string): number[] =>
  args
    .trim()
    .split(/[\s,]+/)
    .filter((s) => s !== '')
    .map(Number);

function transformFunction(name: string, n: number[]): Matrix {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  if (name === 'matrix' && n.length === 6) {
    return [n[0], n[1], n[2], n[3], n[4], n[5]];
  }
  if (name === 'translate') {
    return [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0];
  }
  if (name === 'scale') {
    const sx = n[0] ?? 1;
    return [sx, 0, 0, n[1] ?? sx, 0, 0];
  }
  if (name === 'rotate') {
    const a = rad(n[0] ?? 0);
    const r: Matrix = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
    if (n.length >= 3) {
      return multiply(multiply([1, 0, 0, 1, n[1], n[2]], r), [1, 0, 0, 1, -n[1], -n[2]]);
    }
    return r;
  }
  if (name === 'skewX') {
    return [1, 0, Math.tan(rad(n[0] ?? 0)), 1, 0, 0];
  }
  if (name === 'skewY') {
    return [1, Math.tan(rad(n[0] ?? 0)), 0, 1, 0, 0];
  }
  return IDENTITY;
}
