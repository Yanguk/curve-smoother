import { dropClosingLine, formatNumber } from '../path/svgPath';
import type { Shape, VectorDoc } from '../path/types';

type Cmyk = readonly [number, number, number, number];

/**
 * EPS(PostScript Level 2) 출력. 좌표 단위는 pt이며 문서 단위 1 = 1pt로 쓴다.
 * 인쇄용이므로 색은 CMYK로 쓴다 (검정은 K 100% 단색).
 */
export function writeEps(doc: VectorDoc, title: string, precision = 3): string {
  const f = (n: number) => formatNumber(n, precision);
  const { width, height } = doc.viewBox;
  const body = doc.shapes.flatMap((s) => shapeCommands(s, height, f));
  return [
    '%!PS-Adobe-3.0 EPSF-3.0',
    '%%Creator: Curve Smoother',
    `%%Title: (${escapePsString(title)})`,
    `%%CreationDate: (${new Date().toISOString()})`,
    `%%BoundingBox: 0 0 ${Math.ceil(width)} ${Math.ceil(height)}`,
    `%%HiResBoundingBox: 0 0 ${f(width)} ${f(height)}`,
    '%%LanguageLevel: 2',
    '%%DocumentData: Clean7Bit',
    '%%Pages: 1',
    '%%EndComments',
    '%%BeginProlog',
    // 다른 문서에 배치될 때 이름이 부딪치지 않도록 전용 사전에 정의한다
    '/CurveSmootherDict 4 dict def',
    'CurveSmootherDict begin',
    '/m {moveto} bind def',
    '/l {lineto} bind def',
    '/c {curveto} bind def',
    '/h {closepath} bind def',
    'end',
    '%%EndProlog',
    '%%Page: 1 1',
    'save',
    'CurveSmootherDict begin',
    ...body,
    'end',
    'restore',
    'showpage',
    '%%Trailer',
    '%%EOF',
    '',
  ].join('\n');
}

function shapeCommands(s: Shape, height: number, f: (n: number) => string): string[] {
  // SVG(y 아래로) → PostScript(y 위로)
  const p = (v: { x: number; y: number }) => `${f(v.x)} ${f(height - v.y)}`;
  const path = s.subpaths.flatMap((sp) => [
    `${p(sp.start)} m`,
    ...dropClosingLine(sp).map((seg) => (seg.kind === 'line' ? `${p(seg.to)} l` : `${p(seg.c1)} ${p(seg.c2)} ${p(seg.to)} c`)),
    ...(sp.closed ? ['h'] : []),
  ]);
  const fillOp = s.style.fillRule === 'evenodd' ? 'eofill' : 'fill';
  const fill = s.style.fill ? [`${cmykString(s.style.fill, f)} setcmykcolor`, fillOp] : [];
  const stroke = s.style.stroke
    ? [`${cmykString(s.style.stroke, f)} setcmykcolor`, `${f(s.style.strokeWidth)} setlinewidth`, '10 setmiterlimit', 'stroke']
    : [];
  if (fill.length === 0 && stroke.length === 0) {
    return [];
  }
  if (fill.length > 0 && stroke.length > 0) {
    // 같은 경로를 채운 뒤 다시 선으로 그린다
    return [`% ${escapePsString(s.id)}`, 'newpath', ...path, 'gsave', ...fill, 'grestore', ...stroke];
  }
  return [`% ${escapePsString(s.id)}`, 'newpath', ...path, ...fill, ...stroke];
}

const escapePsString = (s: string): string => s.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, '?');

function cmykString(color: string, f: (n: number) => string): string {
  return toCmyk(color).map(f).join(' ');
}

/** CSS 색(#rgb, #rrggbb, rgb(), 기본 이름)을 단순 변환식으로 CMYK로 */
export function toCmyk(color: string): Cmyk {
  const [r, g, b] = parseRgb(color);
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) {
    return [0, 0, 0, 1];
  }
  return [(1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k];
}

const NAMED: Record<string, readonly [number, number, number]> = {
  black: [0, 0, 0],
  white: [1, 1, 1],
  red: [1, 0, 0],
  green: [0, 128 / 255, 0],
  blue: [0, 0, 1],
};

function parseRgb(color: string): readonly [number, number, number] {
  const c = color.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(c);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((ch) => ch + ch).join('') : hex[1];
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
    return [r, g, b];
  }
  const rgb = /^rgba?\(\s*([\d.]+)%?[\s,]+([\d.]+)%?[\s,]+([\d.]+)%?/.exec(c);
  if (rgb) {
    const isPercent = c.includes('%');
    const v = (s: string) => Math.min(1, Number(s) / (isPercent ? 100 : 255));
    return [v(rgb[1]), v(rgb[2]), v(rgb[3])];
  }
  return NAMED[c] ?? [0, 0, 0];
}
