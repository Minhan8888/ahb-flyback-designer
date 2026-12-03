/**
 * AHB Flyback Engineering Workbench — Main Application Controller
 */

import {
  DESIGN_PRESETS,
  SWITCH_LIBRARY,
  RECTIFIER_LIBRARY,
  CORE_LIBRARY
} from './presets.js';

import {
  synthesizeDesign,
  solveOperatingPoint,
  sweepDeadTime21,
  sweepLoadEfficiency,
  computeZvsMatrix,
  evaluateAllPdos
} from './ahb-engine.js';

import { renderAhbSchematic } from './schematic.js';

import {
  drawDeadTimeSweepChart,
  drawDeadTimeZoomChart,
  drawSteadyStateWaveforms,
  drawLossBreakdownChart,
  drawEfficiencyCurves
} from './charts.js';

// ---------- Application State ----------
const state = {
  presetKey: 'pd65_gan',
  outputMode: 'multi',
  controlMode: 'variable_freq',
  vinMin: 370,
  vinNom: 390,
  vinMax: 420,
  opVin: 390,
  opLoadPct: 100,
  vo: 20,
  io: 3.25,
  pdos: [],
  activePdoIndex: 0,
  fsNom: 130,
  fsMin: 65,
  fsMax: 240,
  dMaxTarget: 0.42,
  lrLmRatio: 0.06,
  kRes: 0.92,
  zvsMarginI: 0.35,
  voRipplePct: 1.0,
  // Passive tank & transformer
  N: 7.33,
  Np: 22,
  Ns: 3,
  Lm_uH: 355,
  Lr_uH: 21.3,
  Cr_nF: 41.2,
  Co_uF: 200,
  coreId: 'eq25',
  rAcPri: 0.28,
  rAcSec: 0.012,
  esrCr: 0.025,
  esrCo: 0.018,
  cStray: 15,
  // Dead times
  td21_ns: 130,
  td12_ns: 46,
  // Devices (cloned so user can edit individual fields!)
  swTech: 'gan',
  swPresetId: 'gan_650v_150m',
  sw1: null,
  sw2: null,
  tjSwitch: 85,
  rectType: 'sr',
  rectPresetId: 'sr_100v_4m',
  rect: null,
  tjRect: 85,
  // UI state
  activeTab: 'tab-zvs',
  lastResult: null,
  lastDtSweep: null,
  lastEffCurves: null,
  lastZvsMatrix: null,
  lastPdoResults: null,
  waveformHoverFrac: null
};

const $ = (id) => document.getElementById(id);

function findSwitchPreset(id) {
  return [...SWITCH_LIBRARY.gan, ...SWITCH_LIBRARY.si].find(s => s.id === id) || SWITCH_LIBRARY.gan[0];
}

function findRectPreset(type, id) {
  const list = RECTIFIER_LIBRARY[type] || RECTIFIER_LIBRARY.diode;
  return list.find(r => r.id === id) || list[0];
}

function getActiveVoIo() {
  if (state.outputMode === 'multi' && state.pdos.length > 0) {
    const idx = Math.min(state.activePdoIndex, state.pdos.length - 1);
    const p = state.pdos[idx];
    return { vo: p.vo, ioMax: p.io, label: p.label || `${p.vo}V / ${p.io}A` };
  }
  return { vo: state.vo, ioMax: state.io, label: `${state.vo}V / ${state.io}A` };
}

function statusBadgeHtml(status, customLabel = null) {
  if (status === 'full') {
    return `<span class="badge badge-ok">● ${customLabel || 'FULL ZVS'}</span>`;
  }
  if (status === 'partial') {
    return `<span class="badge badge-warn">◐ ${customLabel || 'PARTIAL ZVS'}</span>`;
  }
  return `<span class="badge badge-err">▲ ${customLabel || 'HARD SWITCHING'}</span>`;
}

// ---------- Populate Static Dropdowns ----------
function populatePresetSelect() {
  const sel = $('preset-select');
  sel.innerHTML = '';
  for (const [key, p] of Object.entries(DESIGN_PRESETS)) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = p.name;
    sel.appendChild(opt);
  }
}

function populateCoreSelect() {
  const sel = $('select-core');
  sel.innerHTML = '';
  for (const c of CORE_LIBRARY) {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = `${c.name} (Ae=${c.ae}mm²)`;
    sel.appendChild(opt);
  }
}

function populateSwitchSelect() {
  const sel = $('select-sw-preset');
  const list = SWITCH_LIBRARY[state.swTech] || SWITCH_LIBRARY.gan;
  sel.innerHTML = '';
  for (const s of list) {
    const opt = document.createElement('option');
    opt.value = s.id;
    opt.textContent = s.name;
    sel.appendChild(opt);
  }
  sel.value = state.swPresetId;
}

function populateRectSelect() {
  const sel = $('select-rect-preset');
  const list = RECTIFIER_LIBRARY[state.rectType] || RECTIFIER_LIBRARY.diode;
  sel.innerHTML = '';
  for (const r of list) {
    const opt = document.createElement('option');
    opt.value = r.id;
    opt.textContent = r.name;
    sel.appendChild(opt);
  }
  sel.value = state.rectPresetId;
}

// ---------- Load Preset & Auto-Synthesize ----------
function loadPreset(key) {
  const p = DESIGN_PRESETS[key];
  if (!p) return;
  state.presetKey = key;
  state.outputMode = p.outputMode;
  state.controlMode = p.controlMode;
  state.vinMin = p.vinMin;
  state.vinNom = p.vinNom;
  state.vinMax = p.vinMax;
  state.opVin = p.vinNom;
  state.opLoadPct = 100;
  state.vo = p.vo;
  state.io = p.io;
  state.pdos = p.pdos.map(x => ({ ...x }));
  state.activePdoIndex = p.activePdoIndex ?? (p.pdos.length - 1);
  state.fsNom = p.fsNom;
  state.fsMin = p.fsMin;
  state.fsMax = p.fsMax;
  state.dMaxTarget = p.dMaxTarget;
  state.lrLmRatio = p.lrLmRatio;
  state.kRes = p.kRes;
  state.zvsMarginI = p.zvsMarginI;
  state.voRipplePct = p.voRipplePct;
  state.coreId = p.coreId;
  state.tjSwitch = p.tjSwitch;
  state.tjRect = p.tjRect;
  state.cStray = p.cStray;
  state.rAcPri = p.rAcPri;
  state.rAcSec = p.rAcSec;
  state.esrCr = p.esrCr;
  state.esrCo = p.esrCo;

  const swObj = findSwitchPreset(p.switchPresetId);
  state.swTech = swObj.tech;
  state.swPresetId = swObj.id;
  state.sw1 = { ...swObj };
  state.sw2 = { ...swObj };

  const rectObj = findRectPreset(p.rectifierType, p.rectifierPresetId);
  state.rectType = rectObj.type;
  state.rectPresetId = rectObj.id;
  state.rect = { ...rectObj };

  runAutoDesign();
}

function runAutoDesign() {
  const synth = synthesizeDesign(state);
  state.N = synth.N;
  state.Np = synth.Np;
  state.Ns = synth.Ns;
  state.Lm_uH = synth.Lm_uH;
  state.Lr_uH = synth.Lr_uH;
  state.Cr_nF = synth.Cr_nF;
  state.Co_uF = synth.Co_uF;
  state.td21_ns = synth.td21_ns;
  state.td12_ns = synth.td12_ns;

  syncUiFromState();
  recomputeAndRender();
}

// ---------- Sync State -> Sidebar Inputs ----------
function syncUiFromState() {
  $('preset-select').value = state.presetKey;

  // Segmented buttons
  document.querySelectorAll('[data-output-mode]').forEach(b => {
    b.classList.toggle('active', b.dataset.outputMode === state.outputMode);
  });
  document.querySelectorAll('[data-control-mode]').forEach(b => {
    b.classList.toggle('active', b.dataset.controlMode === state.controlMode);
  });
  document.querySelectorAll('[data-sw-tech]').forEach(b => {
    b.classList.toggle('active', b.dataset.swTech === state.swTech);
  });
  document.querySelectorAll('[data-rect-type]').forEach(b => {
    b.classList.toggle('active', b.dataset.rectType === state.rectType);
  });

  $('single-output-fields').style.display = state.outputMode === 'single' ? 'grid' : 'none';
  $('multi-output-fields').style.display = state.outputMode === 'multi' ? 'flex' : 'none';

  $('in-vin-min').value = state.vinMin;
  $('in-vin-nom').value = state.vinNom;
  $('in-vin-max').value = state.vinMax;
  $('in-vo').value = state.vo;
  $('in-io').value = state.io;

  $('in-fs-nom').value = state.fsNom;
  $('in-fs-min').value = state.fsMin;
  $('in-fs-max').value = state.fsMax;
  $('in-fs-min').disabled = state.controlMode === 'fixed_freq';
  $('in-fs-max').disabled = state.controlMode === 'fixed_freq';

  $('in-dmax').value = state.dMaxTarget;
  $('in-lrlm').value = state.lrLmRatio;
  $('in-zvs-margin').value = state.zvsMarginI;

  // Operating point Vin slider bounds
  const rVin = $('range-op-vin');
  rVin.min = state.vinMin;
  rVin.max = state.vinMax;
  state.opVin = Math.min(state.vinMax, Math.max(state.vinMin, state.opVin));
  rVin.value = state.opVin;
  $('val-op-vin').textContent = `${Math.round(state.opVin)} V`;

  $('range-op-load').value = state.opLoadPct;
  $('val-op-load').textContent = `${state.opLoadPct}%`;

  // Dead time sliders
  $('range-td21').value = state.td21_ns;
  $('val-td21').textContent = `${state.td21_ns} ns`;
  $('range-td12').value = state.td12_ns;
  $('val-td12').textContent = `${state.td12_ns} ns`;

  // Switch fields
  populateSwitchSelect();
  $('in-sw-rdson').value = +(state.sw1.rdsOn25 * 1000).toFixed(1);
  $('in-sw-cotr').value = state.sw1.coTr;
  $('in-sw-coer').value = state.sw1.coEr;
  $('in-sw-qg').value = state.sw1.qg;
  $('in-sw-tf').value = state.sw1.tf;
  $('in-sw-vsd').value = state.sw1.vsd;
  $('in-sw-qrr').value = state.sw1.qrr;
  $('in-sw-tj').value = state.tjSwitch;
  $('in-cstray').value = state.cStray;

  // Rectifier fields
  populateRectSelect();
  $('in-rect-cd').value = state.rect.cd;
  if (state.rect.type === 'sr') {
    $('wrap-rect-vf').style.display = 'none';
    $('wrap-rect-rdson').style.display = 'flex';
    $('in-rect-rdson').value = +(state.rect.rdsOn25 * 1000).toFixed(2);
  } else {
    $('wrap-rect-vf').style.display = 'flex';
    $('wrap-rect-rdson').style.display = 'none';
    $('in-rect-vf').value = state.rect.vf;
  }

  // Tank fields
  $('in-n').value = state.N;
  $('in-lm').value = state.Lm_uH;
  $('in-lr').value = state.Lr_uH;
  $('in-cr').value = state.Cr_nF;
  $('in-co').value = state.Co_uF;
  $('select-core').value = state.coreId;
  $('in-np').value = state.Np;
  $('in-rac-pri').value = state.rAcPri;
  $('in-rac-sec').value = state.rAcSec;
  $('in-esr-cr').value = state.esrCr;
  $('in-esr-co').value = state.esrCo;

  renderPdoEditor();
}

function renderPdoEditor() {
  const wrap = $('pdo-editor-list');
  wrap.innerHTML = '';
  state.pdos.forEach((pdo, idx) => {
    const row = document.createElement('div');
    row.className = `pdo-row ${idx === state.activePdoIndex ? 'active' : ''}`;
    row.innerHTML = `
      <input type="radio" name="active-pdo" ${idx === state.activePdoIndex ? 'checked' : ''} aria-label="選擇 PDO ${idx + 1}" />
      <input type="number" class="pdo-vo" value="${pdo.vo}" step="0.5" min="3.3" max="60" title="輸出電壓 Vo (V)" />
      <input type="number" class="pdo-io" value="${pdo.io}" step="0.25" min="0.2" max="20" title="額定電流 Io (A)" />
      <button type="button" class="pdo-del-btn" title="刪除此組 PDO" ${state.pdos.length <= 1 ? 'disabled' : ''}>×</button>
    `;
    row.addEventListener('click', (e) => {
      if (e.target.classList.contains('pdo-del-btn')) return;
      state.activePdoIndex = idx;
      renderPdoEditor();
      recomputeAndRender();
    });
    row.querySelector('.pdo-vo').addEventListener('change', (e) => {
      const v = Math.max(3.3, Math.min(80, parseFloat(e.target.value) || 5));
      state.pdos[idx].vo = v;
      state.pdos[idx].label = `${v}V / ${state.pdos[idx].io}A`;
      recomputeAndRender();
    });
    row.querySelector('.pdo-io').addEventListener('change', (e) => {
      const iVal = Math.max(0.2, Math.min(30, parseFloat(e.target.value) || 1));
      state.pdos[idx].io = iVal;
      state.pdos[idx].label = `${state.pdos[idx].vo}V / ${iVal}A`;
      recomputeAndRender();
    });
    row.querySelector('.pdo-del-btn').addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.pdos.length <= 1) return;
      state.pdos.splice(idx, 1);
      state.activePdoIndex = Math.min(state.activePdoIndex, state.pdos.length - 1);
      renderPdoEditor();
      recomputeAndRender();
    });
    wrap.appendChild(row);
  });
}

// ---------- Core Recomputation & Rendering ----------
function recomputeAndRender() {
  const { vo, ioMax, label } = getActiveVoIo();
  const io = Math.max(0.05, ioMax * (state.opLoadPct / 100));

  const res = solveOperatingPoint(state, {
    vin: state.opVin,
    vo,
    io,
    includeWaveforms: true
  });
  state.lastResult = res;

  // Compute secondary sweeps
  state.lastDtSweep = sweepDeadTime21(state, res);
  state.lastZvsMatrix = computeZvsMatrix(state, vo, ioMax);
  state.lastEffCurves = sweepLoadEfficiency(state, vo, ioMax);
  state.lastPdoResults = state.outputMode === 'multi' ? evaluateAllPdos(state, state.opVin) : [];

  // Operating point badge
  $('op-active-badge').textContent = `工況: ${label} × ${state.opLoadPct}% (${(vo * io).toFixed(1)} W) @ ${Math.round(state.opVin)}V`;

  // Schematic
  renderAhbSchematic($('schematic-container'), state, res, focusSidebarSection);

  // Quick notes in sidebar
  const tdMinStr = res.zvs.s1.tdMin !== null ? `${Math.round(res.zvs.s1.tdMin * 1e9)} ns` : '無法達成';
  const tdMaxStr = res.zvs.s1.tdMax !== null ? `${Math.round(res.zvs.s1.tdMax * 1e9)} ns` : '—';
  const tdRecStr = res.zvs.s1.tdRecommended !== null ? `${Math.round(res.zvs.s1.tdRecommended * 1e9)} ns` : '—';
  $('dt-quick-summary').innerHTML = `
    <strong>S1 安全 ZVS 窗：</strong> [${tdMinStr} ~ ${tdMaxStr}]<br/>
    <strong>建議 td21：</strong> <span class="mono">${tdRecStr}</span> ｜
    <strong>死區導通損耗：</strong> <span class="mono">${res.losses.pDtTotal.toFixed(2)} W</span>
  `;

  $('cd-reflect-note').innerHTML = `
    <strong>反射至一次側電容 Cd / N²：</strong>
    <span class="mono">${state.rect.cd} pF / ${state.N.toFixed(2)}² = <strong>${res.capacitances.cdReflected_pF.toFixed(1)} pF</strong></span>
    （佔總 ZVS 節點電容 <span class="mono">${res.capacitances.cdSharePct.toFixed(1)}%</span>）
  `;

  // KPI Strip
  $('kpi-eff').textContent = `${res.losses.efficiency.toFixed(2)}%`;
  $('kpi-loss').textContent = `Ploss = ${res.losses.pLossTotal.toFixed(2)} W (Pin ${res.losses.pIn.toFixed(1)} W)`;

  $('kpi-s1-badge').innerHTML = statusBadgeHtml(res.zvs.s1.zvsStatus);
  $('kpi-s1-sub').textContent = res.zvs.s1.zvsStatus === 'full'
    ? `Vds1_on = 0 V · 裕度 ${res.zvs.s1EnergyMarginRatio.toFixed(2)}×`
    : `Vds1_on = ${res.zvs.s1.vDs1On.toFixed(0)} V · SwOn ${res.losses.pS1On.toFixed(2)} W`;

  $('kpi-s2-badge').innerHTML = statusBadgeHtml(res.zvs.s2.zvsStatus);
  $('kpi-s2-sub').textContent = res.zvs.s2.zvsStatus === 'full'
    ? `Vds2_on = 0 V · td12_min ${res.zvs.s2.tdMin ? Math.round(res.zvs.s2.tdMin * 1e9) : '--'} ns`
    : `Vds2_on = ${res.zvs.s2.vDs2On.toFixed(0)} V · SwOn ${res.losses.pS2On.toFixed(2)} W`;

  $('kpi-fs').textContent = `${res.timing.fs_kHz.toFixed(1)} kHz`;
  $('kpi-duty').textContent = `D = ${(res.timing.D * 100).toFixed(1)}% · fr = ${res.timing.fr_kHz.toFixed(1)} kHz`;

  // Render tables & active tab charts
  renderZvsTabDetails(res);
  renderWaveformMetricsTable(res);
  renderLossTabDetails(res);
  renderBomAndMagneticsTables(res);
  renderVisibleTabCharts();
}

function renderVisibleTabCharts() {
  const res = state.lastResult;
  if (!res) return;

  if (state.activeTab === 'tab-zvs') {
    drawDeadTimeSweepChart($('canvas-dt-sweep'), state.lastDtSweep, state.td21_ns, res.opPoint.vin);
    drawDeadTimeZoomChart($('canvas-dt-zoom'), res, state);
  } else if (state.activeTab === 'tab-waveforms') {
    drawSteadyStateWaveforms($('canvas-waveforms'), res, state.waveformHoverFrac);
  } else if (state.activeTab === 'tab-losses') {
    drawLossBreakdownChart($('canvas-loss-bars'), res.losses);
    drawEfficiencyCurves($('canvas-eff-curves'), state.lastEffCurves);
  }
}

function renderZvsTabDetails(res) {
  const cap = res.capacitances;
  const tot = Math.max(1e-6, cap.cTotal_pF);
  const segs = [
    { name: 'Cds1', val: cap.cds1_pF, color: '#1D4ED8' },
    { name: 'Cds2', val: cap.cds2_pF, color: '#3B82F6' },
    { name: 'Cd/N²', val: cap.cdReflected_pF, color: '#0D9488' },
    { name: 'Cstray', val: cap.cStray_pF, color: '#94A3B8' }
  ];

  $('cap-bar-container').innerHTML = segs.map(s =>
    `<div class="cap-seg" style="width:${(s.val / tot) * 100}%; background:${s.color};" title="${s.name}: ${s.val.toFixed(1)} pF"></div>`
  ).join('');

  $('cap-legend-container').innerHTML = segs.map(s =>
    `<span><i class="cap-dot" style="background:${s.color};"></i>${s.name}: ${s.val.toFixed(1)}pF (${((s.val / tot) * 100).toFixed(0)}%)</span>`
  ).join('');

  const s1 = res.zvs.s1;
  const s2 = res.zvs.s2;
  $('table-zvs-budget').innerHTML = `
    <thead>
      <tr><th>ZVS 關鍵指標</th><th class="num">計算值</th><th class="num">備註 / 門檻</th></tr>
    </thead>
    <tbody>
      <tr><td>總等效節點電容 Ceq (tr)</td><td class="num">${cap.cTotal_pF.toFixed(1)} pF</td><td class="num">含 Cd/N²=${cap.cdReflected_pF.toFixed(1)} pF</td></tr>
      <tr><td>S1 ZVS 所需最小負向電流</td><td class="num">${res.zvs.iZvs1MinReq.toFixed(2)} A</td><td class="num">實際 |iLr|=${res.zvs.iZvs1Actual.toFixed(2)} A</td></tr>
      <tr><td>S1 電感可用儲能 vs 需求</td><td class="num">${res.zvs.s1EnergyAvail_uJ.toFixed(1)} µJ</td><td class="num">需求 ${res.zvs.s1EnergyReq_uJ.toFixed(1)} µJ (${res.zvs.s1EnergyMarginRatio.toFixed(2)}×)</td></tr>
      <tr><td>S1 安全死區窗 [td21_min, max]</td><td class="num">${s1.tdMin !== null ? Math.round(s1.tdMin * 1e9) : '--'} ~ ${s1.tdMax !== null ? Math.round(s1.tdMax * 1e9) : '∞'} ns</td><td class="num">目前 ${state.td21_ns} ns</td></tr>
      <tr><td>S2 安全死區窗 [td12_min, max]</td><td class="num">${s2.tdMin !== null ? Math.round(s2.tdMin * 1e9) : '--'} ~ ${s2.tdMax !== null ? Math.round(s2.tdMax * 1e9) : '∞'} ns</td><td class="num">目前 ${state.td12_ns} ns</td></tr>
      <tr><td>Dead-Time 體二極體/3Q 總損耗</td><td class="num">${res.losses.pDtTotal.toFixed(3)} W</td><td class="num">Vsd = ${state.sw1.vsd.toFixed(1)} V</td></tr>
    </tbody>
  `;

  // Engineering diagnostic advice
  const advices = [];
  if (s1.zvsStatus === 'full') {
    advices.push({
      level: 'ok',
      tag: 'S1 ZVS',
      text: `高側開關 S1 在目前工況已達成完整零電壓切換（Vds1_on = 0V）。安全死區窗為 ${Math.round(s1.tdMin * 1e9)}–${s1.tdMax ? Math.round(s1.tdMax * 1e9) : '∞'} ns。`
    });
  } else if (s1.lostZvsByOvershoot) {
    advices.push({
      level: 'err',
      tag: 'td21 過長',
      text: `Dead Time td21 (${state.td21_ns} ns) 超過上限 ${Math.round(s1.tdMax * 1e9)} ns！負向電流已歸零並造成 Vsw 反彈下降，使 S1 喪失 ZVS（殘留 ${s1.vDs1On.toFixed(0)}V）。請將 td21 縮短至 ${Math.round(s1.tdRecommended * 1e9)} ns 附近。`
    });
  } else if (s1.reachedZvsEver && s1.tdMin !== null) {
    advices.push({
      level: 'warn',
      tag: 'td21 過短',
      text: `電感能量足以達成 S1 ZVS，但目前 td21 (${state.td21_ns} ns) 短於最小轉態時間 ${Math.round(s1.tdMin * 1e9)} ns，導致殘留電壓 ${s1.vDs1On.toFixed(0)}V 與 ${res.losses.pS1On.toFixed(2)}W 開通損耗。建議調增 td21 至 ${Math.round(s1.tdRecommended * 1e9)} ns。`
    });
  } else {
    advices.push({
      level: 'err',
      tag: '能量不足',
      text: `S1 負向激磁電流不足（實際 ${res.zvs.iZvs1Actual.toFixed(2)}A < 需求 ${res.zvs.iZvs1MinReq.toFixed(2)}A），Vsw 最高僅升至 ${s1.vSwPeakEver.toFixed(0)}V（目標 ${res.opPoint.vin}V）。建議：適度降低 Lm 以增加 ΔiLm、或調低工作頻率 fs、或選用較低 Cds/Cd 元件。`
    });
  }

  if (res.zvs.secClampedDuringTd21) {
    advices.push({
      level: 'warn',
      tag: '非 ZCS',
      text: `S2 關斷時二次側整流電流尚未歸零！變壓器仍被鉗位，導致 td21 期間僅能依靠漏感 Lr 進行 ZVS 換向（且二極體有反向恢復風險）。建議減小 Cr 或微調 Lr 使諧振頻率 fr 略高於目前值。`
    });
  }

  if (state.sw1.tech === 'gan' && res.losses.pDtTotal > 0.35) {
    advices.push({
      level: 'warn',
      tag: 'GaN 3Q',
      text: `GaN HEMT 第三象限反向導通壓降較高（Vsd ≈ ${state.sw1.vsd}V），目前 Dead-Time 導通損耗達 ${res.losses.pDtTotal.toFixed(2)}W。建議將 td21 / td12 緊貼 td_min + 15~20ns 以顯著降低死區損耗。`
    });
  }

  if (cap.cdSharePct > 20) {
    advices.push({
      level: 'warn',
      tag: 'Cd 影響',
      text: `二次側寄生電容反射值 Cd/N² = ${cap.cdReflected_pF.toFixed(1)} pF 佔總 ZVS 節點電容 ${cap.cdSharePct.toFixed(1)}%，對死區時間與 ZVS 能量影響顯著，建議評估低 Coss SR MOSFET 或提高匝比 N。`
    });
  }

  if (res.magnetics.saturated) {
    advices.push({
      level: 'err',
      tag: '磁芯飽和',
      text: `變壓器峰值磁通密度 Bpeak = ${res.magnetics.bPeak_T.toFixed(3)} T 已逼近磁芯飽和上限 (${res.magnetics.bSat_T} T)！請增加一次側匝數 Np 或選用更大截面積 Ae 之磁芯。`
    });
  }

  $('zvs-advice-list').innerHTML = advices.map(a => `
    <div class="advice-item ${a.level}">
      <span class="advice-tag">${a.tag}</span>
      <span>${a.text}</span>
    </div>
  `).join('');

  // Line x Load ZVS Heatmap Matrix
  const mat = state.lastZvsMatrix;
  let html = `<thead><tr><th>Vin \\ Load</th>${mat.loadPcts.map(p => `<th>${p}%</th>`).join('')}</tr></thead><tbody>`;
  for (const row of mat.rows) {
    html += `<tr><th>${row.vin} V</th>`;
    for (const c of row.cells) {
      const cls = c.s1Status === 'full' ? 'zvs-cell-full' : c.s1Status === 'partial' ? 'zvs-cell-partial' : 'zvs-cell-hard';
      const lbl = c.s1Status === 'full' ? 'ZVS OK' : c.s1Status === 'partial' ? `PART (${Math.round(c.vDs1On)}V)` : `HARD (${Math.round(c.vDs1On)}V)`;
      html += `<td class="${cls}"><strong>${lbl}</strong><span class="zvs-cell-sub">${c.fs_kHz.toFixed(0)}kHz · ${c.eff.toFixed(1)}%</span></td>`;
    }
    html += '</tr>';
  }
  html += '</tbody>';
  $('table-zvs-matrix').innerHTML = html;
}

function renderWaveformMetricsTable(res) {
  const c = res.currents;
  const v = res.voltages;
  const t = res.timing;
  $('table-waveform-metrics').innerHTML = `
    <thead>
      <tr>
        <th>量測項目</th><th class="num">數值</th>
        <th>量測項目</th><th class="num">數值</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td>一次側總電流 Ipri_rms</td><td class="num">${c.iPriRms.toFixed(2)} A</td>
        <td>S1 / S2 有效電流 (Is1 / Is2)</td><td class="num">${c.iS1Rms.toFixed(2)} / ${c.iS2Rms.toFixed(2)} A</td>
      </tr>
      <tr>
        <td>激磁電流峰值 Im_max / 負向 Im_min</td><td class="num">+${c.iLmMax.toFixed(2)} / ${c.iLmMin.toFixed(2)} A</td>
        <td>二次側電流 Isec_pk / Isec_rms</td><td class="num">${c.iSecPk.toFixed(2)} / ${c.iSecRms.toFixed(2)} A</td>
      </tr>
      <tr>
        <td>諧振電容電壓 VCr_avg (漣波 ΔVCr)</td><td class="num">${v.vCrAvg.toFixed(1)} V (${v.vCrRipplePP.toFixed(1)} Vpp)</td>
        <td>二次側整流反向耐壓 VD_max</td><td class="num">${v.vDiodeMax.toFixed(1)} V</td>
      </tr>
      <tr>
        <td>S1 導通時間 ton1 / S2 導通時間 ton2</td><td class="num">${t.ton1_us.toFixed(2)} / ${t.ton2_us.toFixed(2)} µs</td>
        <td>二次側整流狀態 (ZCS)</td><td class="num">${t.secReachedZcs ? '達成 ZCS 軟關斷' : '未歸零 (硬關斷)'}</td>
      </tr>
    </tbody>
  `;
}

function renderLossTabDetails(res) {
  $('loss-total-caption').textContent = `總損耗: ${res.losses.pLossTotal.toFixed(2)} W ｜ 輸出: ${res.opPoint.pOut.toFixed(1)} W ｜ 效率: ${res.losses.efficiency.toFixed(2)}%`;

  const pdoBlock = $('pdo-summary-block');
  if (state.outputMode === 'multi' && state.lastPdoResults.length > 0) {
    pdoBlock.style.display = 'flex';
    let html = `
      <thead>
        <tr>
          <th>PDO 組態</th>
          <th class="num">Po (W)</th>
          <th class="num">fs (kHz)</th>
          <th class="num">D (%)</th>
          <th class="num">VCr (V)</th>
          <th class="num">Ipri_rms</th>
          <th>S1 ZVS</th>
          <th>二次 ZCS</th>
          <th class="num">總損耗</th>
          <th class="num">效率 η</th>
        </tr>
      </thead><tbody>`;
    state.lastPdoResults.forEach(p => {
      const isActive = p.idx === state.activePdoIndex;
      html += `
        <tr class="clickable-row ${isActive ? 'active-row' : ''}" data-pdo-idx="${p.idx}">
          <td><strong>${p.label}</strong></td>
          <td class="num">${p.pOut.toFixed(1)}</td>
          <td class="num">${p.fs_kHz.toFixed(1)}</td>
          <td class="num">${(p.D * 100).toFixed(1)}%</td>
          <td class="num">${p.vCrAvg.toFixed(0)}</td>
          <td class="num">${p.iPriRms.toFixed(2)} A</td>
          <td>${statusBadgeHtml(p.s1Zvs)}</td>
          <td>${p.secZcs ? '<span class="badge badge-ok">ZCS</span>' : '<span class="badge badge-warn">NON-ZCS</span>'}</td>
          <td class="num">${p.pLoss.toFixed(2)} W</td>
          <td class="num"><strong>${p.efficiency.toFixed(2)}%</strong></td>
        </tr>`;
    });
    html += '</tbody>';
    const tbl = $('table-pdo-summary');
    tbl.innerHTML = html;
    tbl.querySelectorAll('tr[data-pdo-idx]').forEach(tr => {
      tr.addEventListener('click', () => {
        state.activePdoIndex = parseInt(tr.dataset.pdoIdx, 10);
        renderPdoEditor();
        recomputeAndRender();
      });
    });
  } else {
    pdoBlock.style.display = 'none';
  }
}

function renderBomAndMagneticsTables(res) {
  const c = res.currents;
  const v = res.voltages;
  const rows = [
    ['高側開關 S1', state.sw1.name, `Vds ≥ ${(state.vinMax * 1.25).toFixed(0)} V`, `Irms=${c.iS1Rms.toFixed(2)}A, Ipk=${c.iPriPk.toFixed(2)}A`, `${(res.losses.pS1On + res.losses.pS1Off + res.losses.pS1Cond + res.losses.pDt1).toFixed(2)} W`],
    ['低側開關 S2', state.sw2.name, `Vds ≥ ${(state.vinMax * 1.25).toFixed(0)} V`, `Irms=${c.iS2Rms.toFixed(2)}A, Ioff=${Math.abs(c.iS2Off).toFixed(2)}A`, `${(res.losses.pS2On + res.losses.pS2Off + res.losses.pS2Cond + res.losses.pDt2).toFixed(2)} W`],
    ['變壓器激磁電感 Lm', `${state.Lm_uH.toFixed(0)} µH (N = ${state.N.toFixed(2)}:1)`, `Np=${state.Np}T / Ns=${res.magnetics.Ns}T`, `Ipk=${c.iLmMax.toFixed(2)}A, ΔI=${(c.iLmMax - c.iLmMin).toFixed(2)}A`, `${res.losses.pXfrmTotal.toFixed(2)} W`],
    ['諧振／漏感 Lr', `${state.Lr_uH.toFixed(1)} µH (${((state.Lr_uH / state.Lm_uH) * 100).toFixed(1)}% Lm)`, `fr = ${res.timing.fr_kHz.toFixed(1)} kHz`, `Irms=${c.iPriRms.toFixed(2)}A`, '計入變壓器'],
    ['諧振電容 Cr', `${state.Cr_nF.toFixed(1)} nF (低損耗 C0G / Film)`, `Vpk=${v.vCrMax.toFixed(0)} V (建議 ≥${Math.ceil(v.vCrMax * 1.4 / 50) * 50}V)`, `Irms=${c.iPriRms.toFixed(2)}A, ΔV=${v.vCrRipplePP.toFixed(1)}Vpp`, `${res.losses.pCrEsr.toFixed(3)} W`],
    ['二次側整流 D / SR', state.rect.name, `VD_max=${v.vDiodeMax.toFixed(0)} V (建議 ≥${Math.ceil(v.vDiodeMax * 1.35 / 10) * 10}V)`, `Irms=${c.iSecRms.toFixed(2)}A, Ipk=${c.iSecPk.toFixed(2)}A, Cd=${state.rect.cd}pF`, `${res.losses.pRectTotal.toFixed(2)} W`],
    ['輸出電容 Co', `${state.Co_uF.toFixed(0)} µF (ESR=${(state.esrCo * 1000).toFixed(0)}mΩ)`, `Vo=${res.opPoint.vo.toFixed(1)} V`, `Ico_rms=${c.iCoRms.toFixed(2)}A, 漣波≈${v.vOutRipplePP_mV.toFixed(0)}mVpp`, `${res.losses.pCoEsr.toFixed(3)} W`]
  ];

  $('table-bom-stress').innerHTML = `
    <thead>
      <tr>
        <th>元件</th><th>設計值 / 選型</th><th>耐壓 / 規格要求</th><th>電流 / 漣波應力</th><th class="num">預估損耗</th>
      </tr>
    </thead>
    <tbody>
      ${rows.map(r => `<tr><td><strong>${r[0]}</strong></td><td class="mono">${r[1]}</td><td class="mono">${r[2]}</td><td class="mono">${r[3]}</td><td class="num">${r[4]}</td></tr>`).join('')}
    </tbody>
  `;

  const m = res.magnetics;
  $('table-magnetics').innerHTML = `
    <thead>
      <tr>
        <th>磁芯型號</th><th class="num">Np / Ns</th><th class="num">峰值磁密 Bpeak</th><th class="num">擺幅 ΔB</th><th class="num">估算氣隙 lg</th><th class="num">銅損 / 鐵損</th><th>狀態</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>${m.coreName}</strong></td>
        <td class="num">${m.Np} / ${m.Ns}</td>
        <td class="num">${m.bPeak_T.toFixed(3)} T</td>
        <td class="num">${m.deltaB_T.toFixed(3)} T</td>
        <td class="num">${m.airGap_mm.toFixed(2)} mm</td>
        <td class="num">${res.losses.pXfrmCu.toFixed(2)} / ${res.losses.pXfrmCore.toFixed(2)} W</td>
        <td>${m.saturated ? '<span class="badge badge-err">接近飽和</span>' : '<span class="badge badge-ok">安全餘裕</span>'}</td>
      </tr>
    </tbody>
  `;
}

// ---------- Schematic Click-to-Focus ----------
function focusSidebarSection(secId) {
  const el = $(secId);
  if (!el) return;
  el.open = true;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.add('highlight-flash');
  setTimeout(() => el.classList.remove('highlight-flash'), 900);
}

// ---------- Export JSON / CSV / Print ----------
function exportJson() {
  const payload = {
    tool: 'AHB Flyback Designer',
    version: '1.0',
    exportedAt: new Date().toISOString(),
    config: {
      outputMode: state.outputMode,
      controlMode: state.controlMode,
      vinMin: state.vinMin, vinNom: state.vinNom, vinMax: state.vinMax,
      vo: state.vo, io: state.io, pdos: state.pdos,
      fsNom: state.fsNom, fsMin: state.fsMin, fsMax: state.fsMax,
      dMaxTarget: state.dMaxTarget, lrLmRatio: state.lrLmRatio, zvsMarginI: state.zvsMarginI,
      N: state.N, Np: state.Np, Ns: state.Ns,
      Lm_uH: state.Lm_uH, Lr_uH: state.Lr_uH, Cr_nF: state.Cr_nF, Co_uF: state.Co_uF,
      coreId: state.coreId, rAcPri: state.rAcPri, rAcSec: state.rAcSec,
      esrCr: state.esrCr, esrCo: state.esrCo, cStray: state.cStray,
      td21_ns: state.td21_ns, td12_ns: state.td12_ns,
      swTech: state.swTech, swPresetId: state.swPresetId, sw1: state.sw1, sw2: state.sw2, tjSwitch: state.tjSwitch,
      rectType: state.rectType, rectPresetId: state.rectPresetId, rect: state.rect, tjRect: state.tjRect
    }
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ahb-design-${Math.round(state.lastResult.opPoint.pOut)}W.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function importJsonFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      const cfg = parsed.config || parsed;
      Object.assign(state, cfg);
      state.opVin = state.vinNom;
      syncUiFromState();
      recomputeAndRender();
    } catch (err) {
      alert('JSON 格式解析失敗，請確認檔案為本工具匯出之設定檔。');
    }
  };
  reader.readAsText(file);
}

function exportCsvBom() {
  const res = state.lastResult;
  if (!res) return;
  const lines = [
    ['Item', 'Parameter', 'Value', 'Unit'],
    ['Operating Point', 'Vin', res.opPoint.vin.toFixed(1), 'V'],
    ['Operating Point', 'Vo', res.opPoint.vo.toFixed(2), 'V'],
    ['Operating Point', 'Io', res.opPoint.io.toFixed(2), 'A'],
    ['Operating Point', 'fs', res.timing.fs_kHz.toFixed(2), 'kHz'],
    ['Operating Point', 'Duty D', (res.timing.D * 100).toFixed(2), '%'],
    ['Transformer', 'Turns Ratio N', state.N.toFixed(2), ':1'],
    ['Transformer', 'Np / Ns', `${state.Np} / ${res.magnetics.Ns}`, 'turns'],
    ['Transformer', 'Lm', state.Lm_uH.toFixed(1), 'uH'],
    ['Transformer', 'Lr (Leakage/Resonant)', state.Lr_uH.toFixed(2), 'uH'],
    ['Transformer', 'Bpeak', res.magnetics.bPeak_T.toFixed(3), 'T'],
    ['Transformer', 'Air Gap lg', res.magnetics.airGap_mm.toFixed(2), 'mm'],
    ['Resonant Tank', 'Cr', state.Cr_nF.toFixed(1), 'nF'],
    ['Resonant Tank', 'VCr_max', res.voltages.vCrMax.toFixed(1), 'V'],
    ['Resonant Tank', 'Ipri_rms', res.currents.iPriRms.toFixed(2), 'A'],
    ['Output', 'Co', state.Co_uF.toFixed(0), 'uF'],
    ['Output', 'VD_max', res.voltages.vDiodeMax.toFixed(1), 'V'],
    ['Dead Time', 'td21 (S2->S1)', state.td21_ns, 'ns'],
    ['Dead Time', 'td12 (S1->S2)', state.td12_ns, 'ns'],
    ['ZVS', 'Ctotal (incl. Cd/N^2)', res.capacitances.cTotal_pF.toFixed(1), 'pF'],
    ['ZVS', 'S1 Status', res.zvs.s1.zvsStatus, ''],
    ['ZVS', 'S2 Status', res.zvs.s2.zvsStatus, ''],
    ['Loss', 'Switching Loss (S1+S2)', res.losses.pSwTotal.toFixed(3), 'W'],
    ['Loss', 'Conduction Loss (S1+S2)', res.losses.pCondTotal.toFixed(3), 'W'],
    ['Loss', 'Dead-Time Loss (S1+S2)', res.losses.pDtTotal.toFixed(3), 'W'],
    ['Loss', 'Gate Drive Loss', res.losses.pGatePri.toFixed(3), 'W'],
    ['Loss', 'Secondary Rectifier Loss', res.losses.pRectTotal.toFixed(3), 'W'],
    ['Loss', 'Transformer Cu + Core', res.losses.pXfrmTotal.toFixed(3), 'W'],
    ['Loss', 'Total Loss', res.losses.pLossTotal.toFixed(3), 'W'],
    ['Performance', 'Efficiency', res.losses.efficiency.toFixed(2), '%']
  ];
  const csv = '\uFEFF' + lines.map(r => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ahb-spec-${Math.round(res.opPoint.pOut)}W.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- Wire Up Event Listeners ----------
function bindEvents() {
  $('preset-select').addEventListener('change', (e) => loadPreset(e.target.value));
  $('btn-auto-design').addEventListener('click', runAutoDesign);
  $('btn-export-json').addEventListener('click', exportJson);
  $('btn-import-json').addEventListener('click', () => $('file-import-json').click());
  $('file-import-json').addEventListener('change', (e) => {
    if (e.target.files && e.target.files[0]) {
      importJsonFile(e.target.files[0]);
      e.target.value = '';
    }
  });
  $('btn-print-report').addEventListener('click', () => window.print());
  $('btn-export-csv').addEventListener('click', exportCsvBom);

  // Mode toggles
  document.querySelectorAll('[data-output-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.outputMode = btn.dataset.outputMode;
      syncUiFromState();
      recomputeAndRender();
    });
  });
  document.querySelectorAll('[data-control-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.controlMode = btn.dataset.controlMode;
      syncUiFromState();
      recomputeAndRender();
    });
  });

  // Add PDO button
  $('btn-add-pdo').addEventListener('click', () => {
    const last = state.pdos[state.pdos.length - 1] || { vo: 20, io: 3 };
    const nextVo = Math.min(48, last.vo + 5);
    state.pdos.push({ label: `${nextVo}V / ${last.io}A`, vo: nextVo, io: last.io });
    state.activePdoIndex = state.pdos.length - 1;
    renderPdoEditor();
    recomputeAndRender();
  });

  // Switch technology toggle & preset select
  document.querySelectorAll('[data-sw-tech]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.swTech = btn.dataset.swTech;
      const first = SWITCH_LIBRARY[state.swTech][0];
      state.swPresetId = first.id;
      state.sw1 = { ...first };
      state.sw2 = { ...first };
      syncUiFromState();
      recomputeAndRender();
    });
  });

  $('select-sw-preset').addEventListener('change', (e) => {
    const sw = findSwitchPreset(e.target.value);
    state.swPresetId = sw.id;
    state.sw1 = { ...sw };
    state.sw2 = { ...sw };
    syncUiFromState();
    recomputeAndRender();
  });

  // Rectifier type toggle & preset select
  document.querySelectorAll('[data-rect-type]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.rectType = btn.dataset.rectType;
      const first = RECTIFIER_LIBRARY[state.rectType][0];
      state.rectPresetId = first.id;
      state.rect = { ...first };
      syncUiFromState();
      recomputeAndRender();
    });
  });

  $('select-rect-preset').addEventListener('change', (e) => {
    const r = findRectPreset(state.rectType, e.target.value);
    state.rectPresetId = r.id;
    state.rect = { ...r };
    syncUiFromState();
    recomputeAndRender();
  });

  // Numeric spec & passive input bindings
  const bindNum = (id, setter, min, max) => {
    $(id).addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (Number.isFinite(val)) {
        setter(Math.min(max, Math.max(min, val)));
        recomputeAndRender();
      }
    });
  };

  bindNum('in-vin-min', v => { state.vinMin = v; if (state.vinMin >= state.vinMax) state.vinMax = state.vinMin + 10; syncOpVinSlider(); }, 40, 580);
  bindNum('in-vin-nom', v => { state.vinNom = v; state.opVin = v; syncOpVinSlider(); }, 40, 600);
  bindNum('in-vin-max', v => { state.vinMax = v; if (state.vinMax <= state.vinMin) state.vinMin = state.vinMax - 10; syncOpVinSlider(); }, 50, 650);
  bindNum('in-vo', v => { state.vo = v; }, 3.3, 120);
  bindNum('in-io', v => { state.io = v; }, 0.1, 40);
  bindNum('in-fs-nom', v => { state.fsNom = v; }, 25, 500);
  bindNum('in-fs-min', v => { state.fsMin = v; }, 20, 400);
  bindNum('in-fs-max', v => { state.fsMax = v; }, 35, 600);
  bindNum('in-dmax', v => { state.dMaxTarget = v; }, 0.22, 0.62);
  bindNum('in-lrlm', v => { state.lrLmRatio = v; }, 0.02, 0.25);
  bindNum('in-zvs-margin', v => { state.zvsMarginI = v; }, 0.05, 3.0);

  // Switch manual overrides
  bindNum('in-sw-rdson', v => { state.sw1.rdsOn25 = v / 1000; state.sw2.rdsOn25 = v / 1000; }, 5, 3000);
  bindNum('in-sw-cotr', v => { state.sw1.coTr = v; state.sw2.coTr = v; }, 5, 2000);
  bindNum('in-sw-coer', v => { state.sw1.coEr = v; state.sw2.coEr = v; }, 5, 2000);
  bindNum('in-sw-qg', v => { state.sw1.qg = v; state.sw2.qg = v; }, 0.5, 300);
  bindNum('in-sw-tf', v => { state.sw1.tf = v; state.sw2.tf = v; }, 1, 200);
  bindNum('in-sw-vsd', v => { state.sw1.vsd = v; state.sw2.vsd = v; }, 0.3, 7);
  bindNum('in-sw-qrr', v => { state.sw1.qrr = v; state.sw2.qrr = v; }, 0, 3000);
  bindNum('in-sw-tj', v => { state.tjSwitch = v; }, 25, 150);
  bindNum('in-cstray', v => { state.cStray = v; }, 0, 300);

  // Rectifier manual overrides
  bindNum('in-rect-cd', v => { state.rect.cd = v; }, 10, 8000);
  bindNum('in-rect-vf', v => { state.rect.vf = v; }, 0.2, 3.0);
  bindNum('in-rect-rdson', v => { state.rect.rdsOn25 = v / 1000; }, 0.5, 150);

  // Passive & magnetic manual overrides
  bindNum('in-n', v => { state.N = v; }, 1, 25);
  bindNum('in-lm', v => { state.Lm_uH = v; }, 15, 3000);
  bindNum('in-lr', v => { state.Lr_uH = v; }, 0.5, 400);
  bindNum('in-cr', v => { state.Cr_nF = v; }, 2, 1500);
  bindNum('in-co', v => { state.Co_uF = v; }, 22, 15000);
  bindNum('in-np', v => { state.Np = Math.round(v); }, 4, 150);
  bindNum('in-rac-pri', v => { state.rAcPri = v; }, 0.01, 5);
  bindNum('in-rac-sec', v => { state.rAcSec = v; }, 0.001, 1);
  bindNum('in-esr-cr', v => { state.esrCr = v; }, 0.001, 0.5);
  bindNum('in-esr-co', v => { state.esrCo = v; }, 0.001, 0.5);

  $('select-core').addEventListener('change', (e) => {
    state.coreId = e.target.value;
    recomputeAndRender();
  });

  // Live sliders (dead time & operating point)
  $('range-td21').addEventListener('input', (e) => {
    state.td21_ns = parseInt(e.target.value, 10);
    $('val-td21').textContent = `${state.td21_ns} ns`;
    recomputeAndRender();
  });
  $('range-td12').addEventListener('input', (e) => {
    state.td12_ns = parseInt(e.target.value, 10);
    $('val-td12').textContent = `${state.td12_ns} ns`;
    recomputeAndRender();
  });
  $('btn-apply-opt-td').addEventListener('click', () => {
    if (!state.lastResult) return;
    const { vo, ioMax } = getActiveVoIo();
    const io = Math.max(0.05, ioMax * (state.opLoadPct / 100));
    for (let iter = 0; iter < 2; iter++) {
      const r = solveOperatingPoint(state, { vin: state.opVin, vo, io, includeWaveforms: false });
      const s1Rec = r.zvs.s1.tdRecommended;
      const s2Rec = r.zvs.s2.tdRecommended;
      if (s1Rec !== null) state.td21_ns = Math.min(500, Math.max(15, Math.round(s1Rec * 1e9)));
      if (s2Rec !== null) state.td12_ns = Math.min(350, Math.max(15, Math.round(s2Rec * 1e9)));
    }
    syncUiFromState();
    recomputeAndRender();
  });

  $('range-op-vin').addEventListener('input', (e) => {
    state.opVin = parseFloat(e.target.value);
    $('val-op-vin').textContent = `${Math.round(state.opVin)} V`;
    recomputeAndRender();
  });
  $('range-op-load').addEventListener('input', (e) => {
    state.opLoadPct = parseInt(e.target.value, 10);
    $('val-op-load').textContent = `${state.opLoadPct}%`;
    recomputeAndRender();
  });

  // Tab navigation
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === state.activeTab));
      renderVisibleTabCharts();
    });
  });

  // Interactive oscilloscope cursor on steady-state waveform canvas
  const wfCanvas = $('canvas-waveforms');
  wfCanvas.addEventListener('mousemove', (e) => {
    const rect = wfCanvas.getBoundingClientRect();
    const padL = 62;
    const padR = 62;
    const plotW = Math.max(1, rect.width - padL - padR);
    const frac = (e.clientX - rect.left - padL) / plotW;
    state.waveformHoverFrac = Math.max(0, Math.min(1, frac));
    if (state.lastResult && state.activeTab === 'tab-waveforms') {
      drawSteadyStateWaveforms(wfCanvas, state.lastResult, state.waveformHoverFrac);
    }
  });
  wfCanvas.addEventListener('mouseleave', () => {
    state.waveformHoverFrac = null;
    if (state.lastResult && state.activeTab === 'tab-waveforms') {
      drawSteadyStateWaveforms(wfCanvas, state.lastResult, null);
    }
  });

  // Responsive redraw on window resize
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderVisibleTabCharts, 100);
  });
}

function syncOpVinSlider() {
  const rVin = $('range-op-vin');
  rVin.min = state.vinMin;
  rVin.max = state.vinMax;
  state.opVin = Math.min(state.vinMax, Math.max(state.vinMin, state.opVin));
  rVin.value = state.opVin;
  $('val-op-vin').textContent = `${Math.round(state.opVin)} V`;
}

// ---------- Boot ----------
function init() {
  populatePresetSelect();
  populateCoreSelect();
  bindEvents();
  loadPreset('pd65_gan');
}

document.addEventListener('DOMContentLoaded', init);
