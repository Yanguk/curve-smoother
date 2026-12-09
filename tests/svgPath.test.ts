import { describe, expect, test } from 'vitest';
import { parseSvgPath, serializeSvgPath } from '../src/path/svgPath';

describe('parseSvgPath', () => {
  test('상대 좌표와 생략된 반복 명령을 절대 좌표로 펼친다', () => {
    const sp = parseSvgPath('m10 10l5 0 0 5h-5z').unwrap();
    expect(sp).toHaveLength(1);
    expect(sp[0].closed).toBe(true);
    expect(sp[0].segments.map((s) => s.to)).toEqual([
      { x: 15, y: 10 },
      { x: 15, y: 15 },
      { x: 10, y: 15 },
      { x: 10, y: 10 },
    ]);
  });

  test('M 다음 좌표는 L로 취급한다', () => {
    const sp = parseSvgPath('M0 0 10 0 10 10').unwrap();
    expect(sp[0].segments.every((s) => s.kind === 'line')).toBe(true);
    expect(sp[0].segments).toHaveLength(2);
  });

  test('붙여 쓴 숫자(-, .)를 나눠 읽는다', () => {
    const sp = parseSvgPath('M1.5.5l-1-1.5.25.5').unwrap();
    expect(sp[0].start).toEqual({ x: 1.5, y: 0.5 });
    expect(sp[0].segments.map((s) => s.to)).toEqual([
      { x: 0.5, y: -1 },
      { x: 0.75, y: -0.5 },
    ]);
  });

  test('Q는 같은 모양의 3차 곡선으로 바꾼다', () => {
    const [sp] = parseSvgPath('M0 0Q3 3 6 0').unwrap();
    const seg = sp.segments[0];
    expect(seg.kind).toBe('cubic');
    if (seg.kind === 'cubic') {
      expect(seg.c1).toEqual({ x: 2, y: 2 });
      expect(seg.c2).toEqual({ x: 4, y: 2 });
    }
  });

  test('S는 직전 제어점을 반사한다', () => {
    const [sp] = parseSvgPath('M0 0C0 10 10 10 10 0S20 -10 20 0').unwrap();
    const seg = sp.segments[1];
    expect(seg.kind === 'cubic' && seg.c1).toEqual({ x: 10, y: -10 });
  });

  test('플래그를 붙여 쓴 호(a)를 읽고 끝점에 정확히 도착한다', () => {
    const [sp] = parseSvgPath('M0 0a10 10 0 0110 10').unwrap();
    const last = sp.segments[sp.segments.length - 1];
    expect(last.to).toEqual({ x: 10, y: 10 });
    expect(sp.segments.every((s) => s.kind === 'cubic')).toBe(true);
  });

  test('반원 호는 90° 이하 조각 2개로 나눈다', () => {
    const [sp] = parseSvgPath('M0 0A5 5 0 0 1 10 0').unwrap();
    expect(sp.segments).toHaveLength(2);
    expect(sp.segments[0].to.x).toBeCloseTo(5);
    expect(sp.segments[0].to.y).toBeCloseTo(-5);
  });

  test('닫힌 경로는 시작점으로 돌아오는 직선을 명시적으로 갖는다', () => {
    const [sp] = parseSvgPath('M0 0L10 0L10 10Z').unwrap();
    expect(sp.segments[sp.segments.length - 1].to).toEqual({ x: 0, y: 0 });
  });

  test('잘못된 문자는 Err', () => {
    expect(parseSvgPath('M0 0 X5 5').err).toBe(true);
    expect(parseSvgPath('M0 0 C1 1').err).toBe(true);
  });
});

describe('serializeSvgPath', () => {
  test('다시 읽으면 같은 경로가 된다', () => {
    const d = 'M0 0C1 2 3 4 5 6L7 8Z';
    const sp = parseSvgPath(d).unwrap();
    expect(serializeSvgPath(sp)).toBe(d);
    expect(parseSvgPath(serializeSvgPath(sp)).unwrap()).toEqual(sp);
  });
});
