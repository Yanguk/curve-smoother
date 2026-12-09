import type { VectorDoc } from '../path/types';
import { Err, type Result } from '../utils/result';
import { readAi } from './aiReader';
import { readSvg } from './svgReader';

/** 파일 이름과 내용을 보고 알맞은 리더로 읽는다 */
export function parseFile(name: string, bytes: ArrayBuffer): Result<VectorDoc, string> {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 1024));
  if (ext === 'svg' || head.includes('<svg')) {
    return readSvg(new TextDecoder('utf-8').decode(bytes));
  }
  if (ext === 'ai' || ext === 'eps' || head.includes('%!PS-Adobe') || head.startsWith('%PDF')) {
    // PostScript 연산자는 ASCII라 latin1로 읽으면 바이트가 깨지지 않는다
    return readAi(new TextDecoder('latin1').decode(bytes));
  }
  return Err('지원하지 않는 파일 형식입니다. SVG 또는 .ai 파일을 열어 주세요.');
}
