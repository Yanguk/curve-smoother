import type { Vec } from '../geometry/vec';

// 경로 데이터 모델. 모든 좌표는 문서 좌표계(y축 아래 방향, SVG 기준)의 절대 좌표다.

export type LineSegment = { readonly kind: 'line'; readonly to: Vec };
export type CubicSegment = { readonly kind: 'cubic'; readonly c1: Vec; readonly c2: Vec; readonly to: Vec };
export type Segment = LineSegment | CubicSegment;

/**
 * 하위 경로. closed이면 마지막 세그먼트는 항상 start로 돌아온다
 * (닫는 직선이 생략되지 않도록 파서/변환기가 명시적으로 넣는다).
 */
export type SubPath = {
  readonly start: Vec;
  readonly segments: readonly Segment[];
  readonly closed: boolean;
};

/** 시작점을 함께 들고 있는 세그먼트. 기하 계산용 */
export type Edge = { readonly from: Vec; readonly seg: Segment };

export type FillRule = 'nonzero' | 'evenodd';

export type Style = {
  /** CSS 색 문자열. null이면 채우지 않음 */
  readonly fill: string | null;
  /** CSS 색 문자열. null이면 선 없음 */
  readonly stroke: string | null;
  readonly strokeWidth: number;
  readonly fillRule: FillRule;
};

export type Shape = {
  readonly id: string;
  readonly subpaths: readonly SubPath[];
  readonly style: Style;
};

export type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export type VectorDoc = {
  /** 아트보드(출력 캔버스) 영역 */
  readonly viewBox: Box;
  readonly shapes: readonly Shape[];
  /** 읽는 중 빠지거나 근사된 요소에 대한 안내 */
  readonly warnings: readonly string[];
};

export const lineTo = (to: Vec): LineSegment => ({ kind: 'line', to });
export const cubicTo = (c1: Vec, c2: Vec, to: Vec): CubicSegment => ({ kind: 'cubic', c1, c2, to });
