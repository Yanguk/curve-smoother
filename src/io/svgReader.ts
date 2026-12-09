import { mapSubpath } from '../geometry/bezier';
import { formatNumber, parseSvgPath } from '../path/svgPath';
import { applyMatrix, IDENTITY, matrixScale, multiply, parseTransform, type Matrix } from '../path/transform';
import type { Box, FillRule, Shape, Style, SubPath, VectorDoc } from '../path/types';
import { Err, Ok, type Result } from '../utils/result';

/** 상속되는 스타일 속성 (문자열 그대로 들고 다니다가 마지막에 해석) */
type StyleProps = Partial<Record<StyleKey, string>>;
type StyleKey = 'fill' | 'stroke' | 'stroke-width' | 'fill-rule' | 'display' | 'visibility';
const STYLE_KEYS: readonly StyleKey[] = ['fill', 'stroke', 'stroke-width', 'fill-rule', 'display', 'visibility'];

const SHAPE_TAGS = new Set(['path', 'polygon', 'polyline', 'rect', 'circle', 'ellipse', 'line']);
const CONTAINER_TAGS = new Set(['svg', 'g', 'a', 'switch']);
/** 그려지지 않는 정의용 요소. 안쪽은 보지 않는다 */
const SKIP_TAGS = new Set(['defs', 'clippath', 'mask', 'symbol', 'style', 'title', 'desc', 'metadata', 'pattern', 'marker', 'lineargradient', 'radialgradient', 'filter']);

type Ctx = {
  readonly matrix: Matrix;
  readonly style: StyleProps;
  readonly classRules: ReadonlyMap<string, StyleProps>;
};

type Collected = { shapes: Shape[]; skipped: Map<string, number>; notes: Set<string> };

/** SVG 문서 텍스트를 읽어 도형 목록으로. 모든 transform은 좌표에 적용해 둔다 */
export function readSvg(text: string): Result<VectorDoc, string> {
  const dom = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = dom.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg' || dom.getElementsByTagName('parsererror').length > 0) {
    return Err('SVG 파일을 읽을 수 없습니다. 파일이 손상되었거나 SVG 형식이 아닙니다.');
  }
  const viewBox = readViewBox(root);
  const classRules = parseClassRules([...root.getElementsByTagName('style')].map((s) => s.textContent ?? '').join('\n'));
  const out: Collected = { shapes: [], skipped: new Map(), notes: new Set() };
  const rootCtx: Ctx = { matrix: IDENTITY, style: {}, classRules };

  for (const child of [...root.children]) {
    visit(child, rootCtx, out);
  }

  const skippedNote = [...out.skipped.entries()].map(([tag, n]) => `<${tag}> ${n}개`).join(', ');
  const warnings = [
    ...(skippedNote ? [`지원하지 않는 요소는 결과에서 빠집니다: ${skippedNote}`] : []),
    ...out.notes,
  ];
  if (out.shapes.length === 0) {
    return Err('파일에서 변환할 도형(path 등)을 찾지 못했습니다.');
  }
  return Ok({ viewBox, shapes: out.shapes, warnings });
}

function readViewBox(root: Element): Box {
  const vb = (root.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (vb.length === 4 && vb.every((n) => Number.isFinite(n)) && vb[2] > 0 && vb[3] > 0) {
    return { x: vb[0], y: vb[1], width: vb[2], height: vb[3] };
  }
  const w = parseFloat(root.getAttribute('width') ?? '');
  const h = parseFloat(root.getAttribute('height') ?? '');
  return { x: 0, y: 0, width: Number.isFinite(w) ? w : 1000, height: Number.isFinite(h) ? h : 1000 };
}

/** <style> 안의 `.cls { ... }` 규칙만 해석 (Illustrator 내보내기 형식) */
export function parseClassRules(css: string): Map<string, StyleProps> {
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...cleaned.matchAll(/([^{}]+)\{([^}]*)\}/g)];
  return rules.reduce((map, [, selectors, body]) => {
    const props = parseDeclarations(body);
    const classes = selectors
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^\.[\w-]+$/.test(s))
      .map((s) => s.slice(1));
    for (const cls of classes) {
      map.set(cls, { ...map.get(cls), ...props });
    }
    return map;
  }, new Map<string, StyleProps>());
}

function parseDeclarations(body: string): StyleProps {
  const pairs = body
    .split(';')
    .map((decl) => decl.split(':').map((s) => s.trim()))
    .filter((kv): kv is [string, string] => kv.length === 2 && (STYLE_KEYS as readonly string[]).includes(kv[0]));
  return Object.fromEntries(pairs);
}

function ownStyle(el: Element, classRules: ReadonlyMap<string, StyleProps>): StyleProps {
  const attrs = Object.fromEntries(
    STYLE_KEYS.map((k) => [k, el.getAttribute(k)]).filter((kv): kv is [StyleKey, string] => kv[1] !== null),
  );
  const fromClasses = (el.getAttribute('class') ?? '')
    .split(/\s+/)
    .filter((c) => c !== '')
    .reduce<StyleProps>((acc, c) => ({ ...acc, ...classRules.get(c) }), {});
  const inline = parseDeclarations(el.getAttribute('style') ?? '');
  // CSS 우선순위: 인라인 > 클래스 규칙 > 표현 속성
  return { ...attrs, ...fromClasses, ...inline };
}

function visit(el: Element, parent: Ctx, out: Collected): void {
  const tag = el.localName.toLowerCase();
  if (SKIP_TAGS.has(tag)) {
    return;
  }
  const ctx: Ctx = {
    ...parent,
    matrix: multiply(parent.matrix, parseTransform(el.getAttribute('transform'))),
    style: { ...parent.style, ...ownStyle(el, parent.classRules) },
  };
  if (ctx.style.display === 'none') {
    return;
  }
  if (CONTAINER_TAGS.has(tag)) {
    for (const child of [...el.children]) {
      visit(child, ctx, out);
    }
    return;
  }
  if (!SHAPE_TAGS.has(tag)) {
    out.skipped.set(tag, (out.skipped.get(tag) ?? 0) + 1);
    return;
  }
  if (ctx.style.visibility === 'hidden') {
    return;
  }
  const parsed = parseSvgPath(shapeToPathData(el, tag));
  if (parsed.err) {
    out.notes.add(`경로를 읽지 못해 건너뜀 (${el.getAttribute('id') ?? tag}): ${parsed.error}`);
    return;
  }
  const subpaths: SubPath[] = parsed.value.map((sp) => mapSubpath(sp, (p) => applyMatrix(ctx.matrix, p)));
  if (subpaths.length === 0) {
    return;
  }
  out.shapes.push({
    id: el.getAttribute('id') ?? `shape-${out.shapes.length + 1}`,
    subpaths,
    style: resolveStyle(ctx.style, matrixScale(ctx.matrix), out.notes),
  });
}

/** 기본 도형을 path d 문자열로 바꿔 경로 파서 하나로 처리한다 */
function shapeToPathData(el: Element, tag: string): string {
  const n = (name: string) => parseFloat(el.getAttribute(name) ?? '0') || 0;
  const f = (v: number) => formatNumber(v, 6);
  if (tag === 'path') {
    return el.getAttribute('d') ?? '';
  }
  if (tag === 'polygon' || tag === 'polyline') {
    const pts = (el.getAttribute('points') ?? '').trim();
    return pts === '' ? '' : `M${pts}${tag === 'polygon' ? 'Z' : ''}`;
  }
  if (tag === 'line') {
    return `M${f(n('x1'))} ${f(n('y1'))}L${f(n('x2'))} ${f(n('y2'))}`;
  }
  if (tag === 'rect') {
    return rectPathData(n('x'), n('y'), n('width'), n('height'), el.getAttribute('rx'), el.getAttribute('ry'));
  }
  const cx = n('cx');
  const cy = n('cy');
  const rx = tag === 'circle' ? n('r') : n('rx');
  const ry = tag === 'circle' ? n('r') : n('ry');
  if (rx <= 0 || ry <= 0) {
    return '';
  }
  return `M${f(cx - rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)}A${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)}Z`;
}

function rectPathData(x: number, y: number, w: number, h: number, rxAttr: string | null, ryAttr: string | null): string {
  if (w <= 0 || h <= 0) {
    return '';
  }
  const rxRaw = parseFloat(rxAttr ?? ryAttr ?? '0') || 0;
  const ryRaw = parseFloat(ryAttr ?? rxAttr ?? '0') || 0;
  const rx = Math.min(rxRaw, w / 2);
  const ry = Math.min(ryRaw, h / 2);
  if (rx <= 0 || ry <= 0) {
    return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
  }
  const a = (dx: number, dy: number) => `A${rx} ${ry} 0 0 1 ${dx} ${dy}`;
  return [
    `M${x + rx} ${y}H${x + w - rx}`,
    a(x + w, y + ry),
    `V${y + h - ry}`,
    a(x + w - rx, y + h),
    `H${x + rx}`,
    a(x, y + h - ry),
    `V${y + ry}`,
    a(x + rx, y),
    'Z',
  ].join('');
}

function resolveStyle(props: StyleProps, scaleFactor: number, notes: Set<string>): Style {
  const paint = (value: string | undefined, fallback: string | null): string | null => {
    if (value === undefined) {
      return fallback;
    }
    const v = value.trim();
    if (v === 'none' || v === 'transparent') {
      return null;
    }
    if (v.startsWith('url(')) {
      notes.add('그라디언트/패턴 칠은 검정 단색으로 바뀝니다.');
      return '#000000';
    }
    if (v === 'currentColor') {
      return '#000000';
    }
    return v;
  };
  const width = parseFloat(props['stroke-width'] ?? '1');
  const fillRule: FillRule = props['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero';
  return {
    fill: paint(props.fill, '#000000'),
    stroke: paint(props.stroke, null),
    strokeWidth: (Number.isFinite(width) ? width : 1) * scaleFactor,
    fillRule,
  };
}
