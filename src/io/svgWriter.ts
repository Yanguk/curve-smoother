import { formatNumber, serializeSvgPath } from '../path/svgPath';
import type { Shape, VectorDoc } from '../path/types';

const escapeAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function writeSvg(doc: VectorDoc, precision = 2): string {
  const f = (n: number) => formatNumber(n, precision);
  const { x, y, width, height } = doc.viewBox;
  const ids = uniqueIds(doc.shapes.map((s) => s.id));
  const paths = doc.shapes.map((s, i) => `\t<path ${shapeAttrs({ ...s, id: ids[i] }, f)} d="${serializeSvgPath(s.subpaths, precision)}"/>`);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(x)} ${f(y)} ${f(width)} ${f(height)}" width="${f(width)}" height="${f(height)}">`,
    ...paths,
    '</svg>',
    '',
  ].join('\n');
}

/** 원본에 같은 id가 여러 번 있으면(Illustrator 내보내기에 흔함) 뒤에 번호를 붙여 겹치지 않게 한다 */
function uniqueIds(ids: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return ids.map((id) => {
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    return n === 1 ? id : `${id}-${n}`;
  });
}

function shapeAttrs(s: Shape, f: (n: number) => string): string {
  const attrs: readonly (readonly [string, string | null])[] = [
    ['id', s.id],
    ['fill', s.style.fill ?? 'none'],
    ['fill-rule', s.style.fill && s.style.fillRule === 'evenodd' ? 'evenodd' : null],
    ['stroke', s.style.stroke],
    ['stroke-width', s.style.stroke ? f(s.style.strokeWidth) : null],
    ['stroke-miterlimit', s.style.stroke ? '10' : null],
  ];
  return attrs
    .filter((kv): kv is readonly [string, string] => kv[1] !== null)
    .map(([k, v]) => `${k}="${escapeAttr(v)}"`)
    .join(' ');
}
