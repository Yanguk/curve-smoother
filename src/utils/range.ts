/**
 * start부터 end 직전까지의 숫자 배열. end는 포함하지 않는다.
 * range(5)    → [0, 1, 2, 3, 4]
 * range(2, 5) → [2, 3, 4]
 */
export function range(start: number, end?: number): number[] {
  if (end === undefined) {
    return range(0, start);
  }
  return Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
}
