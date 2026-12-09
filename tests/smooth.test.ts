// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { segmentCount } from '../src/geometry/bezier';
import { vec, type Vec } from '../src/geometry/vec';
import { readSvg } from '../src/io/svgReader';
import { lineTo, type SubPath } from '../src/path/types';
import { hausdorff, maxSmoothJoinAngle } from '../src/smooth/metrics';
import { smoothDoc, smoothSubpath, suggestOptions, type SmoothOptions } from '../src/smooth/smooth';
import { range } from '../src/utils/range';

const opts: SmoothOptions = { tolerance: 0.5, cornerAngle: 40, minFeature: 0.8, minLineLength: 20 };

const polygon = (points: readonly Vec[]): SubPath => ({
  start: points[0],
  segments: [...points.slice(1), points[0]].map(lineTo),
  closed: true,
});

describe('smoothSubpath', () => {
  test('직선 64개로 흉내 낸 원을 몇 개의 매끈한 곡선으로 바꾼다', () => {
    const circle = polygon(range(64).map((i) => vec(100 * Math.cos((i / 64) * 2 * Math.PI), 100 * Math.sin((i / 64) * 2 * Math.PI))));
    const out = smoothSubpath(circle, opts);
    expect(out.segments.length).toBeLessThanOrEqual(8);
    expect(out.segments.every((s) => s.kind === 'cubic')).toBe(true);
    expect(maxSmoothJoinAngle(out, opts.cornerAngle)).toBeLessThan(0.5);
    // 다각형 꼭짓점과 변 사이의 처짐(약 0.12)보다 크게 벗어나지 않는다
    expect(hausdorff(circle, out, 0.5)).toBeLessThan(opts.tolerance + 0.2);
  });

  test('사각형은 꼭짓점 4개와 직선 4개를 그대로 유지한다', () => {
    const square = polygon([vec(0, 0), vec(100, 0), vec(100, 100), vec(0, 100)]);
    const out = smoothSubpath(square, opts);
    expect(out.segments).toHaveLength(4);
    expect(out.segments.every((s) => s.kind === 'line')).toBe(true);
  });

  test('모서리의 미세한 깎임은 뾰족한 모서리 하나로 합친다', () => {
    // (100,0) 모서리를 0.3만큼 깎은 사각형
    const square = polygon([vec(0, 0), vec(99.7, 0), vec(100, 0.3), vec(100, 100), vec(0, 100)]);
    const out = smoothSubpath(square, opts);
    expect(out.segments).toHaveLength(4);
    const corner = out.segments.map((s) => s.to).find((p) => p.x > 99 && p.y < 1);
    expect(corner?.x).toBeCloseTo(100, 6);
    expect(corner?.y).toBeCloseTo(0, 6);
  });

  test('곧은 획과 곡선이 만나는 곳은 접선을 맞춰 매끈하게 잇는다', () => {
    // U자: 긴 직선 두 개 + 직선 조각으로 흉내 낸 반원
    const arc = range(1, 24).map((i) => vec(50 - 50 * Math.cos((i / 24) * Math.PI), 200 + 50 * Math.sin((i / 24) * Math.PI)));
    const u: SubPath = {
      start: vec(0, 0),
      segments: [lineTo(vec(0, 200)), ...arc.map(lineTo), lineTo(vec(100, 200)), lineTo(vec(100, 0))],
      closed: false,
    };
    const out = smoothSubpath(u, opts);
    expect(out.segments[0]).toEqual(lineTo(vec(0, 200)));
    expect(out.segments[out.segments.length - 1]).toEqual(lineTo(vec(100, 0)));
    expect(maxSmoothJoinAngle(out, opts.cornerAngle)).toBeLessThan(0.5);
    expect(out.segments.length).toBeLessThan(8);
  });

  test('원래 매끈한 곡선(원)은 건드리지 않는다', () => {
    const doc = readSvg('<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="40"/></svg>').unwrap();
    const out = smoothDoc(doc, opts);
    expect(out.shapes[0].subpaths).toEqual(doc.shapes[0].subpaths);
  });
});

describe('before.svg (Illustrator에서 내보낸 실제 파일)', () => {
  const doc = readSvg(readFileSync('tests/fixtures/before.svg', 'utf8')).unwrap();
  const options = suggestOptions(doc);
  const out = smoothDoc(doc, options);

  test('PAUL 글자의 세그먼트 수가 크게 줄어든다', () => {
    const before = doc.shapes.slice(0, 6).reduce((n, s) => n + segmentCount(s.subpaths), 0);
    const after = out.shapes.slice(0, 6).reduce((n, s) => n + segmentCount(s.subpaths), 0);
    expect(after).toBeLessThan(before * 0.35);
  });

  test('원래 모양에서 허용 오차 수준 이상 벗어나지 않는다', () => {
    for (const [si, s] of doc.shapes.entries()) {
      for (const [pi, sp] of s.subpaths.entries()) {
        // 미세 조각 합치기로 생기는 차이까지 포함한 상한
        expect(hausdorff(sp, out.shapes[si].subpaths[pi], options.tolerance)).toBeLessThan(options.tolerance + options.minFeature / 2);
      }
    }
  });

  test('모서리가 아닌 이음매는 모두 매끈하다', () => {
    for (const s of out.shapes.slice(0, 6)) {
      for (const sp of s.subpaths) {
        expect(maxSmoothJoinAngle(sp, options.cornerAngle)).toBeLessThan(1);
      }
    }
  });

  test('원과 작은 글자처럼 이미 깔끔한 도형은 그대로 둔다', () => {
    for (const i of range(6, doc.shapes.length)) {
      expect(out.shapes[i].subpaths).toEqual(doc.shapes[i].subpaths);
    }
  });
});
