import { add, cross, distance, dot, lerp, scale, sub, vec, type Vec } from '../geometry/vec';
import { None, Some, type Option } from '../utils/option';
import { Err, Ok, type Result } from '../utils/result';
import { range } from '../utils/range';
import { cubicTo, lineTo, type Segment, type SubPath } from './types';

const NUMBER_RE = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
const FLAG_RE = /[01]/y;
const SEP_RE = /[\s,]*/y;
const COMMAND_RE = /[MmLlHhVvCcSsQqTtAaZz]/y;

/** 같은 점으로 볼 거리 */
const SAME_POINT = 1e-9;

/**
 * SVG path의 d 문자열을 하위 경로 목록으로 바꾼다.
 * 상대 좌표, 생략된 반복 명령, Q/T/S/A(호)를 모두 3차 베지어/직선으로 정규화한다.
 */
export function parseSvgPath(d: string): Result<SubPath[], string> {
  const cur = { i: 0 };
  const st = {
    subpaths: [] as SubPath[],
    segments: [] as Segment[],
    start: vec(0, 0),
    current: vec(0, 0),
    started: false,
    /** S/T 반사용: 직전 3차 곡선의 두 번째 제어점, 직전 2차 곡선의 제어점 */
    lastCubicCtrl: None as Option<Vec>,
    lastQuadCtrl: None as Option<Vec>,
  };

  const skipSeparators = () => {
    SEP_RE.lastIndex = cur.i;
    SEP_RE.exec(d);
    cur.i = SEP_RE.lastIndex;
  };

  const readWith = (re: RegExp): Option<string> => {
    skipSeparators();
    re.lastIndex = cur.i;
    const m = re.exec(d);
    if (!m) {
      return None;
    }
    cur.i = re.lastIndex;
    return Some(m[0]);
  };

  const readNumbers = (count: number): Option<number[]> => {
    const nums = range(count).map(() => readWith(NUMBER_RE));
    if (nums.some((n) => n.none)) {
      return None;
    }
    return Some(nums.map((n) => Number(n.unwrap())));
  };

  const nextIsNumber = (): boolean => {
    skipSeparators();
    NUMBER_RE.lastIndex = cur.i;
    return NUMBER_RE.test(d);
  };

  const flush = () => {
    if (st.started && st.segments.length > 0) {
      st.subpaths.push({ start: st.start, segments: st.segments, closed: false });
    }
    st.segments = [];
    st.started = false;
  };

  const ensureStarted = () => {
    if (!st.started) {
      st.start = st.current;
      st.started = true;
    }
  };

  const push = (seg: Segment, ctrl: { cubic?: Vec; quad?: Vec }) => {
    ensureStarted();
    st.segments.push(seg);
    st.current = seg.to;
    st.lastCubicCtrl = ctrl.cubic ? Some(ctrl.cubic) : None;
    st.lastQuadCtrl = ctrl.quad ? Some(ctrl.quad) : None;
  };

  const moveTo = (p: Vec) => {
    flush();
    st.current = p;
    st.start = p;
    st.started = true;
    st.lastCubicCtrl = None;
    st.lastQuadCtrl = None;
  };

  const close = () => {
    if (st.started && st.segments.length > 0) {
      if (distance(st.current, st.start) > SAME_POINT) {
        st.segments.push(lineTo(st.start));
      }
      st.subpaths.push({ start: st.start, segments: st.segments, closed: true });
    }
    st.segments = [];
    st.started = false;
    st.current = st.start;
    st.lastCubicCtrl = None;
    st.lastQuadCtrl = None;
  };

  const quadTo = (q: Vec, p: Vec) => {
    const p0 = st.current;
    push(cubicTo(lerp(p0, q, 2 / 3), lerp(p, q, 2 / 3), p), { quad: q });
  };

  /** 명령 하나의 인자 묶음 하나를 처리. 인자가 모자라면 Err */
  const runOnce = (cmd: string, isFirst: boolean): Result<void, string> => {
    const rel = cmd === cmd.toLowerCase();
    const base = rel ? st.current : vec(0, 0);
    const pt = (x: number, y: number) => add(base, vec(x, y));
    const upper = cmd.toUpperCase();
    const fail = Err(`'${cmd}' 명령의 인자가 부족합니다 (위치 ${cur.i})`);

    if (upper === 'M' || upper === 'L' || upper === 'T') {
      const nums = readNumbers(2);
      if (nums.none) {
        return fail;
      }
      const p = pt(nums.value[0], nums.value[1]);
      if (upper === 'M' && isFirst) {
        moveTo(p);
        return Ok(undefined);
      }
      if (upper === 'T') {
        const q = st.lastQuadCtrl.some ? sub(scale(st.current, 2), st.lastQuadCtrl.value) : st.current;
        quadTo(q, p);
        return Ok(undefined);
      }
      push(lineTo(p), {});
      return Ok(undefined);
    }
    if (upper === 'H' || upper === 'V') {
      const nums = readNumbers(1);
      if (nums.none) {
        return fail;
      }
      const v = nums.value[0];
      const from = upper === 'H' ? st.current.x : st.current.y;
      const target = rel ? from + v : v;
      push(lineTo(upper === 'H' ? vec(target, st.current.y) : vec(st.current.x, target)), {});
      return Ok(undefined);
    }
    if (upper === 'C') {
      const nums = readNumbers(6);
      if (nums.none) {
        return fail;
      }
      const [x1, y1, x2, y2, x, y] = nums.value;
      const c2 = pt(x2, y2);
      push(cubicTo(pt(x1, y1), c2, pt(x, y)), { cubic: c2 });
      return Ok(undefined);
    }
    if (upper === 'S') {
      const nums = readNumbers(4);
      if (nums.none) {
        return fail;
      }
      const [x2, y2, x, y] = nums.value;
      const c1 = st.lastCubicCtrl.some ? sub(scale(st.current, 2), st.lastCubicCtrl.value) : st.current;
      const c2 = pt(x2, y2);
      push(cubicTo(c1, c2, pt(x, y)), { cubic: c2 });
      return Ok(undefined);
    }
    if (upper === 'Q') {
      const nums = readNumbers(4);
      if (nums.none) {
        return fail;
      }
      const [x1, y1, x, y] = nums.value;
      quadTo(pt(x1, y1), pt(x, y));
      return Ok(undefined);
    }
    if (upper === 'A') {
      const head = readNumbers(3);
      const large = readWith(FLAG_RE);
      const sweep = readWith(FLAG_RE);
      const tail = readNumbers(2);
      if (head.none || large.none || sweep.none || tail.none) {
        return fail;
      }
      const [rx, ry, rot] = head.value;
      const p = pt(tail.value[0], tail.value[1]);
      const segs = arcToSegments(st.current, rx, ry, rot, large.value === '1', sweep.value === '1', p);
      for (const seg of segs) {
        push(seg, {});
      }
      return Ok(undefined);
    }
    return Err(`알 수 없는 명령 '${cmd}'`);
  };

  const runCommand = (cmd: string): Result<void, string> => {
    if (cmd === 'Z' || cmd === 'z') {
      close();
      return Ok(undefined);
    }
    const first = runOnce(cmd, true);
    if (first.err) {
      return first;
    }
    const repeatCmd = implicitRepeat(cmd);
    while (nextIsNumber()) {
      const r = runOnce(repeatCmd, false);
      if (r.err) {
        return r;
      }
    }
    return Ok(undefined);
  };

  skipSeparators();
  while (cur.i < d.length) {
    const cmd = readWith(COMMAND_RE);
    if (cmd.none) {
      return Err(`예상하지 못한 문자 '${d[cur.i]}' (위치 ${cur.i})`);
    }
    const r = runCommand(cmd.value);
    if (r.err) {
      return r;
    }
    skipSeparators();
  }
  flush();
  return Ok(st.subpaths);
}

/** 인자만 이어 쓴 반복 명령의 실제 명령. M 다음 좌표는 L로 취급한다 (SVG 규칙) */
function implicitRepeat(cmd: string): string {
  if (cmd === 'M') {
    return 'L';
  }
  if (cmd === 'm') {
    return 'l';
  }
  return cmd;
}

/** SVG 호(A 명령)를 90° 이하 조각의 3차 베지어로 근사 (SVG 명세 F.6.5) */
function arcToSegments(
  p0: Vec,
  rxIn: number,
  ryIn: number,
  rotationDeg: number,
  largeArc: boolean,
  sweep: boolean,
  p1: Vec,
): Segment[] {
  if (distance(p0, p1) < SAME_POINT) {
    return [];
  }
  if (rxIn === 0 || ryIn === 0) {
    return [lineTo(p1)];
  }
  const phi = (rotationDeg * Math.PI) / 180;
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);
  const dx2 = (p0.x - p1.x) / 2;
  const dy2 = (p0.y - p1.y) / 2;
  const x1p = cosP * dx2 + sinP * dy2;
  const y1p = -sinP * dx2 + cosP * dy2;
  const lambda = (x1p * x1p) / (rxIn * rxIn) + (y1p * y1p) / (ryIn * ryIn);
  const grow = lambda > 1 ? Math.sqrt(lambda) : 1;
  const rx = Math.abs(rxIn) * grow;
  const ry = Math.abs(ryIn) * grow;
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const sign = largeArc === sweep ? -1 : 1;
  const coef = sign * Math.sqrt(Math.max(0, num / den));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cosP * cxp - sinP * cyp + (p0.x + p1.x) / 2;
  const cy = sinP * cxp + cosP * cyp + (p0.y + p1.y) / 2;

  const angle = (u: Vec, v: Vec) => Math.atan2(cross(u, v), dot(u, v));
  const u = vec((x1p - cxp) / rx, (y1p - cyp) / ry);
  const v = vec((-x1p - cxp) / rx, (-y1p - cyp) / ry);
  const theta1 = angle(vec(1, 0), u);
  const rawDelta = angle(u, v);
  const dTheta = sweepAdjust(rawDelta, sweep);

  const pieces = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2) - 1e-9));
  const step = dTheta / pieces;
  const k = (4 / 3) * Math.tan(step / 4);
  const point = (a: number) =>
    vec(cx + rx * Math.cos(a) * cosP - ry * Math.sin(a) * sinP, cy + rx * Math.cos(a) * sinP + ry * Math.sin(a) * cosP);
  const deriv = (a: number) =>
    vec(-rx * Math.sin(a) * cosP - ry * Math.cos(a) * sinP, -rx * Math.sin(a) * sinP + ry * Math.cos(a) * cosP);

  return range(pieces).map((i) => {
    const a1 = theta1 + i * step;
    const a2 = a1 + step;
    const to = i === pieces - 1 ? p1 : point(a2);
    return cubicTo(add(point(a1), scale(deriv(a1), k)), sub(point(a2), scale(deriv(a2), k)), to);
  });
}

function sweepAdjust(delta: number, sweep: boolean): number {
  if (!sweep && delta > 0) {
    return delta - 2 * Math.PI;
  }
  if (sweep && delta < 0) {
    return delta + 2 * Math.PI;
  }
  return delta;
}

/** 숫자를 소수점 precision자리까지 쓰고 불필요한 0을 지운다 */
export function formatNumber(n: number, precision: number): string {
  const fixed = n.toFixed(precision);
  const trimmed = fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
  return trimmed === '-0' ? '0' : trimmed;
}

/** 하위 경로 목록을 SVG d 문자열(절대 좌표)로 직렬화 */
export function serializeSvgPath(subpaths: readonly SubPath[], precision = 2): string {
  const f = (n: number) => formatNumber(n, precision);
  const p = (v: Vec) => `${f(v.x)} ${f(v.y)}`;
  return subpaths
    .map((sp) => {
      const segs = dropClosingLine(sp);
      const body = segs.map((s) => (s.kind === 'line' ? `L${p(s.to)}` : `C${p(s.c1)} ${p(s.c2)} ${p(s.to)}`)).join('');
      return `M${p(sp.start)}${body}${sp.closed ? 'Z' : ''}`;
    })
    .join('');
}

/** 닫힌 경로의 마지막 직선이 시작점으로 돌아오는 것이면 Z로 대신할 수 있으므로 뺀다 */
export function dropClosingLine(sp: SubPath): readonly Segment[] {
  const last = sp.segments[sp.segments.length - 1];
  if (sp.closed && last && last.kind === 'line' && distance(last.to, sp.start) < SAME_POINT && sp.segments.length > 1) {
    return sp.segments.slice(0, -1);
  }
  return sp.segments;
}
