import './style.css';
import { boxUnion, subpathsBox } from './geometry/bezier';
import { applyLayout, applyStyle, type LayoutOptions, type StyleOptions } from './io/layout';
import { parseFile } from './io/loadFile';
import { writeEps } from './io/epsWriter';
import { writeSvg } from './io/svgWriter';
import { formatNumber, serializeSvgPath } from './path/svgPath';
import type { Box, VectorDoc } from './path/types';
import { compareDocs } from './smooth/metrics';
import { roundSignificant, smoothDoc, suggestOptions, type SmoothOptions } from './smooth/smooth';
import { None, Some, type Option } from './utils/option';

type Loaded = { readonly name: string; readonly doc: VectorDoc; readonly suggested: SmoothOptions };
type View = { x: number; y: number; w: number; h: number };
type OptionKey = keyof SmoothOptions;

function byId<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) {
    throw new Error(`#${id} 요소가 없습니다`);
  }
  return found as T;
}

const ui = {
  drop: byId<HTMLLabelElement>('drop'),
  fileInput: byId<HTMLInputElement>('file-input'),
  fileName: byId('file-name'),
  fileHint: byId('file-hint'),
  resetOptions: byId<HTMLButtonElement>('reset-options'),
  layoutMode: byId<HTMLSelectElement>('layout-mode'),
  layoutMargin: byId<HTMLInputElement>('layout-margin'),
  layoutScale: byId<HTMLInputElement>('layout-scale'),
  styleMode: byId<HTMLSelectElement>('style-mode'),
  styleExtra: byId('style-extra'),
  styleColor: byId<HTMLInputElement>('style-color'),
  strokeWidthField: byId('stroke-width-field'),
  strokeWidth: byId<HTMLInputElement>('style-stroke-width'),
  outputSize: byId('output-size'),
  downloadSvg: byId<HTMLButtonElement>('download-svg'),
  downloadEps: byId<HTMLButtonElement>('download-eps'),
  statSegments: byId('stat-segments'),
  statDeviation: byId('stat-deviation'),
  statTime: byId('stat-time'),
  messages: byId<HTMLUListElement>('messages'),
  stage: byId('stage'),
  empty: byId('empty'),
  canvas: byId('canvas') as unknown as SVGSVGElement,
  showNodes: byId<HTMLInputElement>('show-nodes'),
  showFill: byId<HTMLInputElement>('show-fill'),
  zoomLabel: byId('zoom-label'),
  fitView: byId<HTMLButtonElement>('fit-view'),
};

function childInput(root: HTMLElement, selector: string): HTMLInputElement {
  const found = root.querySelector<HTMLInputElement>(selector);
  if (!found) {
    throw new Error(`${selector} 요소가 없습니다`);
  }
  return found;
}

const fields = [...document.querySelectorAll<HTMLElement>('.field[data-key]')].map((root) => ({
  key: root.dataset.key as OptionKey,
  scale: root.dataset.scale === 'log' ? ('log' as const) : ('linear' as const),
  min: Number(root.dataset.min ?? 0),
  max: Number(root.dataset.max ?? 1),
  range: childInput(root, 'input[type=range]'),
  number: childInput(root, 'input[type=number]'),
}));
type Field = (typeof fields)[number];

const state = {
  loaded: None as Option<Loaded>,
  result: None as Option<VectorDoc>,
  view: { x: 0, y: 0, w: 1, h: 1 } as View,
  fitWidth: 1,
  timer: 0,
  pan: None as Option<{ pointerId: number; startX: number; startY: number; view: View }>,
};

// ---------------------------------------------------------------------------
// 설정 슬라이더: 로그 눈금은 권장값의 0.1배~10배

const SLIDER_MAX = 1000;

function sliderToValue(f: Field, pos: number, suggested: SmoothOptions): number {
  if (f.scale === 'log') {
    return suggested[f.key] * Math.pow(10, (pos - SLIDER_MAX / 2) / (SLIDER_MAX / 2));
  }
  return f.min + ((f.max - f.min) * pos) / SLIDER_MAX;
}

function valueToSlider(f: Field, value: number, suggested: SmoothOptions): number {
  if (f.scale === 'log') {
    const center = suggested[f.key];
    if (value <= 0 || center <= 0) {
      return 0;
    }
    return SLIDER_MAX / 2 + (Math.log10(value / center) * SLIDER_MAX) / 2;
  }
  return ((value - f.min) / (f.max - f.min)) * SLIDER_MAX;
}

function setFieldValue(f: Field, value: number, suggested: SmoothOptions): void {
  f.number.value = String(f.scale === 'log' ? roundSignificant(value, 3) : Math.round(value));
  f.range.value = String(valueToSlider(f, value, suggested));
}

function readOptions(suggested: SmoothOptions): SmoothOptions {
  const read = (key: OptionKey): number => {
    const f = fields.find((x) => x.key === key);
    const v = f ? Number(f.number.value) : NaN;
    return Number.isFinite(v) && v > 0 ? v : suggested[key];
  };
  return {
    tolerance: read('tolerance'),
    cornerAngle: read('cornerAngle'),
    minFeature: read('minFeature'),
    minLineLength: read('minLineLength'),
  };
}

function applySuggested(suggested: SmoothOptions): void {
  for (const f of fields) {
    setFieldValue(f, suggested[f.key], suggested);
  }
}

for (const f of fields) {
  f.range.addEventListener('input', () => {
    if (state.loaded.none) {
      return;
    }
    const value = sliderToValue(f, Number(f.range.value), state.loaded.value.suggested);
    f.number.value = String(f.scale === 'log' ? roundSignificant(value, 3) : Math.round(value));
    scheduleProcess();
  });
  f.number.addEventListener('input', () => {
    if (state.loaded.none) {
      return;
    }
    f.range.value = String(valueToSlider(f, Number(f.number.value), state.loaded.value.suggested));
    scheduleProcess();
  });
}

ui.resetOptions.addEventListener('click', () => {
  if (state.loaded.some) {
    applySuggested(state.loaded.value.suggested);
    scheduleProcess();
  }
});

// ---------------------------------------------------------------------------
// 파일 열기

async function openFile(file: File): Promise<void> {
  const parsed = parseFile(file.name, await file.arrayBuffer());
  if (parsed.err) {
    showMessages([], [parsed.error]);
    return;
  }
  const doc = parsed.value;
  const suggested = suggestOptions(doc);
  state.loaded = Some({ name: file.name, doc, suggested });
  ui.fileName.textContent = file.name;
  ui.fileHint.textContent = `도형 ${doc.shapes.length}개 · 다른 파일을 열려면 클릭`;
  ui.empty.hidden = true;
  ui.canvas.removeAttribute('hidden');
  applySuggested(suggested);
  process();
  fitView();
}

ui.fileInput.addEventListener('change', () => {
  const file = ui.fileInput.files?.[0];
  if (file) {
    void openFile(file);
  }
  ui.fileInput.value = '';
});

// 창 어디에 놓아도 열리도록
window.addEventListener('dragover', (e) => {
  e.preventDefault();
  ui.drop.classList.add('dragging');
});
window.addEventListener('dragleave', (e) => {
  if (e.relatedTarget === null) {
    ui.drop.classList.remove('dragging');
  }
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  ui.drop.classList.remove('dragging');
  const file = e.dataTransfer?.files[0];
  if (file) {
    void openFile(file);
  }
});

// ---------------------------------------------------------------------------
// 변환과 미리보기

function scheduleProcess(): void {
  window.clearTimeout(state.timer);
  state.timer = window.setTimeout(process, 120);
}

function process(): void {
  if (state.loaded.none) {
    return;
  }
  const { doc, suggested } = state.loaded.value;
  const opts = readOptions(suggested);
  const t0 = performance.now();
  const result = smoothDoc(doc, opts);
  const elapsed = performance.now() - t0;
  const stats = compareDocs(doc, result, opts.tolerance);
  state.result = Some(result);

  const reduction = stats.segmentsBefore > 0 ? Math.round((1 - stats.segmentsAfter / stats.segmentsBefore) * 100) : 0;
  ui.statSegments.textContent = `${stats.segmentsBefore} → ${stats.segmentsAfter} (−${reduction}%)`;
  ui.statDeviation.textContent = formatNumber(stats.maxDeviation, 2);
  ui.statTime.textContent = `${Math.round(elapsed)}ms`;
  ui.downloadSvg.disabled = false;
  ui.downloadEps.disabled = false;
  showMessages(doc.warnings, []);
  renderCanvas(doc, result);
  updateOutputSize();
}

function nodesPath(doc: VectorDoc): string {
  const f = (n: number) => formatNumber(n, 3);
  return doc.shapes
    .flatMap((s) => s.subpaths.flatMap((sp) => [sp.start, ...sp.segments.map((seg) => seg.to)]))
    .map((p) => `M${f(p.x)} ${f(p.y)}h0`)
    .join('');
}

function layerPaths(doc: VectorDoc): string {
  return doc.shapes.map((s) => `<path d="${serializeSvgPath(s.subpaths, 3)}"/>`).join('');
}

/** 채워서 보기용: 단색 채움 출력과 같게 전체를 한 경로로 묶는다 */
function fillPath(doc: VectorDoc): string {
  return `<path d="${serializeSvgPath(doc.shapes.flatMap((s) => s.subpaths), 3)}"/>`;
}

function renderCanvas(original: VectorDoc, result: VectorDoc): void {
  const vb = original.viewBox;
  ui.canvas.innerHTML = [
    `<rect class="artboard" x="${vb.x}" y="${vb.y}" width="${vb.width}" height="${vb.height}" vector-effect="non-scaling-stroke"/>`,
    `<g class="fill fill-original">${fillPath(original)}</g>`,
    `<g class="fill fill-result">${fillPath(result)}</g>`,
    `<g class="layer-original">${layerPaths(original)}</g>`,
    `<g class="layer-result">${layerPaths(result)}</g>`,
    `<g class="nodes nodes-original"><path d="${nodesPath(original)}"/></g>`,
    `<g class="nodes nodes-result"><path d="${nodesPath(result)}"/></g>`,
  ].join('');
}

function showMessages(warnings: readonly string[], errors: readonly string[]): void {
  const items = [
    ...errors.map((text) => ({ text, cls: 'error' })),
    ...warnings.map((text) => ({ text, cls: '' })),
  ];
  ui.messages.replaceChildren(
    ...items.map(({ text, cls }) => {
      const li = document.createElement('li');
      li.textContent = text;
      li.className = cls;
      return li;
    }),
  );
}

// ---------------------------------------------------------------------------
// 확대/이동

function stageSize(): { width: number; height: number } {
  const r = ui.stage.getBoundingClientRect();
  return { width: Math.max(1, r.width), height: Math.max(1, r.height) };
}

function setView(v: View): void {
  state.view = v;
  ui.canvas.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
  ui.zoomLabel.textContent = `${Math.round((state.fitWidth / v.w) * 100)}%`;
}

function contentBox(doc: VectorDoc): Box {
  const box = boxUnion(doc.shapes.map((s) => subpathsBox(s.subpaths)));
  return box.width > 0 || box.height > 0 ? box : doc.viewBox;
}

function fitView(): void {
  if (state.loaded.none) {
    return;
  }
  const box = contentBox(state.loaded.value.doc);
  const { width, height } = stageSize();
  const pad = 0.06;
  const unitsPerPx = Math.max(box.width / width, box.height / height) * (1 + pad * 2) || 1;
  const w = width * unitsPerPx;
  const h = height * unitsPerPx;
  state.fitWidth = w;
  setView({ x: box.x + box.width / 2 - w / 2, y: box.y + box.height / 2 - h / 2, w, h });
}

ui.stage.addEventListener(
  'wheel',
  (e) => {
    if (state.loaded.none) {
      return;
    }
    e.preventDefault();
    const rect = ui.stage.getBoundingClientRect();
    const fx = (e.clientX - rect.left) / rect.width;
    const fy = (e.clientY - rect.top) / rect.height;
    const v = state.view;
    const factor = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    const w = Math.min(state.fitWidth * 20, Math.max(state.fitWidth / 2000, v.w * factor));
    const k = w / v.w;
    const px = v.x + fx * v.w;
    const py = v.y + fy * v.h;
    setView({ x: px - fx * w, y: py - fy * v.h * k, w, h: v.h * k });
  },
  { passive: false },
);

ui.stage.addEventListener('pointerdown', (e) => {
  if (state.loaded.none || e.button !== 0) {
    return;
  }
  ui.stage.setPointerCapture(e.pointerId);
  ui.stage.classList.add('panning');
  state.pan = Some({ pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, view: state.view });
});

ui.stage.addEventListener('pointermove', (e) => {
  if (state.pan.none || state.pan.value.pointerId !== e.pointerId) {
    return;
  }
  const { startX, startY, view } = state.pan.value;
  const unitsPerPx = view.w / stageSize().width;
  setView({ ...view, x: view.x - (e.clientX - startX) * unitsPerPx, y: view.y - (e.clientY - startY) * unitsPerPx });
});

const endPan = () => {
  state.pan = None;
  ui.stage.classList.remove('panning');
};
ui.stage.addEventListener('pointerup', endPan);
ui.stage.addEventListener('pointercancel', endPan);
ui.stage.addEventListener('dblclick', fitView);
ui.fitView.addEventListener('click', fitView);

// 창 크기가 바뀌면 화면 중심과 배율을 유지한 채 비율만 맞춘다
new ResizeObserver(() => {
  if (state.loaded.none) {
    return;
  }
  const v = state.view;
  const { width, height } = stageSize();
  const unitsPerPx = v.w / width;
  const h = height * unitsPerPx;
  setView({ ...v, y: v.y + v.h / 2 - h / 2, h });
}).observe(ui.stage);

for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
  btn.addEventListener('click', () => {
    ui.stage.dataset.view = btn.dataset.view;
    for (const other of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
      other.setAttribute('aria-checked', String(other === btn));
    }
  });
}
ui.showNodes.addEventListener('change', () => {
  ui.stage.dataset.nodes = ui.showNodes.checked ? 'on' : 'off';
});
ui.showFill.addEventListener('change', () => {
  ui.stage.dataset.fill = ui.showFill.checked ? 'on' : 'off';
});

// ---------------------------------------------------------------------------
// 출력

function layoutOptions(): LayoutOptions {
  const margin = Number(ui.layoutMargin.value);
  const scale = Number(ui.layoutScale.value);
  return {
    mode: ui.layoutMode.value === 'fit' ? 'fit' : 'artboard',
    margin: Number.isFinite(margin) && margin > 0 ? margin : 0,
    scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
  };
}

function styleOptions(): StyleOptions {
  const width = Number(ui.strokeWidth.value);
  const mode = ui.styleMode.value;
  return {
    mode: mode === 'fill' || mode === 'stroke' ? mode : 'original',
    color: ui.styleColor.value,
    strokeWidth: Number.isFinite(width) && width > 0 ? width : 1,
  };
}

function exportDoc(): Option<VectorDoc> {
  if (state.result.none) {
    return None;
  }
  return Some(applyStyle(applyLayout(state.result.value, layoutOptions()), styleOptions()));
}

function updateOutputSize(): void {
  const out = exportDoc();
  if (out.none) {
    ui.outputSize.textContent = '—';
    return;
  }
  const { width, height } = out.value.viewBox;
  const mm = (pt: number) => formatNumber((pt * 25.4) / 72, 1);
  ui.outputSize.textContent = `출력 크기 ${formatNumber(width, 1)} × ${formatNumber(height, 1)} pt (${mm(width)} × ${mm(height)} mm)`;
}

for (const input of [ui.layoutMode, ui.layoutMargin, ui.layoutScale, ui.styleColor, ui.strokeWidth]) {
  input.addEventListener('input', updateOutputSize);
}
ui.styleMode.addEventListener('change', () => {
  ui.styleExtra.hidden = ui.styleMode.value === 'original';
  ui.strokeWidthField.hidden = ui.styleMode.value !== 'stroke';
});

function baseName(): string {
  const name = state.loaded.some ? state.loaded.value.name : 'output';
  return name.replace(/\.[^.]+$/, '');
}

function download(content: string, fileName: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 저장 버튼에 잠깐 완료 표시를 띄웠다가 원래 글자로 되돌린다 */
function flashDone(button: HTMLButtonElement): void {
  const label = button.dataset.label ?? button.textContent ?? '';
  button.dataset.label = label;
  button.textContent = '✓ 저장됨';
  button.classList.add('done');
  window.clearTimeout(Number(button.dataset.timer ?? 0));
  button.dataset.timer = String(
    window.setTimeout(() => {
      button.textContent = label;
      button.classList.remove('done');
    }, 1400),
  );
}

ui.downloadSvg.addEventListener('click', () => {
  const out = exportDoc();
  if (out.some) {
    download(writeSvg(out.value), `${baseName()}-smooth.svg`, 'image/svg+xml');
    flashDone(ui.downloadSvg);
  }
});

ui.downloadEps.addEventListener('click', () => {
  const out = exportDoc();
  if (out.some) {
    download(writeEps(out.value, baseName()), `${baseName()}-smooth.eps`, 'application/postscript');
    flashDone(ui.downloadEps);
  }
});
