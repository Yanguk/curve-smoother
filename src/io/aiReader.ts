import { vec, type Vec } from '../geometry/vec';
import { cubicTo, lineTo, type FillRule, type Segment, type Shape, type Style, type SubPath, type VectorDoc } from '../path/types';
import { Err, Ok, type Result } from '../utils/result';

/**
 * Illustrator 8~10 형식(PostScript 기반) .ai 파일의 아트워크를 읽는다.
 * 지원 연산자: m l L c C v V y Y (경로), f F s S b B n N h H (칠하기), *u *U (컴파운드 패스),
 * g G k K x X Xa XA Xx XX (색), w (선 두께), XR (채우기 규칙), Lb LB (레이어 표시 여부).
 * CS 이후의 PDF 기반 .ai는 지원하지 않는다.
 */
export function readAi(raw: string): Result<VectorDoc, string> {
  if (raw.startsWith('%PDF')) {
    return Err('PDF 기반 .ai 파일(Illustrator CS 이후 기본 형식)은 아직 지원하지 않습니다. Illustrator에서 SVG로 내보내거나 "Illustrator 8" 형식으로 저장해 주세요.');
  }
  // EPS는 앞에 미리보기용 바이너리 헤더가 붙어 있을 수 있다
  const psStart = raw.indexOf('%!PS-Adobe');
  if (psStart < 0) {
    return Err('Illustrator .ai 파일 형식이 아닙니다.');
  }
  const text = raw.slice(psStart);
  const bounds = readBoundingBox(text);
  if (bounds.err) {
    return bounds;
  }
  const { llx, lly, urx, ury } = bounds.value;
  // PostScript 좌표(y 위로)를 SVG 좌표(y 아래로)로
  const toDoc = (x: number, y: number): Vec => vec(x - llx, ury - y);
  const body = artworkBody(text);
  const result = interpret(tokenize(body), toDoc);
  if (result.shapes.length === 0) {
    if (!/%%Creator:.*Illustrator/.test(text.slice(0, 2000))) {
      return Err('Illustrator에서 저장한 .ai/.eps만 읽을 수 있습니다. 다른 프로그램에서 만든 파일은 SVG로 내보내 열어 주세요.');
    }
    return Err('파일에서 변환할 경로를 찾지 못했습니다.');
  }
  return Ok({
    viewBox: { x: 0, y: 0, width: urx - llx, height: ury - lly },
    shapes: result.shapes,
    warnings: result.warnings,
  });
}

type Bounds = { llx: number; lly: number; urx: number; ury: number };

function readBoundingBox(text: string): Result<Bounds, string> {
  const m = /%%HiResBoundingBox:\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/.exec(text) ?? /%%BoundingBox:\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/.exec(text);
  if (!m) {
    return Err('.ai 파일에 BoundingBox 정보가 없습니다.');
  }
  const [llx, lly, urx, ury] = m.slice(1, 5).map(Number);
  return Ok({ llx, lly, urx, ury });
}

/** 프롤로그(연산자 정의)를 제외한 실제 아트워크 구간 */
function artworkBody(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n');
  const start = normalized.indexOf('%%EndSetup');
  const endCandidates = ['%%PageTrailer', '%%Trailer'].map((m) => normalized.indexOf(m, Math.max(0, start))).filter((i) => i >= 0);
  const end = endCandidates.length > 0 ? Math.min(...endCandidates) : normalized.length;
  return normalized.slice(start >= 0 ? start : 0, end);
}

type Token = { readonly kind: 'number'; readonly value: number } | { readonly kind: 'string' } | { readonly kind: 'op'; readonly name: string };

/** 주석, 문자열, 배열, 프로시저 기호를 걸러 숫자와 연산자만 남긴다 */
export function tokenize(src: string): Token[] {
  const re = /%[^\n]*|\((?:\\.|[^\\)])*\)|<[0-9a-fA-F\s]*>|[[\]{}]|\/[^\s/[\]{}()<>%]*|[^\s/[\]{}()<>%]+/g;
  return [...src.matchAll(re)].flatMap((m): Token[] => {
    const t = m[0];
    if (t.startsWith('%') || t.startsWith('/') || t.startsWith('<') || '[]{}'.includes(t)) {
      return [];
    }
    if (t.startsWith('(')) {
      return [{ kind: 'string' }];
    }
    const n = Number(t);
    if (t !== '' && Number.isFinite(n)) {
      return [{ kind: 'number', value: n }];
    }
    return [{ kind: 'op', name: t }];
  });
}

type Rgb = readonly [number, number, number];

const cmykToRgb = (c: number, m: number, y: number, k: number): Rgb => [(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)];
const toHex = ([r, g, b]: Rgb): string =>
  `#${[r, g, b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('')}`;

const PAINT_OPS = new Set(['f', 'F', 's', 'S', 'b', 'B', 'n', 'N', 'h', 'H']);

function interpret(tokens: readonly Token[], toDoc: (x: number, y: number) => Vec): { shapes: Shape[]; warnings: string[] } {
  const st = {
    stack: [] as number[],
    current: vec(0, 0),
    start: vec(0, 0),
    segments: [] as Segment[],
    started: false,
    /** 현재 칠해지기를 기다리는 하위 경로들 (컴파운드 패스면 여러 개) */
    pending: [] as SubPath[],
    compoundDepth: 0,
    fill: '#000000',
    stroke: '#000000',
    strokeWidth: 1,
    fillRule: 'nonzero' as FillRule,
    lastPaint: null as Style | null,
    hiddenLayer: false,
    shapes: [] as Shape[],
    unpainted: 0,
    sawText: false,
  };

  const take = (n: number): number[] | null => {
    if (st.stack.length < n) {
      return null;
    }
    return st.stack.slice(st.stack.length - n);
  };

  const finishSubpath = (close: boolean) => {
    if (!st.started || st.segments.length === 0) {
      st.started = false;
      st.segments = [];
      return;
    }
    const last = st.segments[st.segments.length - 1].to;
    const needsClose = close && (last.x !== st.start.x || last.y !== st.start.y);
    const segments = needsClose ? [...st.segments, lineTo(st.start)] : st.segments;
    st.pending.push({ start: st.start, segments, closed: close });
    st.segments = [];
    st.started = false;
  };

  const emit = (style: Style | null) => {
    if (st.pending.length > 0 && style && !st.hiddenLayer) {
      st.shapes.push({ id: `path-${st.shapes.length + 1}`, subpaths: st.pending, style });
    }
    st.pending = [];
  };

  const paint = (op: string) => {
    const lower = op.toLowerCase();
    // 소문자 연산자는 경로를 닫는다 (h/H는 각각 닫힘/열림 + 칠하지 않음)
    finishSubpath(op === lower);
    const fills = lower === 'f' || lower === 'b';
    const strokes = lower === 's' || lower === 'b';
    const style: Style | null =
      fills || strokes
        ? { fill: fills ? st.fill : null, stroke: strokes ? st.stroke : null, strokeWidth: st.strokeWidth, fillRule: st.fillRule }
        : null;
    if (style === null) {
      st.unpainted += st.compoundDepth > 0 ? 0 : st.pending.length;
    }
    if (st.compoundDepth > 0) {
      // 컴파운드 패스는 *U에서 마지막 칠 스타일로 한 번에 내보낸다
      st.lastPaint = style ?? st.lastPaint;
      return;
    }
    emit(style);
  };

  const pathOp = (name: string): boolean => {
    if (name === 'm') {
      const a = take(2);
      if (a) {
        finishSubpath(false);
        st.start = toDoc(a[0], a[1]);
        st.current = st.start;
        st.started = true;
      }
      return true;
    }
    if (name === 'l' || name === 'L') {
      const a = take(2);
      if (a) {
        addSegment(lineTo(toDoc(a[0], a[1])));
      }
      return true;
    }
    if (name === 'c' || name === 'C') {
      const a = take(6);
      if (a) {
        addSegment(cubicTo(toDoc(a[0], a[1]), toDoc(a[2], a[3]), toDoc(a[4], a[5])));
      }
      return true;
    }
    if (name === 'v' || name === 'V') {
      // 첫 제어점 = 현재 점
      const a = take(4);
      if (a) {
        addSegment(cubicTo(st.current, toDoc(a[0], a[1]), toDoc(a[2], a[3])));
      }
      return true;
    }
    if (name === 'y' || name === 'Y') {
      // 두 번째 제어점 = 끝점
      const a = take(4);
      if (a) {
        const to = toDoc(a[2], a[3]);
        addSegment(cubicTo(toDoc(a[0], a[1]), to, to));
      }
      return true;
    }
    return false;
  };

  const addSegment = (seg: Segment) => {
    if (!st.started) {
      st.start = st.current;
      st.started = true;
    }
    st.segments.push(seg);
    st.current = seg.to;
  };

  const colorOp = (name: string): boolean => {
    const setColor = (fillTarget: boolean, rgb: Rgb) => {
      if (fillTarget) {
        st.fill = toHex(rgb);
      } else {
        st.stroke = toHex(rgb);
      }
    };
    if (name === 'g' || name === 'G') {
      const a = take(1);
      if (a) {
        setColor(name === 'g', [a[0], a[0], a[0]]);
      }
      return true;
    }
    if (name === 'k' || name === 'K' || name === 'x' || name === 'X') {
      // x/X는 "c m y k (이름) 농도 x" 형식이지만 스택에는 숫자만 남으므로 앞의 4개를 쓴다
      const a = name === 'k' || name === 'K' ? take(4) : take(5)?.slice(0, 4) ?? null;
      if (a) {
        setColor(name === 'k' || name === 'x', cmykToRgb(a[0], a[1], a[2], a[3]));
      }
      return true;
    }
    if (name === 'Xa' || name === 'XA') {
      const a = take(3);
      if (a) {
        setColor(name === 'Xa', [a[0], a[1], a[2]]);
      }
      return true;
    }
    if (name === 'Xx' || name === 'XX') {
      // "... (이름) 농도 종류 Xx": 종류 0이면 CMYK 4개, 1이면 RGB 3개
      const kind = take(1)?.[0];
      const a = kind === 1 ? take(5)?.slice(0, 3) : take(6)?.slice(0, 4);
      if (a && a.length === 3) {
        setColor(name === 'Xx', [a[0], a[1], a[2]]);
      }
      if (a && a.length === 4) {
        setColor(name === 'Xx', cmykToRgb(a[0], a[1], a[2], a[3]));
      }
      return true;
    }
    return false;
  };

  const run = (name: string) => {
    if (pathOp(name) || colorOp(name)) {
      return;
    }
    if (PAINT_OPS.has(name)) {
      paint(name);
      return;
    }
    if (name === 'w') {
      st.strokeWidth = take(1)?.[0] ?? st.strokeWidth;
      return;
    }
    if (name === 'XR') {
      st.fillRule = take(1)?.[0] === 1 ? 'evenodd' : 'nonzero';
      return;
    }
    if (name === '*u') {
      st.compoundDepth += 1;
      return;
    }
    if (name === '*U') {
      st.compoundDepth = Math.max(0, st.compoundDepth - 1);
      if (st.compoundDepth === 0) {
        emit(st.lastPaint);
        st.lastPaint = null;
      }
      return;
    }
    if (name === 'Lb') {
      // Lb의 첫 인자가 레이어 표시 여부
      const visible = st.stack[0];
      st.hiddenLayer = visible === 0;
      return;
    }
    if (name === 'LB') {
      st.hiddenLayer = false;
      return;
    }
    if (name === 'To') {
      st.sawText = true;
    }
  };

  for (const token of tokens) {
    if (token.kind === 'number') {
      st.stack.push(token.value);
      continue;
    }
    if (token.kind === 'string') {
      // 색 이름 같은 문자열 인자는 건너뛰고 숫자 스택은 유지한다
      continue;
    }
    run(token.name);
    st.stack = [];
  }

  const warnings = [
    ...(st.sawText ? ['텍스트 개체는 변환하지 않습니다. Illustrator에서 윤곽선 만들기(Create Outlines) 후 저장해 주세요.'] : []),
    ...(st.unpainted > 0 ? [`칠도 선도 없는 경로 ${st.unpainted}개(가이드/클리핑 등)는 제외했습니다.`] : []),
  ];
  return { shapes: st.shapes, warnings };
}
