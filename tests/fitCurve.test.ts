import { describe, expect, test } from 'vitest';
import { cubicPoint } from '../src/geometry/bezier';
import { distance, distanceToSegment, vec } from '../src/geometry/vec';
import { fitCubic } from '../src/smooth/fitCurve';
import { range } from '../src/utils/range';

const quarterCircle = (r: number, n: number) => range(n + 1).map((i) => vec(r * Math.cos((i / n) * (Math.PI / 2)), r * Math.sin((i / n) * (Math.PI / 2))));

describe('fitCubic', () => {
  test('사분원 위의 점은 곡선 하나로 오차 안에 맞춘다', () => {
    const pts = quarterCircle(100, 40);
    const cubics = fitCubic(pts, vec(0, 1), vec(1, 0), 0.5);
    expect(cubics).toHaveLength(1);
    for (const t of range(11).map((i) => i / 10)) {
      expect(Math.abs(distance(cubicPoint(cubics[0], t), vec(0, 0)) - 100)).toBeLessThan(0.5);
    }
  });

  test('끝점은 입력의 처음과 끝 점과 같다', () => {
    const pts = quarterCircle(50, 10);
    const cubics = fitCubic(pts, vec(0, 1), vec(1, 0), 0.1);
    expect(cubics[0].p0).toEqual(pts[0]);
    expect(cubics[cubics.length - 1].p3).toEqual(pts[pts.length - 1]);
  });

  test('오차를 줄이면 더 잘게 나누되 이음매 접선은 공유한다', () => {
    const wave = range(201).map((i) => vec(i, 20 * Math.sin(i / 15)));
    const cubics = fitCubic(wave, vec(1, 20 / 15), vec(-1, -(20 / 15) * Math.cos(200 / 15)), 0.2);
    expect(cubics.length).toBeGreaterThan(1);
    for (const i of range(1, cubics.length)) {
      const a = cubics[i - 1];
      const b = cubics[i];
      const inDir = vec(a.p3.x - a.c2.x, a.p3.y - a.c2.y);
      const outDir = vec(b.c1.x - b.p0.x, b.c1.y - b.p0.y);
      const cos = (inDir.x * outDir.x + inDir.y * outDir.y) / (Math.hypot(inDir.x, inDir.y) * Math.hypot(outDir.x, outDir.y));
      expect(cos).toBeGreaterThan(0.9999);
    }
    // 모든 입력 점이 결과 곡선 근처에 있다
    const samples = cubics.flatMap((c) => range(51).map((i) => cubicPoint(c, i / 50)));
    for (const p of wave) {
      const d = Math.min(...range(1, samples.length).map((i) => distanceToSegment(p, samples[i - 1], samples[i])));
      expect(d).toBeLessThan(0.25);
    }
  });
});
