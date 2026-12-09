# Curve Smoother

Illustrator 등에서 내보낸 벡터 윤곽 중 **짧은 직선을 이어 붙여 흉내 낸 곡선**을 매끈한 3차 베지어 곡선으로 바꿔 SVG·EPS로 내보내는 웹앱입니다. 브라우저 안에서만 동작하며 파일을 서버로 보내지 않습니다.

## 실행

```bash
npm install
npm run dev      # 개발 서버 (http://localhost:5173)
npm test         # 테스트
npm run build    # dist/ 에 정적 파일 생성 (아무 웹서버에나 올리면 됨)
```

## 입력 / 출력

| 입력 | 비고 |
|---|---|
| SVG | path, polygon, polyline, rect, circle, ellipse, line. transform과 `<style>` 클래스를 반영 |
| .ai / .eps (Illustrator 8~10 형식) | PostScript 기반 레거시 형식. PDF 기반 .ai(CS 이후 기본값)는 SVG로 내보내서 사용 |

| 출력 | 비고 |
|---|---|
| SVG | 절대 좌표 path, 중복 id는 번호를 붙여 고유하게 |
| EPS | PostScript Level 2, 1단위 = 1pt, 색은 CMYK(검정은 K 100%) |

출력 옵션: 원본 아트보드 / 도형에 맞게 자르기(여백), 배율, 스타일(원본 유지 / 단색 채움 / 단색 윤곽선).
단색 채움은 모든 경로를 하나의 컴파운드 패스(evenodd)로 묶어, 별도 경로로 된 글자 구멍도 뚫리게 합니다.

## 변환 방식

1. **미세 조각 합치기**: `미세 조각 제거`보다 짧은 조각(모서리의 0.x 단위 깎임)을 앞뒤 조각의 연장선이 만나는 점으로 합친다.
2. **구간 나누기**: `모서리 각도`보다 크게 꺾이는 점, 그리고 `직선 유지 길이` 이상이면서 이웃 조각보다 3배 이상 긴 곧은 획의 양 끝에서 나눈다.
3. **곡선 맞추기**: 이음매가 이미 매끈한 구간(원, 정리된 곡선)은 그대로 둔다. 나머지는 Schneider 알고리즘으로 `허용 오차` 안에 들어오는 최소한의 베지어 곡선을 맞춘다. 곧은 획과 만나는 끝은 그 획의 방향에 접선을 맞춰 매끈하게 잇는다.

설정값의 권장치는 문서 크기(도형 전체 대각선)에 비례해 자동으로 정해진다.

## 구조

```
src/
  geometry/   벡터·베지어 계산
  path/       경로 모델, SVG path 파서/직렬화, transform
  io/         SVG·AI 리더, SVG·EPS 라이터, 배치/스타일
  smooth/     곡선 변환(smooth.ts), 곡선 맞춤(fitCurve.ts), 품질 지표(metrics.ts)
  main.ts     UI
tests/        단위 테스트 + 실제 파일(fixtures) 기반 테스트
```
