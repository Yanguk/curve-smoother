// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { boxUnion, segmentCount, subpathsBox } from '../src/geometry/bezier';
import { readAi } from '../src/io/aiReader';
import { writeEps, toCmyk } from '../src/io/epsWriter';
import { applyLayout, applyStyle } from '../src/io/layout';
import { parseFile } from '../src/io/loadFile';
import { readSvg } from '../src/io/svgReader';
import { writeSvg } from '../src/io/svgWriter';

const fixture = (name: string) => readFileSync(`tests/fixtures/${name}`);
const toArrayBuffer = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

describe('readSvg', () => {
  test('Illustrator 내보내기의 클래스 스타일을 적용한다', () => {
    const doc = readSvg(fixture('before.svg').toString('utf8')).unwrap();
    expect(doc.shapes).toHaveLength(21);
    expect(doc.viewBox).toEqual({ x: 0, y: 0, width: 4320, height: 4320 });
    expect(doc.shapes[0].style).toEqual({ fill: null, stroke: '#000000', strokeWidth: 0.4, fillRule: 'nonzero' });
  });

  test('그룹 transform을 좌표에 적용하고 기본 도형도 읽는다', () => {
    const svg = '<svg viewBox="0 0 100 100"><g transform="translate(10 20) scale(2)"><rect x="1" y="1" width="5" height="5" stroke="red" stroke-width="1"/></g><text>hi</text></svg>';
    const doc = readSvg(svg).unwrap();
    expect(doc.shapes[0].subpaths[0].start).toEqual({ x: 12, y: 22 });
    expect(doc.shapes[0].style.strokeWidth).toBe(2);
    expect(doc.warnings.join()).toContain('<text>');
  });

  test('SVG가 아니면 Err', () => {
    expect(readSvg('<html></html>').err).toBe(true);
  });
});

describe('readAi', () => {
  const ai = readAi(fixture('before.ai').toString('latin1')).unwrap();
  const svg = readSvg(fixture('before.svg').toString('utf8')).unwrap();

  test('Illustrator 8 형식 .ai에서 SVG 내보내기와 같은 도형을 읽는다', () => {
    expect(ai.shapes).toHaveLength(svg.shapes.length);
    expect(ai.shapes.map((s) => segmentCount(s.subpaths))).toEqual(svg.shapes.map((s) => segmentCount(s.subpaths)));
    expect(ai.shapes[0].style.stroke).toBe('#000000');
    expect(ai.shapes[0].style.fill).toBeNull();
  });

  test('도형 배치 비율이 SVG 내보내기와 같다 (y축 뒤집기 확인)', () => {
    const aspect = (doc: typeof ai) => {
      const b = boxUnion(doc.shapes.map((s) => subpathsBox(s.subpaths)));
      return b.width / b.height;
    };
    expect(aspect(ai)).toBeCloseTo(aspect(svg), 2);
    // 첫 도형(L)은 원(마지막 도형)보다 위에 있다
    const top = (doc: typeof ai, i: number) => subpathsBox(doc.shapes[i].subpaths).y;
    expect(top(ai, 0)).toBeLessThan(top(ai, 20));
  });

  test('Illustrator가 아닌 프로그램의 EPS는 안내 메시지와 함께 Err', () => {
    const r = readAi(fixture('after.eps').toString('latin1'));
    expect(r.err && r.error).toContain('Illustrator에서 저장한');
  });

  test('PDF 기반 .ai는 안내 메시지와 함께 Err', () => {
    const r = readAi('%PDF-1.5 ...');
    expect(r.err && r.error).toContain('PDF');
  });
});

describe('parseFile', () => {
  test('확장자와 내용으로 형식을 고른다', () => {
    expect(parseFile('a.svg', toArrayBuffer(fixture('before.svg'))).ok).toBe(true);
    expect(parseFile('a.ai', toArrayBuffer(fixture('before.ai'))).ok).toBe(true);
    expect(parseFile('a.txt', new TextEncoder().encode('hello').buffer as ArrayBuffer).err).toBe(true);
  });
});

describe('출력', () => {
  const doc = readSvg(fixture('before.svg').toString('utf8')).unwrap();

  test('겹치는 id는 번호를 붙여 고유하게 만든다', () => {
    const ids = [...writeSvg(doc).matchAll(/ id="([^"]*)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('SVG 출력을 다시 읽으면 같은 도형이 나온다', () => {
    const again = readSvg(writeSvg(doc, 3)).unwrap();
    expect(again.shapes.map((s) => segmentCount(s.subpaths))).toEqual(doc.shapes.map((s) => segmentCount(s.subpaths)));
    expect(again.shapes[0].style.stroke).toBe('#000000');
  });

  test('도형에 맞게 자르기는 여백을 두고 원점으로 옮긴다', () => {
    const fit = applyLayout(doc, { mode: 'fit', margin: 10, scale: 2 });
    const box = boxUnion(fit.shapes.map((s) => subpathsBox(s.subpaths)));
    expect(box.x).toBeCloseTo(20, 1);
    expect(box.y).toBeCloseTo(20, 1);
    expect(fit.viewBox.width).toBeCloseTo(box.width + 40, 1);
  });

  test('단색 채움은 모든 경로를 하나로 묶어 evenodd로 채운다 (별도 경로인 구멍도 뚫림)', () => {
    const filled = applyStyle(doc, { mode: 'fill', color: '#000000', strokeWidth: 1 });
    expect(filled.shapes).toHaveLength(1);
    expect(filled.shapes[0].style).toEqual({ fill: '#000000', stroke: null, strokeWidth: 0, fillRule: 'evenodd' });
    expect(filled.shapes[0].subpaths).toHaveLength(doc.shapes.reduce((n, s) => n + s.subpaths.length, 0));
  });

  test('EPS는 올바른 머리말, BoundingBox, 경로 연산자를 갖는다', () => {
    const eps = writeEps(applyStyle(doc, { mode: 'fill', color: '#000000', strokeWidth: 1 }), 'PAUL (test)');
    const lines = eps.split('\n');
    expect(lines[0]).toBe('%!PS-Adobe-3.0 EPSF-3.0');
    expect(eps).toContain('%%BoundingBox: 0 0 4320 4320');
    expect(eps).toContain('%%Title: (PAUL \\(test\\))');
    expect(eps).toContain('0 0 0 1 setcmykcolor');
    // 전용 사전의 begin/end, save/restore 짝이 맞는다
    expect(eps.match(/^CurveSmootherDict begin$/gm)).toHaveLength(2);
    expect(eps.match(/^end$/gm)).toHaveLength(2);
    expect(eps.match(/ c$/gm)?.length).toBeGreaterThan(0);
    expect(eps.match(/^eofill$/gm)).toHaveLength(1);
    expect(eps.trimEnd().endsWith('%%EOF')).toBe(true);
    // y축이 뒤집혀 첫 점이 위쪽(큰 y)에 있다
    const firstMove = lines.find((l) => l.endsWith(' m'))!.split(' ').map(Number);
    expect(firstMove[1]).toBeCloseTo(4320 - doc.shapes[0].subpaths[0].start.y, 2);
  });

  test('CMYK 변환', () => {
    expect(toCmyk('#000000')).toEqual([0, 0, 0, 1]);
    expect(toCmyk('#ffffff')).toEqual([0, 0, 0, 0]);
    expect(toCmyk('red')).toEqual([0, 1, 1, 0]);
  });
});
