/**
 * AHB Flyback Engineering Workbench — 2-Page Application Controller
 *  - Page 1 (#page-design): Spec (incl. SR Voltage Rating, Cds1/2, Cds_sr; NO fixed Dmax or Lr/Lm)
 *                           -> Free-Search Multi-Point Optimal Component Synthesis
 *  - Page 2 (#page-verify): Re-enter Actual Selected Components -> Key Voltages/Currents,
 *                           5-Channel 1-Cycle Waveforms (incl. Vds_sr Lr-Cds_sr ringing), ZVS/Loss
 */

import {
  DESIGN_PRESETS,
  ALL_SWITCH_PRESETS,
  RECTIFIER_LIBRARY,
  CORE_LIBRARY
} from './presets.js';

import {
  optimizeDesignFromSpec,
  solveOperatingPoint,
  sweepDeadTime21,
  sweepLoadEfficiency,
  computeZvsMatrix,
  evaluateAllPdos
} from './ahb-engine.js';

import { renderAhbSchematic } from './schematic.js';
import {
  isOfflineFormulaStripped,
  isFormulaUnlocked,
  getUnlockedFormulas,
  lockFormulas,
  unlockFormulasWithPassword
} from './formula-vault.js';

import {
  drawDeadTimeSweepChart,
  drawDeadTimeZoomChart,
  drawSteadyStateWaveforms,
  drawLossBreakdownChart,
  drawEfficiencyCurves
} from './charts.js';

// ---------- Application State ----------
const state = {
  activePage: 'page-design',
  presetKey: 'pd65_gan',
  projectName: 'AHB-65W-PD30',
  suppressReportFormulas: false,

  // Page 1: Specifications & Optimization Inputs (NO fixed Dmax or Lr/Lm!)
  spec: {
    outputMode: 'multi',
    controlMode: 'variable_freq',
    vinMin: 370,
    vinNom: 390,
    vinMax: 420,
    vo: 20,
    io: 3.25,
    pdos: [],
    fsNom: 130,
    fsMin: 65,
    fsMax: 240,
    peakLoadPct: 120,
    zvsMarginI: 0.35,
    voRipple_mV: 200,
    crAuxEnabled: true,
    crAuxVThresh: 12,
    rAuxSwOn: 0.045,
    swPresetId: 'gan_650v_150m',
    sw1: null,
    sw2: null,
    tjSwitch: 85,
    rectType: 'sr',
    rectPresetId: 'sr_100v_4m',
    rect: null,
    rectVMaxRated: 100,
    rectDeratingPct: 80,
    tjRect: 85,
    coreId: 'eq25',
    core: null,
    rAcPri: 0.28,
    rAcSec: 0.012,
    esrCr: 0.025,
    esrCo: 0.018
  },
  optObjective: 'efficiency',
  optResult: null,

  // Page 2: Independently Editable Actual Selected Component Parameters
  actual: {
    controlMode: 'variable_freq',
    fsNom: 130,
    fsMin: 65,
    fsMax: 240,
    kRes: 0.92,
    zvsMarginI: 0.35,
    N: 6.5,
    Np: 26,
    Ns: 4,
    Lm_uH: 327,
    Lr_uH: 13.1,
    Cr_nF: 47,
    crAuxEnabled: true,
    CrAux_nF: 68,
    crAuxVThresh: 12,
    rAuxSwOn: 0.045,
    Co_uF: 200,
    coreId: 'eq25',
    core: null,
    rAcPri: 0.28,
    rAcSec: 0.012,
    esrCr: 0.025,
    esrCo: 0.018,
    td21_ns: 130,
    td12_ns: 50,
    ilmNegTarget: 0,
    deadTimeAuto: true,
    swPresetId: 'gan_650v_150m',
    sw1: null,
    sw2: null,
    tjSwitch: 85,
    rectType: 'sr',
    rectPresetId: 'sr_100v_4m',
    rect: null,
    rectVMaxRated: 100,
    rectDeratingPct: 80,
    tjRect: 85
  },

  opVin: 390,
  opLoadPct: 100,
  activePdoIndex: 3,
  activeTab: 'tab-waveforms',
  lastResult: null,
  lastDtSweep: null,
  lastEffCurves: null,
  lastZvsMatrix: null,
  lastPdoResults: null,
  waveformHoverFrac: null,
  dtZoomHover: null
};

const $ = (id) => document.getElementById(id);

function findSwitchPreset(id) {
  return ALL_SWITCH_PRESETS.find(s => s.id === id) || ALL_SWITCH_PRESETS[0];
}

function findCorePreset(id) {
  return CORE_LIBRARY.find(c => c.id === id) || CORE_LIBRARY[1];
}

function findRectPreset(type, id) {
  const list = RECTIFIER_LIBRARY[type] || RECTIFIER_LIBRARY.diode;
  return list.find(r => r.id === id) || list[0];
}

function getActiveVoIo() {
  if (state.spec.outputMode === 'multi' && state.spec.pdos.length > 0) {
    const idx = Math.min(state.activePdoIndex, state.spec.pdos.length - 1);
    const p = state.spec.pdos[idx];
    return { vo: p.vo, ioMax: p.io, label: p.label || `${p.vo}V / ${p.io}A` };
  }
  return { vo: state.spec.vo, ioMax: state.spec.io, label: `${state.spec.vo}V / ${state.spec.io}A` };
}

function getVerifyEngineParams() {
  return {
    ...state.actual,
    outputMode: state.spec.outputMode,
    vinMin: state.spec.vinMin,
    vinNom: state.spec.vinNom,
    vinMax: state.spec.vinMax,
    vo: state.spec.vo,
    io: state.spec.io,
    pdos: state.spec.pdos,
    peakLoadPct: state.spec.peakLoadPct || 100
  };
}

function shouldShowFormulas() {
  return !state.suppressReportFormulas && isFormulaUnlocked();
}

function fmtInlineRefl(secCapName) {
  const v = shouldShowFormulas() ? getUnlockedFormulas()?.inline : null;
  return v?.reflLabel ? v.reflLabel.replace('{secCap}', secCapName) : null;
}

function fmtInlineCeq(secCapName) {
  const v = shouldShowFormulas() ? getUnlockedFormulas()?.inline : null;
  return v?.ceqExpr ? v.ceqExpr.replace('{secCap}', secCapName) : null;
}

function fmtInlineDerate(deratingPct, vRated) {
  const v = shouldShowFormulas() ? getUnlockedFormulas()?.inline : null;
  return v?.deratingExpr
    ? v.deratingExpr.replace('{deratingPct}', deratingPct).replace('{vRated}', vRated)
    : `降額 ${deratingPct}% / 額定 ${vRated}V`;
}

function statusBadgeHtml(status, customLabel = null) {
  if (status === 'full') return `<span class="badge badge-ok">● ${customLabel || 'FULL ZVS'}</span>`;
  if (status === 'partial') return `<span class="badge badge-warn">◐ ${customLabel || 'PARTIAL ZVS'}</span>`;
  return `<span class="badge badge-err">▲ ${customLabel || 'HARD SWITCHING'}</span>`;
}

function opModeBadgeHtml(opMode, modeReason = '') {
  if (opMode === 'DCM') {
    return `<span class="badge badge-warn" title="${modeReason || '斷續導通模式 DCM'}">DCM</span>`;
  }
  if (opMode === 'CrM') {
    return `<span class="badge" style="background:#DBEAFE; color:#1D4ED8;" title="${modeReason || '臨界導通變頻 CrM'}">CrM</span>`;
  }
  return `<span class="badge" title="${modeReason || '固定頻率 PWM'}">FIXED</span>`;
}

// ---------- Page Navigation ----------
function switchPage(pageId, updateHash = true) {
  const allowFormulasPage = !isOfflineFormulaStripped() && !!$('page-formulas');
  if (pageId === 'page-formulas' && allowFormulasPage) {
    state.activePage = 'page-formulas';
  } else if (pageId === 'page-verify') {
    state.activePage = 'page-verify';
  } else {
    state.activePage = 'page-design';
  }

  $('page-design').classList.toggle('active', state.activePage === 'page-design');
  $('page-verify').classList.toggle('active', state.activePage === 'page-verify');
  if ($('page-formulas')) $('page-formulas').classList.toggle('active', state.activePage === 'page-formulas');

  $('nav-page-design').classList.toggle('active', state.activePage === 'page-design');
  $('nav-page-verify').classList.toggle('active', state.activePage === 'page-verify');
  if ($('nav-page-formulas')) $('nav-page-formulas').classList.toggle('active', state.activePage === 'page-formulas');

  if (updateHash) {
    const hash = state.activePage === 'page-verify'
      ? '#verify'
      : state.activePage === 'page-formulas'
        ? '#formulas'
        : '#design';
    if (window.location.hash !== hash) {
      history.replaceState(null, '', hash);
    }
  }

  if (state.activePage === 'page-verify') {
    recomputePage2();
  } else if (state.activePage === 'page-formulas') {
    renderFormulaPanels();
  } else {
    renderPage1Results();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- Load Preset ----------
function loadPreset(key) {
  const p = DESIGN_PRESETS[key];
  if (!p) return;
  state.presetKey = key;

  const swObj = findSwitchPreset(p.switchPresetId);
  const rectObj = findRectPreset(p.rectifierType, p.rectifierPresetId);
  const coreObj = findCorePreset(p.coreId);

  state.spec = {
    outputMode: p.outputMode,
    controlMode: p.controlMode,
    vinMin: p.vinMin,
    vinNom: p.vinNom,
    vinMax: p.vinMax,
    vo: p.vo,
    io: p.io,
    pdos: p.pdos.map(x => ({ ...x })),
    fsNom: p.fsNom,
    fsMin: p.fsMin,
    fsMax: p.fsMax,
    peakLoadPct: p.peakLoadPct || 120,
    zvsMarginI: p.zvsMarginI,
    voRipple_mV: p.voRipple_mV || 200,
    crAuxEnabled: !!p.crAuxEnabled,
    crAuxVThresh: p.crAuxVThresh || 12,
    rAuxSwOn: p.rAuxSwOn ?? 0.045,
    swPresetId: swObj.id,
    sw1: { ...swObj },
    sw2: { ...swObj },
    tjSwitch: p.tjSwitch,
    rectType: rectObj.type,
    rectPresetId: rectObj.id,
    rect: { ...rectObj },
    rectVMaxRated: p.rectVMaxRated || rectObj.vMax || 100,
    rectDeratingPct: p.rectDeratingPct || 80,
    tjRect: p.tjRect,
    coreId: coreObj.id,
    core: { ...coreObj, name: '自訂磁芯' },
    rAcPri: p.rAcPri,
    rAcSec: p.rAcSec,
    esrCr: p.esrCr,
    esrCo: p.esrCo
  };

  state.opVin = p.vinNom;
  state.opLoadPct = 100;
  state.activePdoIndex = p.activePdoIndex ?? (p.pdos.length - 1);

  syncPage1UiFromState();
  runPage1Optimization(true);
}

// ---------- Page 1: Run Free-Search Spec Optimization ----------
function runPage1Optimization(alsoSeedPage2 = false) {
  state.optResult = optimizeDesignFromSpec(state.spec, state.optObjective);
  renderPage1Results();

  if (alsoSeedPage2) {
    applyDesignToPage2('optimal', false);
  } else {
    updatePage2OptimalHintsAndBanner();
  }
}

function applyDesignToPage2(mode = 'optimal', goToPage2 = true) {
  if (!state.optResult) return;
  const chosen = mode === 'commercial' ? state.optResult.commercial.synth : state.optResult.optimal.synth;
  const tuned = state.optResult.tunedTargets;

  state.actual = {
    controlMode: state.spec.controlMode,
    fsNom: tuned.fsNom,
    fsMin: state.spec.fsMin,
    fsMax: state.spec.fsMax,
    kRes: tuned.kRes,
    zvsMarginI: tuned.zvsMarginI,
    N: chosen.N,
    Np: chosen.Np,
    Ns: chosen.Ns,
    Lm_uH: chosen.Lm_uH,
    Lr_uH: chosen.Lr_uH,
    Cr_nF: chosen.Cr_nF,
    crAuxEnabled: state.spec.crAuxEnabled,
    CrAux_nF: chosen.CrAux_nF || 0,
    crAuxVThresh: state.spec.crAuxVThresh,
    rAuxSwOn: state.spec.rAuxSwOn,
    Co_uF: chosen.Co_uF,
    coreId: state.spec.coreId,
    core: { ...state.spec.core },
    rAcPri: state.spec.rAcPri,
    rAcSec: state.spec.rAcSec,
    esrCr: state.spec.esrCr,
    esrCo: state.spec.esrCo,
    td21_ns: chosen.td21_ns,
    td12_ns: chosen.td12_ns,
    ilmNegTarget: state.actual.ilmNegTarget || 0,
    deadTimeAuto: state.actual.deadTimeAuto !== false,
    swPresetId: state.spec.swPresetId,
    sw1: { ...state.spec.sw1 },
    sw2: { ...state.spec.sw2 },
    tjSwitch: state.spec.tjSwitch,
    rectType: state.spec.rectType,
    rectPresetId: state.spec.rectPresetId,
    rect: { ...state.spec.rect },
    rectVMaxRated: state.spec.rectVMaxRated,
    rectDeratingPct: state.spec.rectDeratingPct,
    tjRect: state.spec.tjRect
  };

  state.opVin = Math.min(state.spec.vinMax, Math.max(state.spec.vinMin, state.spec.vinNom));
  if (state.spec.outputMode === 'multi' && state.spec.pdos.length > 0) {
    let maxIdx = 0;
    state.spec.pdos.forEach((p, idx) => {
      if (p.vo >= state.spec.pdos[maxIdx].vo) maxIdx = idx;
    });
    state.activePdoIndex = maxIdx;
  }

  syncPage2UiFromState();
  recomputePage2();

  if (goToPage2) {
    switchPage('page-verify');
  }
}

// ---------- Page 1 UI Sync & Rendering ----------
function syncPage1UiFromState() {
  const s = state.spec;
  const isSr = s.rectType === 'sr';
  if ($('p1-project-name') && document.activeElement !== $('p1-project-name')) $('p1-project-name').value = state.projectName || '';

  document.querySelectorAll('[data-output-mode]').forEach(b => b.classList.toggle('active', b.dataset.outputMode === s.outputMode));
  document.querySelectorAll('[data-control-mode]').forEach(b => b.classList.toggle('active', b.dataset.controlMode === s.controlMode));
  document.querySelectorAll('[data-p1-craux]').forEach(b => b.classList.toggle('active', (b.dataset.p1Craux === 'on') === s.crAuxEnabled));
  document.querySelectorAll('[data-p1-rect-type]').forEach(b => b.classList.toggle('active', b.dataset.p1RectType === s.rectType));
  document.querySelectorAll('[data-opt-obj]').forEach(b => b.classList.toggle('active', b.dataset.optObj === state.optObjective));

  $('p1-single-output-fields').style.display = s.outputMode === 'single' ? 'grid' : 'none';
  $('p1-multi-output-fields').style.display = s.outputMode === 'multi' ? 'flex' : 'none';
  $('p1-craux-fields').style.display = s.crAuxEnabled ? 'grid' : 'none';

  $('p1-vin-min').value = s.vinMin;
  $('p1-vin-nom').value = s.vinNom;
  $('p1-vin-max').value = s.vinMax;
  $('p1-vo').value = s.vo;
  $('p1-io').value = s.io;
  $('p1-fs-nom').value = s.fsNom;
  $('p1-fs-min').value = s.fsMin;
  $('p1-fs-max').value = s.fsMax;
  $('p1-fs-min').disabled = s.controlMode === 'fixed_freq';
  $('p1-fs-max').disabled = s.controlMode === 'fixed_freq';
  $('p1-peak-load').value = s.peakLoadPct || 100;
  $('p1-ripple-mv').value = s.voRipple_mV;
  $('p1-zvs-margin').value = s.zvsMarginI;
  $('p1-craux-vthresh').value = s.crAuxVThresh;
  $('p1-craux-ron').value = Math.round((s.rAuxSwOn ?? 0.045) * 1000);

  // Peak Load live summary
  let voMax = s.vo;
  let ioMax = s.io;
  if (s.outputMode === 'multi' && s.pdos.length > 0) {
    let best = s.pdos[0];
    for (const p of s.pdos) {
      if (p.vo > best.vo || (p.vo === best.vo && p.io > best.io)) best = p;
    }
    voMax = best.vo;
    ioMax = best.io;
  }
  const peakPct = Math.max(100, s.peakLoadPct || 100);
  const ioPeak = ioMax * (peakPct / 100);
  const pPeak = voMax * ioPeak;
  $('p1-peak-summary').innerHTML = peakPct > 100
    ? `<strong>Peak Load (${peakPct}%)：</strong><span class="mono">${voMax}V / ${ioPeak.toFixed(2)}A (${pPeak.toFixed(1)}W)</span> — 納入磁芯防飽和與 CrM fs_min 檢核`
    : `<strong>Peak Load = 100%（無額外過載）：</strong>額定滿載 <span class="mono">${voMax}V / ${ioMax.toFixed(2)}A (${(voMax * ioMax).toFixed(1)}W)</span>`;

  // Direct Primary Switch Parameters (all 12 fields)
  $('p1-sw-rdson').value = +(s.sw1.rdsOn25 * 1000).toFixed(1);
  $('p1-sw-tc').value = +(s.sw1.tempCoeff * 100).toFixed(2);
  $('p1-sw-tj').value = s.tjSwitch;
  $('p1-cds1').value = s.sw1.coTr;
  $('p1-cds2').value = s.sw2.coTr;
  $('p1-sw-coer').value = s.sw1.coEr;
  $('p1-sw-qg').value = s.sw1.qg;
  $('p1-sw-vgs').value = s.sw1.vgs;
  $('p1-sw-tf').value = s.sw1.tf;
  $('p1-sw-vsd').value = s.sw1.vsd;
  $('p1-sw-qrr').value = s.sw1.qrr;
  $('p1-sw-tonsw').value = s.sw1.tonSw;

  // Direct Secondary Rectifier Parameters (SR MOS / Diode)
  $('p1-lbl-vrated').textContent = isSr ? 'SR 耐壓' : '二極體耐壓';
  $('p1-lbl-cdssr').textContent = isSr ? 'Cds_sr' : 'Cd';
  $('p1-sr-vrated').value = s.rectVMaxRated;
  $('p1-sr-derate').value = s.rectDeratingPct;
  $('p1-cds-sr').value = s.rect.cd;
  $('p1-sr-params-row').style.display = isSr ? 'grid' : 'none';
  $('p1-diode-params-row').style.display = isSr ? 'none' : 'grid';
  if (isSr) {
    $('p1-sr-rdson').value = +((s.rect.rdsOn25 ?? 0.0042) * 1000).toFixed(2);
    $('p1-sr-qg').value = s.rect.qg ?? 30;
    $('p1-sr-tj').value = s.tjRect;
  } else {
    $('p1-rect-vf').value = s.rect.vf ?? 0.72;
    $('p1-rect-rd').value = +((s.rect.rd ?? 0.015) * 1000).toFixed(1);
    $('p1-rect-qrr').value = s.rect.qrr ?? 25;
  }

  // Custom Transformer Core & Winding Parameters
  $('p1-core-ae').value = s.core.ae;
  $('p1-core-ve').value = s.core.ve;
  $('p1-core-le').value = s.core.le;
  $('p1-core-bsat').value = s.core.bSat;
  $('p1-rac-pri').value = s.rAcPri;
  $('p1-rac-sec').value = s.rAcSec;

  renderPage1PdoEditor();
}

function renderPage1PdoEditor() {
  const wrap = $('p1-pdo-editor-list');
  wrap.innerHTML = '';
  state.spec.pdos.forEach((pdo, idx) => {
    const row = document.createElement('div');
    row.className = 'pdo-row';
    row.style.gridTemplateColumns = '34px 1fr 1fr 26px';
    row.innerHTML = `
      <span class="mono" style="font-size:11px; font-weight:700; color:#64748B; text-align:center;">#${idx + 1}</span>
      <input type="number" class="pdo-vo" value="${pdo.vo}" step="0.5" min="3.3" max="60" title="輸出電壓 Vo (V)" />
      <input type="number" class="pdo-io" value="${pdo.io}" step="0.25" min="0.2" max="20" title="額定電流 Io (A)" />
      <button type="button" class="pdo-del-btn" title="刪除此組 PDO" ${state.spec.pdos.length <= 1 ? 'disabled' : ''}>×</button>
    `;
    row.querySelector('.pdo-vo').addEventListener('change', (e) => {
      const v = Math.max(3.3, Math.min(80, parseFloat(e.target.value) || 5));
      state.spec.pdos[idx].vo = v;
      state.spec.pdos[idx].label = `${v}V / ${state.spec.pdos[idx].io}A`;
      syncPage1UiFromState();
      runPage1Optimization(false);
    });
    row.querySelector('.pdo-io').addEventListener('change', (e) => {
      const iVal = Math.max(0.2, Math.min(30, parseFloat(e.target.value) || 1));
      state.spec.pdos[idx].io = iVal;
      state.spec.pdos[idx].label = `${state.spec.pdos[idx].vo}V / ${iVal}A`;
      syncPage1UiFromState();
      runPage1Optimization(false);
    });
    row.querySelector('.pdo-del-btn').addEventListener('click', () => {
      if (state.spec.pdos.length <= 1) return;
      state.spec.pdos.splice(idx, 1);
      syncPage1UiFromState();
      runPage1Optimization(false);
    });
    wrap.appendChild(row);
  });
}

function renderPage1Results() {
  const opt = state.optResult;
  if (!opt) return;

  const { synth: optS, rMin, rNom, rMax, rPeak } = opt.optimal;
  const { synth: commS, rNom: rComm } = opt.commercial;
  const isSr = state.spec.rectType === 'sr';
  const secCapName = isSr ? 'Cds_sr' : 'Cd';
  const secDevName = isSr ? 'SR MOSFET' : '二極體 D';
  const objNames = { efficiency: '最高效率', zvs_margin: 'ZVS 寬裕度', compact: '體積／高頻' };
  const lv = opt.lowVoEval;
  const pk = opt.peakEval;
  const hasPeak = pk && pk.peakLoadPct > 100;

  $('p1-opt-summary-note').innerHTML = `
    <strong>已自由搜尋 ${opt.evaluated} 組設計點（目標：${objNames[opt.objective]}）</strong><br/>
    基準工況：<span class="mono">${opt.voMax}V / ${opt.ioAtVoMax}A (${(opt.voMax * opt.ioAtVoMax).toFixed(1)}W)</span>
    ${hasPeak ? `<br/>Peak Load (${pk.peakLoadPct}%)：<span class="mono">${pk.pPeak.toFixed(1)}W · Bpk=${rPeak.magnetics.bPeak_T.toFixed(3)}T · fs=${rPeak.timing.fs_kHz.toFixed(1)}kHz (${rPeak.timing.opMode})</span>` : ''}<br/>
    自動求得：<span class="mono">Dmax=${(opt.tunedTargets.dMaxDerived * 100).toFixed(1)}% · Lr/Lm=${(opt.tunedTargets.lrLmDerived * 100).toFixed(1)}% · N=${optS.N}</span><br/>
    ${secDevName} 耐壓上限：<span class="mono">${opt.srConstraint.vAllowed.toFixed(0)}V (${fmtInlineDerate(opt.srConstraint.deratingPct, opt.srConstraint.vRated)})</span>
    ${lv ? `<br/>低壓並聯 (${lv.voLow}V/${lv.ioLow}A)：<span class="mono">${lv.effWithoutAux.toFixed(2)}% → <strong>${lv.effWithAux.toFixed(2)}%</strong> (${lv.deltaEff >= 0 ? '+' : ''}${lv.deltaEff.toFixed(2)}%)</span>` : ''}
  `;

  // SR Voltage Constraint Alert
  const alertEl = $('p1-sr-alert');
  if (!opt.srConstraint.met) {
    alertEl.style.display = 'flex';
    alertEl.innerHTML = `
      <span class="advice-tag">耐壓超限</span>
      <span>在目前 Vin_max (${state.spec.vinMax}V) 與 Vo_max (${opt.voMax}V) 規格下，計入 Lr–${secCapName} 振鈴過衝後二次側峰值電壓達 <strong>${opt.srConstraint.vPeakMax.toFixed(1)} V</strong>，超出所設定的降額上限 <strong>${opt.srConstraint.vAllowed.toFixed(0)} V</strong> (${fmtInlineDerate(opt.srConstraint.deratingPct, opt.srConstraint.vRated)})。建議將 ${secDevName} 耐壓提高至至少 <strong>${opt.srConstraint.minRecommendedRatedV} V</strong>。</span>
    `;
  } else {
    alertEl.style.display = 'none';
  }

  // KPI cards
  $('p1-kpi-eff').textContent = `${rNom.losses.efficiency.toFixed(2)}%`;
  $('p1-kpi-loss').textContent = `Ploss = ${rNom.losses.pLossTotal.toFixed(2)} W (Vin_max: ${rMax.losses.efficiency.toFixed(2)}%)`;

  const allFullZvs = [rMin, rNom, rMax].every(r => r.zvs.s1.zvsStatus === 'full' && r.zvs.s2.zvsStatus === 'full');
  const worstZvs = [rMin, rNom, rMax].some(r => r.zvs.s1.zvsStatus === 'hard') ? 'hard' : (allFullZvs ? 'full' : 'partial');
  $('p1-kpi-zvs-badge').innerHTML = statusBadgeHtml(worstZvs, allFullZvs ? '全輸入電壓 FULL ZVS' : undefined);
  const p1Refl = fmtInlineRefl(secCapName);
  $('p1-kpi-zvs-sub').textContent = p1Refl
    ? `計入 ${p1Refl}=${rNom.capacitances.cdReflected_pF.toFixed(1)}pF · 裕度 ${rMax.zvs.s1EnergyMarginRatio.toFixed(2)}×`
    : `計入二次反射電容 ${rNom.capacitances.cdReflected_pF.toFixed(1)}pF · 裕度 ${rMax.zvs.s1EnergyMarginRatio.toFixed(2)}×`;

  $('p1-kpi-tank').textContent = `${optS.Lm_uH}µH / ${optS.Lr_uH}µH / ${optS.Cr_nF}nF`;
  $('p1-kpi-fr').textContent = `N=${optS.N.toFixed(2)} (${optS.Np}:${optS.Ns})${optS.CrAux_nF > 0 ? ` · 並聯 +${optS.CrAux_nF}nF` : ` · Lr/Lm=${(opt.tunedTargets.lrLmDerived * 100).toFixed(1)}%`}`;

  const bPeakWorst = Math.max(rMin.magnetics.bPeak_T, rNom.magnetics.bPeak_T, rMax.magnetics.bPeak_T, hasPeak ? rPeak.magnetics.bPeak_T : 0);
  const magOk = !rMin.magnetics.saturated && !rNom.magnetics.saturated && !rMax.magnetics.saturated && (!hasPeak || !rPeak.magnetics.saturated);
  const srOk = opt.srConstraint.met;
  $('p1-kpi-mag-badge').innerHTML = (magOk && srOk)
    ? '<span class="badge badge-ok">● 耐壓與磁密皆合規</span>'
    : !srOk
      ? '<span class="badge badge-err">▲ 二次側耐壓不足</span>'
      : '<span class="badge badge-err">▲ Peak 磁芯接近飽和</span>';
  $('p1-kpi-mag-sub').textContent = `Vsr_pk=${opt.srConstraint.vPeakMax.toFixed(1)}V (≤${opt.srConstraint.vAllowed.toFixed(0)}V) · Bpk=${bPeakWorst.toFixed(3)}T${hasPeak ? ` @${pk.peakLoadPct}%` : ''}`;

  $('p1-comm-eff-badge').textContent = `商用標準值 (E12) 預估效率：${rComm.losses.efficiency.toFixed(2)}%（差異 ${(rComm.losses.efficiency - rNom.losses.efficiency).toFixed(2)}%）`;

  // Optimal Component Recommendation Table
  const vCrRated = Math.ceil((Math.max(rMax.voltages.vCrMax, hasPeak ? rPeak.voltages.vCrMax : 0) * 1.4) / 50) * 50;
  const vSwRated = Math.ceil((state.spec.vinMax * 1.35) / 50) * 50;
  const secSpecSummary = isSr
    ? `${opt.srConstraint.vRated}V · ${(state.spec.rect.rdsOn25 * 1000).toFixed(1)}mΩ · Qg=${state.spec.rect.qg}nC`
    : `${opt.srConstraint.vRated}V · Vf=${state.spec.rect.vf}V · Rd=${((state.spec.rect.rd || 0) * 1000).toFixed(0)}mΩ`;
  const rows = [
    ['變壓器匝比 N (Np : Ns)', `${optS.N.toFixed(2)} : 1 (${optS.Np}T : ${optS.Ns}T)`, `${commS.N.toFixed(2)} : 1 (${commS.Np}T : ${commS.Ns}T)`, `Ae=${state.spec.core.ae}mm² · Bpk=${bPeakWorst.toFixed(3)}T (≤${state.spec.core.bSat}T)`, hasPeak ? `涵蓋 Peak ${pk.peakLoadPct}% 防飽和與 SR 耐壓` : `依 ${secDevName} 耐壓 (${opt.srConstraint.vRated}V) 自動最佳化`],
    ['激磁電感 Lm', `${optS.Lm_uH.toFixed(0)} µH`, `${commS.Lm_uH.toFixed(0)} µH`, `Ipk=${Math.max(rMax.currents.iLmMax, hasPeak ? rPeak.currents.iLmMax : 0).toFixed(2)}A · 氣隙 lg≈${rNom.magnetics.airGap_mm.toFixed(2)}mm`, fmtInlineCeq(secCapName) ? `計入 ${fmtInlineCeq(secCapName)} (${rNom.capacitances.cTotal_pF.toFixed(1)}pF)` : `計入總等效節點電容 (${rNom.capacitances.cTotal_pF.toFixed(1)}pF)`],
    ['諧振／漏感 Lr', `${optS.Lr_uH.toFixed(1)} µH`, `${commS.Lr_uH.toFixed(1)} µH`, `Lr/Lm=${(optS.Lr_uH / optS.Lm_uH * 100).toFixed(1)}% · Irms=${rMin.currents.iPriRms.toFixed(2)}A`, `自動最佳化漏感比兼顧效率與振鈴`],
    ['主諧振電容 Cr', `${optS.Cr_nF.toFixed(1)} nF`, `${commS.Cr_nF} nF (E12)`, `Vpk=${Math.max(rMax.voltages.vCrMax, hasPeak ? rPeak.voltages.vCrMax : 0).toFixed(0)}V (建議 ≥${vCrRated}V C0G/Film)`, `高壓調諧 fr=${optS.fr_kHz.toFixed(1)}kHz 達成次級 ZCS`]
  ];

  if (state.spec.crAuxEnabled && optS.CrAux_nF > 0) {
    rows.push([
      `低壓並聯電容 Cr_aux (Vo≤${state.spec.crAuxVThresh}V)`,
      `${optS.CrAux_nF.toFixed(1)} nF`,
      `${commS.CrAux_nF} nF (E12)`,
      `S_cr 耐壓 ≥${vCrRated}V · 等效 ${(optS.Cr_nF + optS.CrAux_nF).toFixed(1)}nF (fr=${optS.frLow_kHz.toFixed(0)}kHz)`,
      lv ? `${lv.voLow}V 效率 ${lv.effWithoutAux.toFixed(1)}%→${lv.effWithAux.toFixed(1)}% (${lv.deltaEff >= 0 ? '+' : ''}${lv.deltaEff.toFixed(2)}%)` : '低壓投入展寬次級電流降 Irms'
    ]);
  }

  rows.push(
    ['輸出電容 Co', `${optS.Co_uF.toFixed(0)} µF`, `${commS.Co_uF} µF (標準值)`, `Ico_rms=${rNom.currents.iCoRms.toFixed(2)}A · ΔVo≈${rNom.voltages.vOutRipplePP_mV.toFixed(0)}mVpp`, `滿足 ≤ ${state.spec.voRipple_mV} mVpp 輸出漣波目標`],
    ['死區時間 td21 (S2→S1)', `${optS.td21_ns} ns`, `${commS.td21_ns} ns`, `安全窗 [${Math.round((rNom.zvs.s1.tdMin || 0) * 1e9)} ~ ${rNom.zvs.s1.tdMax ? Math.round(rNom.zvs.s1.tdMax * 1e9) : '∞'} ns]`, fmtInlineRefl(secCapName) ? `已計入 ${fmtInlineRefl(secCapName)} 充放電時間` : `已計入二次反射電容充放電時間`],
    ['死區時間 td12 (S1→S2)', `${optS.td12_ns} ns`, `${commS.td12_ns} ns`, `安全窗 [${Math.round((rNom.zvs.s2.tdMin || 0) * 1e9)} ~ ${rNom.zvs.s2.tdMax ? Math.round(rNom.zvs.s2.tdMax * 1e9) : '∞'} ns]`, `緊貼 td_min 降第三象限／體二極體損耗`],
    ['主功率開關 S1 / S2', `${(state.spec.sw1.rdsOn25 * 1000).toFixed(0)}mΩ (${(state.spec.sw1.tempCoeff * 100).toFixed(2)}%/°C)`, `耐壓 ≥ ${vSwRated} V`, `Cds1=${state.spec.sw1.coTr}pF / Cds2=${state.spec.sw2.coTr}pF · Vgs=${state.spec.sw1.vgs}V`, `Is1=${rMin.currents.iS1Rms.toFixed(2)}A / Is2=${rMin.currents.iS2Rms.toFixed(2)}A`],
    [`二次側 ${secDevName}`, secSpecSummary, `限定 ${opt.srConstraint.vRated}V (降額 ${opt.srConstraint.vAllowed.toFixed(0)}V)`, `Vpk=${opt.srConstraint.vPeakMax.toFixed(1)}V (+${rMax.srCheck.overshootV.toFixed(1)}V 振鈴)`, `${secCapName}=${state.spec.rect.cd}pF (f_ring=${rNom.srCheck.fRing_MHz.toFixed(1)}MHz)`]
  );

  $('p1-table-optimal-bom').innerHTML = `
    <thead>
      <tr>
        <th>零件項目</th>
        <th class="num">理論最佳值</th>
        <th class="num">建議商用標準值</th>
        <th>額定應力需求</th>
        <th>設計依據</th>
      </tr>
    </thead>
    <tbody>
      ${rows.map(r => `
        <tr>
          <td><strong>${r[0]}</strong></td>
          <td class="num"><strong>${r[1]}</strong></td>
          <td class="num" style="color:#047857; font-weight:700;">${r[2]}</td>
          <td class="mono" style="font-size:11.5px;">${r[3]}</td>
          <td style="font-size:12px; color:#475569;">${r[4]}</td>
        </tr>
      `).join('')}
    </tbody>
  `;

  // Optimal SVG Preview
  renderAhbSchematic($('p1-schematic-container'), { ...state.spec, ...optS }, rNom, null, { showFormulas: shouldShowFormulas(), inlineVault: getUnlockedFormulas()?.inline || null });

  // Full-Line + Peak Load Check Table
  const linePoints = [
    { label: `Vin_min (${state.spec.vinMin}V · 100%)`, r: rMin, highlight: false },
    { label: `Vin_nom (${state.spec.vinNom}V · 100%)`, r: rNom, highlight: false },
    { label: `Vin_max (${state.spec.vinMax}V · 100%)`, r: rMax, highlight: false }
  ];
  if (hasPeak) {
    linePoints.push({
      label: `Peak ${pk.peakLoadPct}% (${state.spec.vinMin}V · ${pk.pPeak.toFixed(0)}W)`,
      r: rPeak,
      highlight: true
    });
  }
  $('p1-table-line-check').innerHTML = `
    <thead>
      <tr>
        <th>工況 (${opt.voMax}V/${opt.ioAtVoMax}A)</th>
        <th>模式</th>
        <th class="num">fs (kHz)</th>
        <th class="num">D (%)</th>
        <th class="num">Bpeak</th>
        <th class="num">VCr_max</th>
        <th class="num">Vsr_pk</th>
        <th class="num">Ipri_rms</th>
        <th>ZVS</th>
        <th class="num">效率 η</th>
      </tr>
    </thead>
    <tbody>
      ${linePoints.map(lp => {
        const bothOk = lp.r.zvs.s1.zvsStatus === 'full' && lp.r.zvs.s2.zvsStatus === 'full';
        const zvsCell = bothOk
          ? statusBadgeHtml('full', 'S1/S2 OK')
          : statusBadgeHtml(lp.r.zvs.s1.zvsStatus, `S1:${lp.r.zvs.s1.zvsStatus.toUpperCase()}`);
        const srStyle = lp.r.srCheck.passed ? '' : 'color:#DC2626; font-weight:700;';
        const bStyle = lp.r.magnetics.saturated ? 'color:#DC2626; font-weight:700;' : '';
        const rowStyle = lp.highlight ? 'background:#FFFBEB;' : '';
        return `
        <tr style="${rowStyle}">
          <td><strong>${lp.label}</strong></td>
          <td>${opModeBadgeHtml(lp.r.timing.opMode, lp.r.timing.modeReason)}</td>
          <td class="num">${lp.r.timing.fs_kHz.toFixed(1)}</td>
          <td class="num">${(lp.r.timing.D * 100).toFixed(1)}%</td>
          <td class="num" style="${bStyle}">${lp.r.magnetics.bPeak_T.toFixed(3)} T</td>
          <td class="num">${lp.r.voltages.vCrMax.toFixed(0)} V</td>
          <td class="num" style="${srStyle}">${lp.r.voltages.vDiodePeakWithRing.toFixed(1)} V</td>
          <td class="num">${lp.r.currents.iPriRms.toFixed(2)} A</td>
          <td>${zvsCell}</td>
          <td class="num"><strong>${lp.r.losses.efficiency.toFixed(2)}%</strong></td>
        </tr>`;
      }).join('')}
    </tbody>
  `;

  renderFormulaPanels();
  scheduleLocalAutoSave();
}

// ---------- Page 2 UI Sync & Recomputation ----------
function syncPage2UiFromState() {
  const a = state.actual;
  if ($('p2-project-name') && document.activeElement !== $('p2-project-name')) $('p2-project-name').value = state.projectName || '';
  const isSr = a.rectType === 'sr';

  $('in-np').value = a.Np;
  $('in-ns').value = a.Ns;
  $('in-n').value = a.N;
  $('in-lm').value = a.Lm_uH;
  $('in-lr').value = a.Lr_uH;
  $('in-cr').value = a.Cr_nF;
  $('in-co').value = a.Co_uF;

  document.querySelectorAll('[data-p2-craux]').forEach(b => b.classList.toggle('active', (b.dataset.p2Craux === 'on') === !!a.crAuxEnabled));
  $('p2-craux-fields').style.display = a.crAuxEnabled ? 'grid' : 'none';
  $('in-craux').value = a.CrAux_nF || 0;
  $('in-craux-vthresh').value = a.crAuxVThresh ?? 12;
  $('in-craux-ron').value = Math.round((a.rAuxSwOn ?? 0.045) * 1000);

  if (a.core) {
    $('in-core-ae').value = a.core.ae;
    $('in-core-ve').value = a.core.ve;
    $('in-core-le').value = a.core.le;
    $('in-core-bsat').value = a.core.bSat;
  }
  $('in-rac-pri').value = a.rAcPri;
  $('in-rac-sec').value = a.rAcSec;
  $('in-esr-co').value = a.esrCo;

  $('in-ilm-neg').value = a.ilmNegTarget || 0;
  $('chk-td-auto').checked = a.deadTimeAuto !== false;
  for (const id of ['range-td21', 'num-td21', 'range-td12', 'num-td12']) $(id).disabled = a.deadTimeAuto !== false;
  $('range-td21').value = Math.min(500, Math.max(15, a.td21_ns));
  $('num-td21').value = a.td21_ns;
  $('range-td12').value = Math.min(350, Math.max(15, a.td12_ns));
  $('num-td12').value = a.td12_ns;

  // Direct Primary Switch Parameters (all 12 fields)
  $('in-sw-rdson').value = +(a.sw1.rdsOn25 * 1000).toFixed(1);
  $('in-sw-tc').value = +((a.sw1.tempCoeff ?? 0.0065) * 100).toFixed(2);
  $('in-sw-tj').value = a.tjSwitch;
  $('in-sw1-cotr').value = a.sw1.coTr;
  $('in-sw2-cotr').value = a.sw2.coTr;
  $('in-sw-coer').value = a.sw1.coEr;
  $('in-sw-qg').value = a.sw1.qg;
  $('in-sw-vgs').value = a.sw1.vgs ?? 10;
  $('in-sw-tf').value = a.sw1.tf;
  $('in-sw-vsd').value = a.sw1.vsd;
  $('in-sw-qrr').value = a.sw1.qrr;
  $('in-sw-tonsw').value = a.sw1.tonSw ?? 12;

  // Direct Secondary Rectifier Parameters (SR MOS / Diode)
  document.querySelectorAll('[data-rect-type]').forEach(b => b.classList.toggle('active', b.dataset.rectType === a.rectType));
  $('p2-lbl-cdssr').textContent = isSr ? 'Cds_sr' : 'Cd';
  $('p2-lbl-vrated').textContent = isSr ? 'SR 耐壓' : '二極體耐壓';
  $('in-rect-cd').value = a.rect.cd;
  $('in-rect-vrated').value = a.rectVMaxRated;
  $('in-rect-derate').value = a.rectDeratingPct;
  $('p2-sr-params-row').style.display = isSr ? 'grid' : 'none';
  $('p2-diode-params-row').style.display = isSr ? 'none' : 'grid';
  if (isSr) {
    $('in-rect-rdson').value = +((a.rect.rdsOn25 ?? 0.0042) * 1000).toFixed(2);
    $('in-rect-qg').value = a.rect.qg ?? 30;
    $('in-rect-tj').value = a.tjRect;
  } else {
    $('in-rect-vf').value = a.rect.vf ?? 0.72;
    $('in-rect-rd').value = +((a.rect.rd ?? 0.015) * 1000).toFixed(1);
    $('in-rect-qrr').value = a.rect.qrr ?? 25;
  }

  document.querySelectorAll('[data-p2-control-mode]').forEach(b => b.classList.toggle('active', b.dataset.p2ControlMode === a.controlMode));
  $('p2-fs-nom').value = a.fsNom;
  $('p2-fs-min').value = a.fsMin;
  $('p2-fs-max').value = a.fsMax;
  $('p2-fs-min').disabled = a.controlMode === 'fixed_freq';
  $('p2-fs-max').disabled = a.controlMode === 'fixed_freq';

  syncPage2OpBar();
  updatePage2OptimalHintsAndBanner();
}

function syncPage2OpBar() {
  const rVin = $('range-op-vin');
  rVin.min = state.spec.vinMin;
  rVin.max = state.spec.vinMax;
  state.opVin = Math.min(state.spec.vinMax, Math.max(state.spec.vinMin, state.opVin));
  rVin.value = state.opVin;
  $('val-op-vin').textContent = `${Math.round(state.opVin)} V`;

  const peakMax = Math.max(100, Math.round(state.spec.peakLoadPct || 100));
  const rLoad = $('range-op-load');
  rLoad.max = peakMax;
  state.opLoadPct = Math.min(peakMax, Math.max(10, state.opLoadPct));
  rLoad.value = state.opLoadPct;
  $('val-op-load').textContent = state.opLoadPct > 100 ? `${state.opLoadPct}% (Peak)` : `${state.opLoadPct}%`;
  const btnPeak = $('p2-btn-load-peak');
  if (btnPeak) {
    btnPeak.style.display = peakMax > 100 ? 'inline-flex' : 'none';
    btnPeak.textContent = `Peak ${peakMax}%`;
  }

  const pdoWrap = $('p2-pdo-select-wrap');
  const pdoSel = $('p2-select-pdo');
  if (state.spec.outputMode === 'multi' && state.spec.pdos.length > 0) {
    pdoWrap.style.display = 'flex';
    pdoSel.innerHTML = '';
    state.spec.pdos.forEach((p, idx) => {
      const opt = document.createElement('option');
      opt.value = idx;
      opt.textContent = p.label || `${p.vo}V / ${p.io}A`;
      pdoSel.appendChild(opt);
    });
    state.activePdoIndex = Math.min(state.activePdoIndex, state.spec.pdos.length - 1);
    pdoSel.value = state.activePdoIndex;
  } else {
    pdoWrap.style.display = 'none';
  }
}

function updatePage2OptimalHintsAndBanner() {
  const optS = state.optResult?.optimal?.synth;
  if (!optS) return;

  $('hint-n').textContent = `建議 ${optS.N.toFixed(2)}`;
  $('hint-lm').textContent = `建議 ${optS.Lm_uH}`;
  $('hint-lr').textContent = `建議 ${optS.Lr_uH}`;
  $('hint-cr').textContent = `建議 ${optS.Cr_nF}`;
  if ($('hint-craux')) $('hint-craux').textContent = optS.CrAux_nF > 0 ? `建議 ${optS.CrAux_nF}` : '';
  $('hint-co').textContent = `建議 ${optS.Co_uF}`;
  $('hint-td21').textContent = `建議 ${optS.td21_ns}`;
  $('hint-td12').textContent = `建議 ${optS.td12_ns}`;

  const a = state.actual;
  const diffs = [];
  if (Math.abs(a.N - optS.N) > 0.02) diffs.push(`N (${a.N} vs ${optS.N})`);
  if (Math.abs(a.Lm_uH - optS.Lm_uH) > 0.5) diffs.push(`Lm (${a.Lm_uH} vs ${optS.Lm_uH}µH)`);
  if (Math.abs(a.Lr_uH - optS.Lr_uH) > 0.05) diffs.push(`Lr (${a.Lr_uH} vs ${optS.Lr_uH}µH)`);
  if (Math.abs(a.Cr_nF - optS.Cr_nF) > 0.05) diffs.push(`Cr (${a.Cr_nF} vs ${optS.Cr_nF}nF)`);
  if (a.crAuxEnabled && Math.abs((a.CrAux_nF || 0) - (optS.CrAux_nF || 0)) > 0.5) {
    diffs.push(`Cr_aux (${a.CrAux_nF} vs ${optS.CrAux_nF || 0}nF)`);
  }
  if (Math.abs(a.Co_uF - optS.Co_uF) > 1) diffs.push(`Co (${a.Co_uF} vs ${optS.Co_uF}µF)`);
  if (Math.abs(a.td21_ns - optS.td21_ns) > 1) diffs.push(`td21 (${a.td21_ns} vs ${optS.td21_ns}ns)`);
  if (Math.abs(a.rect.cd - state.spec.rect.cd) > 1) {
    const capName = a.rectType === 'sr' ? 'Cds_sr' : 'Cd';
    diffs.push(`${capName} (${a.rect.cd} vs ${state.spec.rect.cd}pF)`);
  }

  const banner = $('p2-sync-banner');
  if (diffs.length > 0) {
    banner.classList.add('modified');
    $('p2-sync-text').innerHTML = `<strong>實選零件模式（已調整）：</strong> ${diffs.join(' · ')} — 下方電壓、電流、S1 關斷瞬降、Lr-Cds_sr 振鈴與雙週期波形皆已即時重算。`;
  } else {
    banner.classList.remove('modified');
    $('p2-sync-text').innerHTML = `目前數值與<strong>頁面 1 理論最佳值</strong>一致。請在左側自由修改實際料號數值（含開關參數、Cds_sr、Cr / Cr_aux、變壓器規格）以檢視雙週期波形與應力變化。`;
  }
}

function recomputePage2() {
  syncPage2OpBar();
  updatePage2OptimalHintsAndBanner();

  const params = getVerifyEngineParams();
  const { vo, ioMax, label } = getActiveVoIo();
  const io = Math.max(0.05, ioMax * (state.opLoadPct / 100));

  const res = solveOperatingPoint(params, {
    vin: state.opVin,
    vo,
    io,
    includeWaveforms: true
  });
  state.lastResult = res;
  if (state.actual.deadTimeAuto !== false) {
    state.actual.td21_ns = Math.round(res.timing.td21_ns);
    state.actual.td12_ns = Math.round(res.timing.td12_ns);
    $('range-td21').value = Math.min(500, Math.max(15, state.actual.td21_ns));
    $('num-td21').value = state.actual.td21_ns;
    $('range-td12').value = Math.min(350, Math.max(15, state.actual.td12_ns));
    $('num-td12').value = state.actual.td12_ns;
  }

  state.lastDtSweep = sweepDeadTime21(params, res);
  state.lastZvsMatrix = computeZvsMatrix(params, vo, ioMax);
  state.lastEffCurves = sweepLoadEfficiency(params, vo, ioMax);
  state.lastPdoResults = state.spec.outputMode === 'multi' ? evaluateAllPdos(params, state.opVin) : [];

  const secCapName = params.rect.type === 'sr' ? 'Cds_sr' : 'Cd';

  $('op-active-badge').textContent = `${label} × ${state.opLoadPct}% (${(vo * io).toFixed(1)} W) @ ${Math.round(state.opVin)}V · ${res.timing.modeReason || res.timing.opMode}`;

  renderAhbSchematic($('p2-schematic-container'), params, res, focusSidebarSection, { showFormulas: shouldShowFormulas(), inlineVault: getUnlockedFormulas()?.inline || null });

  const tdMinStr = res.zvs.s1.tdMin !== null ? `${Math.round(res.zvs.s1.tdMin * 1e9)} ns` : '無法達成';
  const tdMaxStr = res.zvs.s1.tdMax !== null ? `${Math.round(res.zvs.s1.tdMax * 1e9)} ns` : '—';
  const tdRecStr = res.zvs.s1.tdRecommended !== null ? `${Math.round(res.zvs.s1.tdRecommended * 1e9)} ns` : '—';
  $('dt-quick-summary').innerHTML = `
    <strong>實選零件 S1 安全 ZVS 窗：</strong> [${tdMinStr} ~ ${tdMaxStr}]<br/>
    <strong>建議 td21：</strong> <span class="mono">${tdRecStr}</span> ｜
    <strong>死區損耗：</strong> <span class="mono">${res.losses.pDtTotal.toFixed(2)} W</span>
  `;

  $('cd-reflect-note').innerHTML = `
    <strong>${fmtInlineRefl(secCapName) ? `反射電容 ${fmtInlineRefl(secCapName)}：` : '一次側等效反射電容：'}</strong>
    <span class="mono"><strong>${res.capacitances.cdReflected_pF.toFixed(1)} pF</strong></span>
    （佔 ZVS 總電容 <span class="mono">${res.capacitances.cdSharePct.toFixed(1)}%</span>）<br/>
    <strong>S1 關斷瞬降 ΔiLr：</strong> <span class="mono">-${res.currents.iLrDropAfterS1Off.toFixed(2)} A</span> ｜
    <strong>導通步階 iSec：</strong> <span class="mono">${res.currents.iSecStepAtSrOn.toFixed(2)} A</span> (@${res.srCheck.tSrOn_ns.toFixed(0)}ns)<br/>
    <strong>Lr–${secCapName} 振鈴：</strong> <span class="mono">${res.srCheck.fRing_MHz.toFixed(2)} MHz</span> ｜
    <strong>過衝：</strong> <span class="mono">+${res.srCheck.overshootV.toFixed(1)} V</span>
  `;

  // KPI Strip
  $('kpi-eff').textContent = `${res.losses.efficiency.toFixed(2)}%`;
  $('kpi-loss').textContent = `Ploss = ${res.losses.pLossTotal.toFixed(2)} W (Pin ${res.losses.pIn.toFixed(1)} W)`;

  const s1LblOverride = res.timing.tDcm_us > 0.05 && res.zvs.s1.zvsStatus === 'partial' ? 'DCM VALLEY' : null;
  $('kpi-s1-badge').innerHTML = statusBadgeHtml(res.zvs.s1.zvsStatus, s1LblOverride);
  $('kpi-s1-sub').textContent = res.zvs.s1.zvsStatus === 'full'
    ? `Vds1_on = 0 V · 裕度 ${res.zvs.s1EnergyMarginRatio.toFixed(2)}×`
    : `Vds1_on = ${res.zvs.s1.vDs1On.toFixed(0)} V · SwOn ${res.losses.pS1On.toFixed(2)} W`;

  $('kpi-s2-badge').innerHTML = statusBadgeHtml(res.zvs.s2.zvsStatus);
  $('kpi-s2-sub').textContent = res.zvs.s2.zvsStatus === 'full'
    ? `Vds2_on = 0 V · td12_min ${res.zvs.s2.tdMin ? Math.round(res.zvs.s2.tdMin * 1e9) : '--'} ns`
    : `Vds2_on = ${res.zvs.s2.vDs2On.toFixed(0)} V · SwOn ${res.losses.pS2On.toFixed(2)} W`;

  $('kpi-fs').textContent = `${res.timing.fs_kHz.toFixed(1)} kHz`;
  if ($('kpi-op-mode')) $('kpi-op-mode').innerHTML = opModeBadgeHtml(res.timing.opMode, res.timing.modeReason);
  const dcmTag = res.timing.tDcm_us > 0.05 ? ` · DCM 閒置 ${res.timing.tDcm_us.toFixed(1)}µs` : '';
  const crAuxTag = res.crAux?.active ? ` · Cr_aux ON (${res.crAux.crEff_nF.toFixed(0)}nF)` : '';
  $('kpi-duty').textContent = `D = ${(res.timing.D * 100).toFixed(1)}% · fr = ${res.timing.fr_kHz.toFixed(1)} kHz${dcmTag}${crAuxTag}`;

  renderPage2KeyVoltagesCurrents(res, params);
  renderZvsTabDetails(res, params);
  renderLossTabDetails(res);
  renderBomAndMagneticsTables(res, params);
  renderPage2VisibleCharts();
  renderFormulaPanels();
  scheduleLocalAutoSave();
}

function renderPage2VisibleCharts() {
  if (state.activePage !== 'page-verify') return;
  const res = state.lastResult;
  if (!res) return;

  if (state.activeTab === 'tab-waveforms') {
    drawSteadyStateWaveforms($('canvas-waveforms'), res, state.waveformHoverFrac);
    drawDeadTimeZoomChart($('canvas-wf-dt-zoom'), res, state.actual, state.dtZoomHover);
  } else if (state.activeTab === 'tab-zvs') {
    drawDeadTimeSweepChart($('canvas-dt-sweep'), state.lastDtSweep, state.actual.td21_ns, res.opPoint.vin);
    drawDeadTimeZoomChart($('canvas-dt-zoom'), res, state.actual, state.dtZoomHover);
  } else if (state.activeTab === 'tab-losses') {
    drawLossBreakdownChart($('canvas-loss-bars'), res.losses);
    drawEfficiencyCurves($('canvas-eff-curves'), state.lastEffCurves);
  }
}

function renderPage2KeyVoltagesCurrents(res, params) {
  const v = res.voltages;
  const c = res.currents;
  const t = res.timing;
  const sr = res.srCheck;
  const secCapName = params.rect.type === 'sr' ? 'Cds_sr' : 'Cd';

  const dcmCaption = t.tDcm_us > 0.05 ? ` · DCM 閒置 ${t.tDcm_us.toFixed(1)}µs` : '';
  $('wf-period-caption').textContent = `[${t.modeReason || t.opMode}] 2Ts = ${(t.Ts_us * 2).toFixed(2)} µs (${t.fs_kHz.toFixed(1)} kHz${dcmCaption}) ｜ S1 關斷 ΔiLr=-${c.iLrDropAfterS1Off.toFixed(2)}A · f_ring(${secCapName})=${sr.fRing_MHz.toFixed(1)}MHz`;

  const srBadge = sr.passed
    ? `<span class="badge badge-ok">● 合規 (≤${sr.vAllowed.toFixed(0)}V)</span>`
    : `<span class="badge badge-err">▲ 超出降額上限 ${sr.vAllowed.toFixed(0)}V</span>`;

  $('table-key-voltages').innerHTML = `
    <thead>
      <tr><th>節點電壓項目</th><th class="num">數值</th><th>說明 / 檢核</th></tr>
    </thead>
    <tbody>
      <tr><td>開關節點峰值 Vsw_max (Vds1 / Vds2)</td><td class="num"><strong>${v.vDsMax.toFixed(1)} V</strong></td><td>等於輸入母線 Vin</td></tr>
      <tr><td>S1 導通瞬間殘留電壓 Vds1_on</td><td class="num"><strong>${res.zvs.s1.vDs1On.toFixed(1)} V</strong></td><td>${statusBadgeHtml(res.zvs.s1.zvsStatus)}</td></tr>
      <tr><td>S2 導通瞬間殘留電壓 Vds2_on</td><td class="num"><strong>${res.zvs.s2.vDs2On.toFixed(1)} V</strong></td><td>${statusBadgeHtml(res.zvs.s2.zvsStatus)}</td></tr>
      <tr><td>諧振電容平均電壓 VCr_avg</td><td class="num"><strong>${v.vCrAvg.toFixed(1)} V</strong></td><td>峰／谷 ${v.vCrMax.toFixed(1)} / ${v.vCrMin.toFixed(1)} V (Δ${v.vCrRipplePP.toFixed(1)}Vpp)</td></tr>
      <tr><td>二次側平台反壓 Vds_sr (理想)</td><td class="num"><strong>${v.vDiodeMax.toFixed(1)} V</strong></td><td>S1 導通時之穩態反射反壓</td></tr>
      <tr><td>二次側實際峰值 Vds_sr_peak (含振鈴)</td><td class="num"><strong>${v.vDiodePeakWithRing.toFixed(1)} V</strong></td><td>+${v.vDiodeOvershoot.toFixed(1)}V (${secCapName} @ ${sr.fRing_MHz.toFixed(1)}MHz) ${srBadge}</td></tr>
      <tr><td>輸出電壓 Vo 與預估漣波 ΔVo</td><td class="num"><strong>${res.opPoint.vo.toFixed(2)} V</strong></td><td>預估漣波 ≈ ${v.vOutRipplePP_mV.toFixed(1)} mVpp</td></tr>
    </tbody>
  `;

  $('table-key-currents').innerHTML = `
    <thead>
      <tr><th>支路電流項目</th><th class="num">數值</th><th>說明 / 檢核</th></tr>
    </thead>
    <tbody>
      <tr><td>一次側諧振電流有效值 Ipri_rms (iLr)</td><td class="num"><strong>${c.iPriRms.toFixed(2)} A</strong></td><td>峰值 +${c.iPriPk.toFixed(2)} / ${c.iPriMin.toFixed(2)} A (含振鈴)</td></tr>
      <tr><td>激磁電流峰值／負向谷值 Im_max / min</td><td class="num"><strong>+${c.iLmMax.toFixed(2)} / ${c.iLmMin.toFixed(2)} A</strong></td><td>平均 ${c.iLmAvg.toFixed(2)} A (ΔIm=${(c.iLmMax - c.iLmMin).toFixed(2)}A)</td></tr>
      <tr><td>高側開關 S1 電流 Is1_rms / 關斷 Ioff1</td><td class="num"><strong>${c.iS1Rms.toFixed(2)} / ${c.iS1Off.toFixed(2)} A</strong></td><td>S1 導通區間 [0, ton1]</td></tr>
      <tr><td>S1 關斷後瞬降電流 iLr(td12) / ΔiLr</td><td class="num"><strong>${c.iLrAfterS1Off.toFixed(2)} A (-${c.iLrDropAfterS1Off.toFixed(2)} A)</strong></td><td>${secCapName} 放電抽流造成，SR 於 ${sr.tSrOn_ns.toFixed(0)}ns 導通</td></tr>
      <tr><td>低側開關 S2 電流 Is2_rms / 關斷 Ioff2</td><td class="num"><strong>${c.iS2Rms.toFixed(2)} / ${c.iS2Off.toFixed(2)} A</strong></td><td>負向 Ioff2 驅動 S1 ZVS</td></tr>
      <tr><td>二次側整流電流 Isec_rms / 峰值 / 步階</td><td class="num"><strong>${c.iSecRms.toFixed(2)} / ${c.iSecPk.toFixed(2)} A</strong></td><td>導通瞬間步階 ${c.iSecStepAtSrOn.toFixed(2)}A · ${t.secReachedZcs ? '● ZCS' : '▲ 非 ZCS'}</td></tr>
      <tr><td>二次側平均輸出電流 Isec_avg (Io)</td><td class="num"><strong>${c.iSecAvg.toFixed(3)} A</strong></td><td>目標負載 ${res.opPoint.io.toFixed(2)} A · Ico=${c.iCoRms.toFixed(2)}A</td></tr>
    </tbody>
  `;
}

function renderZvsTabDetails(res, params) {
  const cap = res.capacitances;
  const secCapName = params.rect.type === 'sr' ? 'Cds_sr' : 'Cd';
  const tot = Math.max(1e-6, cap.cTotal_pF);
  const segs = [
    { name: 'Cds1', val: cap.cds1_pF, color: '#1D4ED8' },
    { name: 'Cds2', val: cap.cds2_pF, color: '#3B82F6' },
    { name: fmtInlineRefl(secCapName) || `${secCapName} 反射`, val: cap.cdReflected_pF, color: '#0D9488' }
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
      <tr><th>ZVS 與 ${secCapName} 關鍵指標</th><th class="num">計算值</th><th class="num">備註 / 門檻</th></tr>
    </thead>
    <tbody>
      <tr><td>總等效節點電容 Ceq (tr)</td><td class="num">${cap.cTotal_pF.toFixed(1)} pF</td><td class="num">${fmtInlineRefl(secCapName) ? `含 ${fmtInlineRefl(secCapName)}=${cap.cdReflected_pF.toFixed(1)} pF` : `含二次反射 ${cap.cdReflected_pF.toFixed(1)} pF`}</td></tr>
      <tr><td>S1 ZVS 所需最小負向電流</td><td class="num">${res.zvs.iZvs1MinReq.toFixed(2)} A</td><td class="num">實際 |iLr|=${res.zvs.iZvs1Actual.toFixed(2)} A</td></tr>
      <tr><td>S1 電感可用儲能 vs 需求</td><td class="num">${res.zvs.s1EnergyAvail_uJ.toFixed(1)} µJ</td><td class="num">需求 ${res.zvs.s1EnergyReq_uJ.toFixed(1)} µJ (${res.zvs.s1EnergyMarginRatio.toFixed(2)}×)</td></tr>
      <tr><td>S1 安全死區窗 [td21_min, max]</td><td class="num">${s1.tdMin !== null ? Math.round(s1.tdMin * 1e9) : '--'} ~ ${s1.tdMax !== null ? Math.round(s1.tdMax * 1e9) : '∞'} ns</td><td class="num">目前 ${params.td21_ns} ns</td></tr>
      <tr><td>S2 安全死區窗 [td12_min, max]</td><td class="num">${s2.tdMin !== null ? Math.round(s2.tdMin * 1e9) : '--'} ~ ${s2.tdMax !== null ? Math.round(s2.tdMax * 1e9) : '∞'} ns</td><td class="num">目前 ${params.td12_ns} ns</td></tr>
      <tr><td>Lr–${secCapName} 振鈴頻率 / 阻尼損耗</td><td class="num">${res.srCheck.fRing_MHz.toFixed(2)} MHz</td><td class="num">過衝 +${res.srCheck.overshootV.toFixed(1)}V · ${res.losses.pCdsSrRing.toFixed(3)} W</td></tr>
    </tbody>
  `;

  const advices = [];
  if (s1.zvsStatus === 'full') {
    advices.push({
      level: 'ok',
      tag: 'S1 ZVS',
      text: `實選零件在目前工況已達成高側 S1 完整零電壓切換（Vds1_on = 0V）。安全死區窗為 ${Math.round(s1.tdMin * 1e9)}–${s1.tdMax ? Math.round(s1.tdMax * 1e9) : '∞'} ns。`
    });
  } else if (s1.lostZvsByOvershoot) {
    advices.push({
      level: 'err',
      tag: 'td21 過長',
      text: `Dead Time td21 (${params.td21_ns} ns) 超過上限 ${Math.round(s1.tdMax * 1e9)} ns！負向電流歸零後 Vsw 反彈下降造成失鎖（殘留 ${s1.vDs1On.toFixed(0)}V）。建議縮短至 ${Math.round(s1.tdRecommended * 1e9)} ns。`
    });
  } else if (s1.reachedZvsEver && s1.tdMin !== null) {
    advices.push({
      level: 'warn',
      tag: 'td21 過短',
      text: `電感儲能足以達成 ZVS，但目前 td21 (${params.td21_ns} ns) 短於最小轉態時間 ${Math.round(s1.tdMin * 1e9)} ns（受總等效節點電容 ${fmtInlineCeq(secCapName) ? `${fmtInlineCeq(secCapName)}=` : ''}${cap.cTotal_pF.toFixed(1)}pF 影響），殘留電壓 ${s1.vDs1On.toFixed(0)}V 且激發較大二次側振鈴過衝 (+${res.srCheck.overshootV.toFixed(1)}V)。建議調增至 ${Math.round(s1.tdRecommended * 1e9)} ns。`
    });
  } else {
    advices.push({
      level: 'err',
      tag: '能量不足',
      text: `負向激磁電流不足（實際 ${res.zvs.iZvs1Actual.toFixed(2)}A < 需求 ${res.zvs.iZvs1MinReq.toFixed(2)}A），Vsw 最高僅升至 ${s1.vSwPeakEver.toFixed(0)}V。建議調低 Lm 或改用較低 Cds / ${secCapName} 元件。`
    });
  }

  if (!res.srCheck.passed) {
    advices.push({
      level: 'err',
      tag: 'SR 耐壓',
      text: `二次側實際峰值電壓 ${res.srCheck.vPeak.toFixed(1)}V（含 Lr–${secCapName} 振鈴 +${res.srCheck.overshootV.toFixed(1)}V）已超過降額上限 ${res.srCheck.vAllowed.toFixed(0)}V (${fmtInlineDerate(res.srCheck.deratingPct, res.srCheck.vRated)})！請提高匝比 N、加裝 RC Snubber 或改選更高耐壓 SR MOSFET。`
    });
  }

  if (res.zvs.secClampedDuringTd21) {
    advices.push({
      level: 'warn',
      tag: '非 ZCS',
      text: `實選 Cr (${params.Cr_nF} nF) / Lr (${params.Lr_uH} µH) 使二次側於 S2 關斷時仍未歸零，僅能靠漏感 Lr 換向。建議減小 Cr 以提高諧振頻率 fr。`
    });
  }

  if (cap.cdSharePct > 18) {
    advices.push({
      level: 'warn',
      tag: `${secCapName} 影響`,
      text: `二次側反射電容 ${fmtInlineRefl(secCapName) ? `${fmtInlineRefl(secCapName)} = ` : ''}${cap.cdReflected_pF.toFixed(1)} pF 佔總 ZVS 節點電容 ${cap.cdSharePct.toFixed(1)}%，顯著拉長 td21_min 並於 CH2/CH4 產生 ${res.srCheck.fRing_MHz.toFixed(1)} MHz 寄生振鈴（過衝 +${res.srCheck.overshootV.toFixed(1)}V）。`
    });
  }

  if (params.sw1.vsd >= 1.8 && res.losses.pDtTotal > 0.35) {
    advices.push({
      level: 'warn',
      tag: '高 Vsd',
      text: `主開關第三象限 / 體二極體壓降較高（Vsd = ${params.sw1.vsd}V），目前 Dead-Time 損耗達 ${res.losses.pDtTotal.toFixed(2)}W，建議將 td21/td12 貼近 td_min + 15ns。`
    });
  }

  if (res.magnetics.saturated) {
    advices.push({
      level: 'err',
      tag: '磁芯飽和',
      text: `峰值磁通密度 Bpeak = ${res.magnetics.bPeak_T.toFixed(3)} T 逼近飽和上限 (${res.magnetics.bSat_T} T)！請增加實際 Np 或改用更大磁芯。`
    });
  }

  $('zvs-advice-list').innerHTML = advices.map(a => `
    <div class="advice-item ${a.level}">
      <span class="advice-tag">${a.tag}</span>
      <span>${a.text}</span>
    </div>
  `).join('');

  // Line x Load ZVS Heatmap Matrix (includes Peak Load & CrM/DCM mode)
  const mat = state.lastZvsMatrix;
  let html = `<thead><tr><th>Vin \\ Load</th>${mat.loadPcts.map(p => `<th>${p > 100 ? `Peak ${p}%` : `${p}%`}</th>`).join('')}</tr></thead><tbody>`;
  for (const row of mat.rows) {
    html += `<tr><th>${row.vin} V</th>`;
    for (const c of row.cells) {
      const cls = c.s1Status === 'full' ? 'zvs-cell-full' : c.s1Status === 'partial' ? 'zvs-cell-partial' : 'zvs-cell-hard';
      const lbl = c.s1Status === 'full'
        ? `${c.opMode} · ZVS`
        : c.s1Status === 'partial'
          ? (c.tDcm_us > 0.05 ? `DCM VALLEY` : `${c.opMode} PART`)
          : `${c.opMode} HARD`;
      html += `<td class="${cls}"><strong>${lbl}</strong><span class="zvs-cell-sub">${c.fs_kHz.toFixed(0)}kHz · ${c.eff.toFixed(1)}%</span></td>`;
    }
    html += '</tr>';
  }
  html += '</tbody>';
  $('table-zvs-matrix').innerHTML = html;
}

function renderLossTabDetails(res) {
  $('loss-total-caption').textContent = `總損耗: ${res.losses.pLossTotal.toFixed(2)} W ｜ 輸出: ${res.opPoint.pOut.toFixed(1)} W ｜ 效率: ${res.losses.efficiency.toFixed(2)}%`;

  const pdoBlock = $('pdo-summary-block');
  if (state.spec.outputMode === 'multi' && state.lastPdoResults.length > 0) {
    pdoBlock.style.display = 'flex';
    let html = `
      <thead>
        <tr>
          <th>PDO 組態</th>
          <th>模式</th>
          <th class="num">Po (W)</th>
          <th class="num">fs (kHz)</th>
          <th class="num">D (%)</th>
          <th class="num">Cr_eff</th>
          <th class="num">Vsr_pk</th>
          <th class="num">Ipri_rms</th>
          <th>S1 ZVS</th>
          <th>二次 ZCS</th>
          <th class="num">總損耗</th>
          <th class="num">效率 η</th>
        </tr>
      </thead><tbody>`;
    state.lastPdoResults.forEach(p => {
      const isActive = p.idx === state.activePdoIndex;
      const crCell = p.crAuxActive
        ? `<span class="badge badge-ok" title="低壓並聯 Cr_aux 已投入">${p.crEff_nF.toFixed(0)} nF (+Aux)</span>`
        : `${p.crEff_nF.toFixed(0)} nF`;
      html += `
        <tr class="clickable-row ${isActive ? 'active-row' : ''}" data-pdo-idx="${p.idx}">
          <td><strong>${p.label}</strong></td>
          <td>${opModeBadgeHtml(p.opMode, p.modeReason)}</td>
          <td class="num">${p.pOut.toFixed(1)}</td>
          <td class="num">${p.fs_kHz.toFixed(1)}</td>
          <td class="num">${(p.D * 100).toFixed(1)}%</td>
          <td class="num">${crCell}</td>
          <td class="num">${p.vDiodePeak.toFixed(1)} V</td>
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
        recomputePage2();
      });
    });
  } else {
    pdoBlock.style.display = 'none';
  }
}

function renderBomAndMagneticsTables(res, params) {
  const optS = state.optResult?.optimal?.synth;
  const c = res.currents;
  const v = res.voltages;
  const isSr = params.rect.type === 'sr';
  const secCapName = isSr ? 'Cds_sr' : 'Cd';
  const aux = res.crAux;

  const fmtDelta = (actualVal, optVal, unit = '') => {
    if (optVal === undefined || optVal === null) return '—';
    const diff = actualVal - optVal;
    if (Math.abs(diff) < 0.05) return `<span class="delta-tag">同建議 (${optVal}${unit})</span>`;
    const pct = (diff / Math.max(1e-9, optVal)) * 100;
    return `<span class="delta-tag changed">建議 ${optVal}${unit} (${pct > 0 ? '+' : ''}${pct.toFixed(1)}%)</span>`;
  };

  const secActualSpec = isSr
    ? `${res.srCheck.vRated}V · ${(params.rect.rdsOn25 * 1000).toFixed(1)}mΩ · Qg=${params.rect.qg}nC`
    : `${res.srCheck.vRated}V · Vf=${params.rect.vf}V · Rd=${((params.rect.rd || 0) * 1000).toFixed(0)}mΩ`;

  const rows = [
    ['高側開關 S1', `${(params.sw1.rdsOn25 * 1000).toFixed(0)}mΩ · Vgs ${params.sw1.vgs}V`, `Cds1=${params.sw1.coTr}pF · Qrr=${params.sw1.qrr}nC`, `Vds≥${(state.spec.vinMax * 1.25).toFixed(0)}V · Irms=${c.iS1Rms.toFixed(2)}A`, `${(res.losses.pS1On + res.losses.pS1Off + res.losses.pS1Cond + res.losses.pDt1).toFixed(2)} W`],
    ['低側開關 S2', `${(params.sw2.rdsOn25 * 1000).toFixed(0)}mΩ · Vgs ${params.sw2.vgs}V`, `Cds2=${params.sw2.coTr}pF · Vsd=${params.sw2.vsd}V`, `Vds≥${(state.spec.vinMax * 1.25).toFixed(0)}V · Irms=${c.iS2Rms.toFixed(2)}A`, `${(res.losses.pS2On + res.losses.pS2Off + res.losses.pS2Cond + res.losses.pDt2).toFixed(2)} W`],
    ['激磁電感 Lm', `${params.Lm_uH.toFixed(0)} µH (N=${params.N.toFixed(2)}:1)`, fmtDelta(params.Lm_uH, optS?.Lm_uH, 'µH'), `Ipk=${c.iLmMax.toFixed(2)}A, ΔI=${(c.iLmMax - c.iLmMin).toFixed(2)}A`, `${res.losses.pXfrmTotal.toFixed(2)} W`],
    ['諧振／漏感 Lr', `${params.Lr_uH.toFixed(1)} µH`, fmtDelta(params.Lr_uH, optS?.Lr_uH, 'µH'), `fr=${res.timing.fr_kHz.toFixed(1)}kHz, Irms=${c.iPriRms.toFixed(2)}A`, '計入變壓器'],
    ['主諧振電容 Cr', `${params.Cr_nF.toFixed(1)} nF`, fmtDelta(params.Cr_nF, optS?.Cr_nF, 'nF'), `Vpk=${v.vCrMax.toFixed(0)}V (Δ${v.vCrRipplePP.toFixed(1)}Vpp), Irms=${(aux?.active ? aux.iCrMainRms : c.iPriRms).toFixed(2)}A`, `${res.losses.pCrEsr.toFixed(3)} W`]
  ];

  if (params.crAuxEnabled && (params.CrAux_nF || 0) > 0) {
    const auxState = aux?.active
      ? `<span class="badge badge-ok">● ON (投入中 · Cr_eff=${aux.crEff_nF.toFixed(1)}nF)</span>`
      : `<span class="badge">○ OFF (門檻 Vo≤${aux?.vThresh ?? params.crAuxVThresh}V)</span>`;
    rows.push([
      '低壓並聯 Cr_aux + S_cr',
      `${params.CrAux_nF.toFixed(1)} nF (Rds=${Math.round((params.rAuxSwOn ?? 0.045) * 1000)}mΩ)`,
      fmtDelta(params.CrAux_nF, optS?.CrAux_nF, 'nF'),
      `${auxState} · Iaux=${(aux?.iCrAuxRms || 0).toFixed(2)}A`,
      '計入 Cr 支路'
    ]);
  }

  rows.push(
    [`二次側 ${isSr ? 'SR MOSFET' : 'Diode D'}`, secActualSpec, `${secCapName}=${params.rect.cd}pF · 耐壓 ${res.srCheck.vRated}V`, `Vpk=${v.vDiodePeakWithRing.toFixed(1)}V (≤${res.srCheck.vAllowed.toFixed(0)}V), Irms=${c.iSecRms.toFixed(2)}A`, `${res.losses.pRectTotal.toFixed(2)} W`],
    ['輸出電容 Co', `${params.Co_uF.toFixed(0)} µF`, fmtDelta(params.Co_uF, optS?.Co_uF, 'µF'), `Ico_rms=${c.iCoRms.toFixed(2)}A, ΔVo≈${v.vOutRipplePP_mV.toFixed(0)}mVpp`, `${res.losses.pCoEsr.toFixed(3)} W`],
    ['死區時間 td21 / td12', `${params.td21_ns} / ${params.td12_ns} ns`, fmtDelta(params.td21_ns, optS?.td21_ns, 'ns'), `S1=${res.zvs.s1.zvsStatus.toUpperCase()} / S2=${res.zvs.s2.zvsStatus.toUpperCase()}`, `${res.losses.pDtTotal.toFixed(2)} W`]
  );

  $('table-bom-stress').innerHTML = `
    <thead>
      <tr>
        <th>元件項目</th><th>頁面 2 實選值</th><th>與頁面 1 建議值對照</th><th>實測計算電氣應力</th><th class="num">預估損耗</th>
      </tr>
    </thead>
    <tbody>
      ${rows.map(r => `<tr><td><strong>${r[0]}</strong></td><td class="mono">${r[1]}</td><td>${r[2]}</td><td class="mono">${r[3]}</td><td class="num">${r[4]}</td></tr>`).join('')}
    </tbody>
  `;

  const m = res.magnetics;
  $('table-magnetics').innerHTML = `
    <thead>
      <tr>
        <th>磁芯規格 (Ae / Ve / le)</th><th class="num">Np / Ns</th><th class="num">峰值磁密 Bpeak / Bsat</th><th class="num">擺幅 ΔB</th><th class="num">估算氣隙 lg</th><th class="num">銅損 / 鐵損</th><th>狀態</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>${m.coreName}</strong> <span class="mono" style="font-size:11px; color:#64748B;">(${m.ae_mm2}mm² / ${m.ve_mm3}mm³ / ${m.le_mm}mm)</span></td>
        <td class="num">${params.Np} / ${params.Ns}</td>
        <td class="num">${m.bPeak_T.toFixed(3)} / ${m.bSat_T.toFixed(2)} T</td>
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
    tool: 'AHB Flyback Designer (2-Page)',
    version: '2.3',
    projectName: state.projectName || '',
    exportedAt: new Date().toISOString(),
    optObjective: state.optObjective,
    spec: state.spec,
    actual: state.actual
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const slug = (state.projectName || '').trim().replace(/[^\w\u4e00-\u9fa5-]+/g, '_');
  a.download = slug ? `${slug}.json` : `ahb-design-${Math.round((state.lastResult?.opPoint?.pOut || state.spec.vo * state.spec.io))}W.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function importJsonFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (parsed.spec && parsed.actual) {
        const sp = { ...parsed.spec };
        const ac = { ...parsed.actual };
        // Backward-compatibility migration for v2.1 JSON files
        if (sp.voRipple_mV == null) {
          sp.voRipple_mV = sp.voRipplePct != null ? Math.round((sp.vo || 20) * (sp.voRipplePct / 100) * 1000) : 200;
        }
        if (sp.peakLoadPct == null) sp.peakLoadPct = 120;
        if (!sp.core) sp.core = { ...findCorePreset(sp.coreId) };
        if (!ac.core) ac.core = { ...findCorePreset(ac.coreId) };
        if (sp.crAuxEnabled == null) sp.crAuxEnabled = false;
        if (sp.crAuxVThresh == null) sp.crAuxVThresh = 12;
        if (sp.rAuxSwOn == null) sp.rAuxSwOn = 0.045;
        if (ac.crAuxEnabled == null) ac.crAuxEnabled = false;
        if (ac.CrAux_nF == null) ac.CrAux_nF = 0;
        if (ac.crAuxVThresh == null) ac.crAuxVThresh = 12;
        if (ac.rAuxSwOn == null) ac.rAuxSwOn = 0.045;

        if (typeof parsed.projectName === 'string') state.projectName = parsed.projectName;
        state.spec = sp;
        state.actual = ac;
        state.optObjective = parsed.optObjective || 'efficiency';
        state.opVin = state.spec.vinNom;
        syncPage1UiFromState();
        runPage1Optimization(false);
        syncPage2UiFromState();
        recomputePage2();
      } else {
        alert('JSON 格式不相容，請使用本工具匯出的設定檔。');
      }
    } catch (_) {
      alert('JSON 格式解析失敗。');
    }
  };
  reader.readAsText(file);
}

function exportCsvBom() {
  const res = state.lastResult;
  if (!res) return;
  const a = state.actual;
  const secCapName = a.rectType === 'sr' ? 'Cds_sr' : 'Cd';
  const lines = [
    ['Category', 'Parameter', 'Value', 'Unit'],
    ['Project', 'Model / Project Name', (state.projectName || '—').replace(/,/g, ' '), ''],
    ['Operating Point', 'Conduction Mode', `${res.timing.opMode} (${res.timing.modeReason || ''})`, ''],
    ['Operating Point', 'Vin', res.opPoint.vin.toFixed(1), 'V'],
    ['Operating Point', 'Vo', res.opPoint.vo.toFixed(2), 'V'],
    ['Operating Point', 'Io', res.opPoint.io.toFixed(2), 'A'],
    ['Operating Point', 'Peak Load Spec', state.spec.peakLoadPct || 100, '%'],
    ['Operating Point', 'fs', res.timing.fs_kHz.toFixed(2), 'kHz'],
    ['Operating Point', 'DCM Idle Time', (res.timing.tDcm_us || 0).toFixed(2), 'us'],
    ['Operating Point', 'Duty D', (res.timing.D * 100).toFixed(2), '%'],
    ['Actual Parts', 'Turns Ratio N (Np:Ns)', `${a.N.toFixed(2)} (${a.Np}:${a.Ns})`, ':1'],
    ['Actual Parts', 'Transformer Core (Ae/Ve/le/Bsat)', `${res.magnetics.coreName} (${res.magnetics.ae_mm2}mm2 / ${res.magnetics.ve_mm3}mm3 / ${res.magnetics.le_mm}mm / ${res.magnetics.bSat_T}T)`, ''],
    ['Actual Parts', 'Lm', a.Lm_uH.toFixed(1), 'uH'],
    ['Actual Parts', 'Lr', a.Lr_uH.toFixed(2), 'uH'],
    ['Actual Parts', 'Cr (Main)', a.Cr_nF.toFixed(1), 'nF'],
    ['Actual Parts', 'Cr_aux (Low-Vo Parallel)', a.crAuxEnabled ? `${a.CrAux_nF.toFixed(1)} (${res.crAux.active ? 'ON' : 'OFF'} @ Vo<=${a.crAuxVThresh}V)` : 'Disabled', 'nF'],
    ['Actual Parts', 'Cr_eff (Active)', res.crAux.crEff_nF.toFixed(1), 'nF'],
    ['Actual Parts', 'Co', a.Co_uF.toFixed(0), 'uF'],
    ['Actual Parts', 'Switch Rds(on)25 / TempCoeff / Tj', `${(a.sw1.rdsOn25 * 1000).toFixed(1)}mOhm / ${(a.sw1.tempCoeff * 100).toFixed(2)}%/C / ${a.tjSwitch}C`, ''],
    ['Actual Parts', 'Cds1 / Cds2 / Cds(er)', `${a.sw1.coTr} / ${a.sw2.coTr} / ${a.sw1.coEr}`, 'pF'],
    ['Actual Parts', 'Qg / Vgs / tf / Vsd / Qrr / ton_sw', `${a.sw1.qg}nC / ${a.sw1.vgs}V / ${a.sw1.tf}ns / ${a.sw1.vsd}V / ${a.sw1.qrr}nC / ${a.sw1.tonSw}ns`, ''],
    ['Actual Parts', secCapName, a.rect.cd, 'pF'],
    ['Actual Parts', 'SR Voltage Rating (Derated)', `${res.srCheck.vRated} (${res.srCheck.vAllowed.toFixed(0)})`, 'V'],
    ['Actual Parts', 'td21 / td12', `${a.td21_ns} / ${a.td12_ns}`, 'ns'],
    ['Key Voltages', 'Vsw_max (Vds)', res.voltages.vDsMax.toFixed(1), 'V'],
    ['Key Voltages', 'Vds1_on / Vds2_on', `${res.zvs.s1.vDs1On.toFixed(1)} / ${res.zvs.s2.vDs2On.toFixed(1)}`, 'V'],
    ['Key Voltages', 'VCr_avg / max / min', `${res.voltages.vCrAvg.toFixed(1)} / ${res.voltages.vCrMax.toFixed(1)} / ${res.voltages.vCrMin.toFixed(1)}`, 'V'],
    ['Key Voltages', 'Vds_sr Ideal / Peak (w/ Ring)', `${res.voltages.vDiodeMax.toFixed(1)} / ${res.voltages.vDiodePeakWithRing.toFixed(1)}`, 'V'],
    ['Key Voltages', 'Vo Ripple PP', res.voltages.vOutRipplePP_mV.toFixed(1), 'mVpp'],
    ['Key Currents', 'Ipri_rms (iLr)', res.currents.iPriRms.toFixed(2), 'A'],
    ['Key Currents', 'Im_max / Im_min', `${res.currents.iLmMax.toFixed(2)} / ${res.currents.iLmMin.toFixed(2)}`, 'A'],
    ['Key Currents', 'Is1_rms / Is2_rms', `${res.currents.iS1Rms.toFixed(2)} / ${res.currents.iS2Rms.toFixed(2)}`, 'A'],
    ['Key Currents', 'Isec_rms / Isec_pk', `${res.currents.iSecRms.toFixed(2)} / ${res.currents.iSecPk.toFixed(2)}`, 'A'],
    ['Key Currents', 'Ico_rms', res.currents.iCoRms.toFixed(2), 'A'],
    ['Loss & Eff', 'Cds_sr Ringing Loss', res.losses.pCdsSrRing.toFixed(4), 'W'],
    ['Loss & Eff', 'Total Loss', res.losses.pLossTotal.toFixed(3), 'W'],
    ['Loss & Eff', 'Efficiency', res.losses.efficiency.toFixed(2), '%']
  ];
  const csv = '\uFEFF' + lines.map(r => r.join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const aEl = document.createElement('a');
  aEl.href = URL.createObjectURL(blob);
  aEl.download = `ahb-actual-verify-${Math.round(res.opPoint.pOut)}W.csv`;
  aEl.click();
  URL.revokeObjectURL(aEl.href);
}

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderOffscreenChartDataUrl(widthPx, heightPx, drawFn) {
  const wrap = document.createElement('div');
  wrap.style.cssText = `position:fixed; left:-9999px; top:0; width:${widthPx}px; height:${heightPx}px; pointer-events:none;`;
  const cv = document.createElement('canvas');
  wrap.appendChild(cv);
  document.body.appendChild(wrap);
  try {
    drawFn(cv);
    return cv.toDataURL('image/png');
  } finally {
    document.body.removeChild(wrap);
  }
}

function renderOffscreenSchematicSvg(params, res) {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'position:fixed; left:-9999px; top:0; width:960px; pointer-events:none;';
  document.body.appendChild(wrap);
  try {
    renderAhbSchematic(wrap, params, res, null, { showFormulas: false });
    const svg = wrap.querySelector('svg');
    return svg ? svg.outerHTML : '';
  } finally {
    document.body.removeChild(wrap);
  }
}

function buildFullEngineeringReport() {
  state.suppressReportFormulas = true;
  try {
  // Guarantee both Page 1 optimization and Page 2 verification results are up-to-date
  if (!state.optResult) {
    state.optResult = optimizeDesignFromSpec(state.spec, state.optObjective);
  }
  recomputePage2();

  const s = state.spec;
  const a = state.actual;
  const opt = state.optResult;
  const params = getVerifyEngineParams();
  const res = state.lastResult;
  const { vo, ioMax, label: activeOpLabel } = getActiveVoIo();
  const io = Math.max(0.05, ioMax * (state.opLoadPct / 100));

  const isSpecSr = s.rectType === 'sr';
  const isActSr = a.rectType === 'sr';
  const secCapAct = isActSr ? 'Cds_sr' : 'Cd';
  const nowStr = new Date().toLocaleString('zh-TW', { hour12: false });
  const projTitle = (state.projectName || '').trim() || '未命名專案';

  // Render high-res offscreen charts regardless of which page or tab is currently open
  const actualSvg = renderOffscreenSchematicSvg(params, res);
  const imgWaveforms = renderOffscreenChartDataUrl(900, 620, (cv) => drawSteadyStateWaveforms(cv, res, null));
  const imgDtZoom = renderOffscreenChartDataUrl(900, 290, (cv) => drawDeadTimeZoomChart(cv, res, a, null));
  const imgDtSweep = renderOffscreenChartDataUrl(900, 280, (cv) => drawDeadTimeSweepChart(cv, state.lastDtSweep, a.td21_ns, res.opPoint.vin));
  const imgLossBars = renderOffscreenChartDataUrl(450, 270, (cv) => drawLossBreakdownChart(cv, res.losses));
  const imgEffCurves = renderOffscreenChartDataUrl(450, 270, (cv) => drawEfficiencyCurves(cv, state.lastEffCurves));

  const outSpecDesc = s.outputMode === 'multi'
    ? s.pdos.map(p => `${p.vo}V/${p.io}A (${(p.vo * p.io).toFixed(0)}W)`).join('、')
    : `${s.vo} V / ${s.io} A (${(s.vo * s.io).toFixed(1)} W)`;
  const ctrlSpecDesc = s.controlMode === 'variable_freq'
    ? `CrM 變頻 (${s.fsMin}~${s.fsMax} kHz, 基準 ${s.fsNom} kHz) + 輕載/低壓 DCM`
    : `固定頻率 PWM (${s.fsNom} kHz)`;

  const specSecDesc = isSpecSr
    ? `SR MOSFET · 耐壓 ${s.rectVMaxRated}V (降額 ${s.rectDeratingPct}%) · Rds(on)=${(s.rect.rdsOn25 * 1000).toFixed(1)}mΩ · Cds_sr=${s.rect.cd}pF · Qg=${s.rect.qg}nC · Tj=${s.tjRect}°C`
    : `Schottky Diode · 耐壓 ${s.rectVMaxRated}V (降額 ${s.rectDeratingPct}%) · Vf=${s.rect.vf}V · Rd=${((s.rect.rd || 0) * 1000).toFixed(0)}mΩ · Cd=${s.rect.cd}pF · Qrr=${s.rect.qrr}nC`;

  const actSecDesc = isActSr
    ? `SR MOSFET · 耐壓 ${a.rectVMaxRated}V (降額 ${a.rectDeratingPct}%) · Rds(on)=${(a.rect.rdsOn25 * 1000).toFixed(1)}mΩ · Cds_sr=${a.rect.cd}pF · Qg=${a.rect.qg}nC · Tj=${a.tjRect}°C`
    : `Schottky Diode · 耐壓 ${a.rectVMaxRated}V (降額 ${a.rectDeratingPct}%) · Vf=${a.rect.vf}V · Rd=${((a.rect.rd || 0) * 1000).toFixed(0)}mΩ · Cd=${a.rect.cd}pF · Qrr=${a.rect.qrr}nC`;

  const ilmCtrlDesc = `${a.ilmNegTarget > 0 ? `固定 ILm_neg = ${a.ilmNegTarget} A` : `自動 (依 ZVS 需求 + 裕度 ${a.zvsMarginI} A)`} ｜ Dead Time ${a.deadTimeAuto !== false ? '由轉態自動決定' : '手動設定'} (td21=${a.td21_ns}ns / td12=${a.td12_ns}ns)`;

  // Ensure Page 1 DOM tables are freshly rendered so we can embed them directly
  renderPage1Results();

  const pdoReportBlock = (s.outputMode === 'multi' && state.lastPdoResults.length > 0)
    ? `<div class="rpt-sec rpt-avoid-break">
         <h2 class="rpt-sec-title">八、多組輸出 (USB-PD / PPS) 全工況評估總表 (@ Vin = ${Math.round(state.opVin)} V)</h2>
         <table class="rpt-table">${$('table-pdo-summary').innerHTML}</table>
       </div>`
    : '';

  const root = $('print-report-root');
  root.innerHTML = `
    <div class="rpt-header">
      <div>
        <h1>AHB Flyback 電源設計與完整計算驗證報告</h1>
        <div class="rpt-sub">不對稱半橋返馳式轉換器 · 規格輸入參數、最佳化建議、實選零件電氣應力、雙週期波形與損耗分析</div>
      </div>
      <div class="rpt-meta">
        <div class="rpt-model">型號 / 專案：${escHtml(projTitle)}</div>
        <div>報表產生時間：${escHtml(nowStr)}</div>
        <div>驗證測試工況：${escHtml(activeOpLabel)} × ${state.opLoadPct}% (${(vo * io).toFixed(1)}W) @ Vin=${Math.round(state.opVin)}V</div>
      </div>
    </div>

    <!-- Section 1: Complete Input Parameters (Spec + Actual) -->
    <div class="rpt-sec rpt-avoid-break">
      <h2 class="rpt-sec-title">一、輸入規格與實選零件參數總覽</h2>
      <div class="rpt-grid-2">
        <table class="rpt-kv-table">
          <thead><tr><th colspan="2">1A. 頁面 1 — 系統輸入規格與目標元件參數</th></tr></thead>
          <tbody>
            <tr><td>型號 / 專案名稱</td><td><strong>${escHtml(projTitle)}</strong></td></tr>
            <tr><td>輸入電壓 Vin (min / nom / max)</td><td class="num">${s.vinMin} / ${s.vinNom} / ${s.vinMax} Vdc</td></tr>
            <tr><td>輸出規格 (${s.outputMode === 'multi' ? '多組 PDO' : '單組固定'})</td><td>${escHtml(outSpecDesc)}</td></tr>
            <tr><td>Peak Load 峰值負載條件</td><td class="num">${s.peakLoadPct || 100}%</td></tr>
            <tr><td>控制架構與頻率範圍</td><td>${escHtml(ctrlSpecDesc)}</td></tr>
            <tr><td>漣波目標 ΔVo / ILm 負電流裕度</td><td class="num">${s.voRipple_mV} mVpp / ${s.zvsMarginI} A</td></tr>
            <tr><td>低壓並聯電容 Cr_aux 設定</td><td>${s.crAuxEnabled ? `啟用 (Vo ≤ ${s.crAuxVThresh}V, S_cr Rds=${Math.round((s.rAuxSwOn ?? 0.045) * 1000)}mΩ)` : '停用'}</td></tr>
            <tr><td>主開關 S1/S2 參數</td><td>Rds(on)=${(s.sw1.rdsOn25 * 1000).toFixed(1)}mΩ (${(s.sw1.tempCoeff * 100).toFixed(2)}%/°C, Tj=${s.tjSwitch}°C), Cds1/2=${s.sw1.coTr}/${s.sw2.coTr}pF, Co(er)=${s.sw1.coEr}pF, Qg=${s.sw1.qg}nC@${s.sw1.vgs}V, tf=${s.sw1.tf}ns, Vsd=${s.sw1.vsd}V, Qrr=${s.sw1.qrr}nC</td></tr>
            <tr><td>二次側整流元件參數</td><td>${escHtml(specSecDesc)}</td></tr>
            <tr><td>磁芯幾何與繞組/Co ESR</td><td>Ae=${s.core.ae}mm², Ve=${s.core.ve}mm³, le=${s.core.le}mm, Bsat=${s.core.bSat}T ｜ Rac_pri=${s.rAcPri}Ω, Rac_sec=${s.rAcSec}Ω, Co ESR=${s.esrCo}Ω</td></tr>
          </tbody>
        </table>

        <table class="rpt-kv-table">
          <thead><tr><th colspan="2">1B. 頁面 2 — 實選零件與控制驗證輸入參數</th></tr></thead>
          <tbody>
            <tr><td>實選變壓器匝數 Np : Ns (匝比 N)</td><td class="num">${a.Np} T : ${a.Ns} T (${a.N.toFixed(2)} : 1)</td></tr>
            <tr><td>實選激磁電感 Lm / 漏感 Lr</td><td class="num">${a.Lm_uH.toFixed(1)} µH / ${a.Lr_uH.toFixed(2)} µH (Lr/Lm=${((a.Lr_uH / a.Lm_uH) * 100).toFixed(1)}%)</td></tr>
            <tr><td>實選主諧振電容 Cr / 輸出電容 Co</td><td class="num">${a.Cr_nF.toFixed(1)} nF / ${a.Co_uF.toFixed(0)} µF (Co ESR=${a.esrCo}Ω)</td></tr>
            <tr><td>實選低壓並聯 Cr_aux</td><td>${a.crAuxEnabled ? `${a.CrAux_nF.toFixed(1)} nF (Vo ≤ ${a.crAuxVThresh}V, Rds=${Math.round((a.rAuxSwOn ?? 0.045) * 1000)}mΩ · 目前 ${res.crAux?.active ? 'ON' : 'OFF'})` : '停用'}</td></tr>
            <tr><td>實選磁芯 (Ae / Ve / le / Bsat)</td><td class="num">${a.core.ae} mm² / ${a.core.ve} mm³ / ${a.core.le} mm / ${a.core.bSat} T</td></tr>
            <tr><td>繞組交流電阻 Rac_pri / Rac_sec</td><td class="num">${a.rAcPri} Ω / ${a.rAcSec} Ω</td></tr>
            <tr><td>ILm 負電流控制與 Dead Time</td><td>${escHtml(ilmCtrlDesc)}</td></tr>
            <tr><td>實選主開關 S1/S2 參數</td><td>Rds(on)=${(a.sw1.rdsOn25 * 1000).toFixed(1)}mΩ (${(a.sw1.tempCoeff * 100).toFixed(2)}%/°C, Tj=${a.tjSwitch}°C), Cds1/2=${a.sw1.coTr}/${a.sw2.coTr}pF, Co(er)=${a.sw1.coEr}pF, Qg=${a.sw1.qg}nC@${a.sw1.vgs}V, tf=${a.sw1.tf}ns, Vsd=${a.sw1.vsd}V, Qrr=${a.sw1.qrr}nC</td></tr>
            <tr><td>實選二次側整流參數</td><td>${escHtml(actSecDesc)}</td></tr>
            <tr><td>控制頻率設定</td><td>${a.controlMode === 'variable_freq' ? `CrM 變頻 [${a.fsMin} ~ ${a.fsMax} kHz] (基準 ${a.fsNom} kHz)` : `定頻 PWM ${a.fsNom} kHz`}</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Section 2: Page 1 Spec Optimization & Full-Line + Peak Table -->
    <div class="rpt-sec rpt-avoid-break">
      <h2 class="rpt-sec-title">二、規格最佳化零件建議表與全輸入電壓 / Peak Load 檢核（最佳化目標：${state.optObjective === 'efficiency' ? '最高效率' : state.optObjective === 'size' ? '最小體積' : '寬 ZVS 裕度'}）</h2>
      <table class="rpt-table" style="margin-bottom:8px;">${$('p1-table-optimal-bom').innerHTML}</table>
      <table class="rpt-table">${$('p1-table-line-check').innerHTML}</table>
    </div>

    <!-- Section 3: Actual Schematic + Active Operating Point KPIs & Key Voltages/Currents -->
    <div class="rpt-sec rpt-page-break">
      <h2 class="rpt-sec-title">三、實選零件電路架構與測試工況主要電壓／電流計算結果（${escHtml(activeOpLabel)} × ${state.opLoadPct}% @ Vin=${Math.round(state.opVin)}V）</h2>
      <div class="rpt-grid-4">
        <div class="rpt-kpi">
          <div class="k-lbl">預估整機效率 η / 總損耗</div>
          <div class="k-val">${res.losses.efficiency.toFixed(2)}%</div>
          <div class="k-sub">Ploss = ${res.losses.pLossTotal.toFixed(2)} W (Pin ${res.losses.pIn.toFixed(1)} W)</div>
        </div>
        <div class="rpt-kpi">
          <div class="k-lbl">高側 S1 ZVS 狀態 (td21=${a.td21_ns}ns)</div>
          <div class="k-val">${res.zvs.s1.zvsStatus.toUpperCase()}</div>
          <div class="k-sub">Vds1_on = ${res.zvs.s1.vDs1On.toFixed(1)} V · SwOn ${res.losses.pS1On.toFixed(2)} W</div>
        </div>
        <div class="rpt-kpi">
          <div class="k-lbl">低側 S2 ZVS 狀態 (td12=${a.td12_ns}ns)</div>
          <div class="k-val">${res.zvs.s2.zvsStatus.toUpperCase()}</div>
          <div class="k-sub">Vds2_on = ${res.zvs.s2.vDs2On.toFixed(1)} V · SwOn ${res.losses.pS2On.toFixed(2)} W</div>
        </div>
        <div class="rpt-kpi">
          <div class="k-lbl">操作模式 / 切換頻率 fs</div>
          <div class="k-val">${res.timing.fs_kHz.toFixed(1)} kHz (${res.timing.opMode})</div>
          <div class="k-sub">D = ${(res.timing.D * 100).toFixed(1)}% · fr = ${res.timing.fr_kHz.toFixed(1)} kHz${res.timing.tDcm_us > 0.05 ? ` · DCM 閒置 ${res.timing.tDcm_us.toFixed(1)}µs` : ''}</div>
        </div>
      </div>

      <div class="rpt-fig">
        <div class="rpt-fig-cap">實選零件 AHB Flyback 電路架構與節點即時標註</div>
        ${actualSvg}
      </div>

      <div class="rpt-grid-2 rpt-avoid-break">
        <table class="rpt-table">${$('table-key-voltages').innerHTML}</table>
        <table class="rpt-table">${$('table-key-currents').innerHTML}</table>
      </div>
    </div>

    <!-- Section 4: 2-Cycle Steady-State Waveforms & Dead-Time Zoom -->
    <div class="rpt-sec rpt-page-break">
      <h2 class="rpt-sec-title">四、完整雙週期穩態波形 (0 → 2 Ts) 與死區轉態放大波形 (td21 / td12)</h2>
      <div class="rpt-fig">
        <div class="rpt-fig-cap">${escHtml($('wf-period-caption').textContent)}</div>
        <img src="${imgWaveforms}" alt="雙週期同步穩態波形" />
      </div>
      <div class="rpt-fig">
        <div class="rpt-fig-cap">死區時間 ZVS 轉態放大波形：左 td(S2→S1) 含 ILr=ILm 換向點；右 td(S1→S2) 含 ${secCapAct} 抽流瞬降</div>
        <img src="${imgDtZoom}" alt="死區轉態放大波形" />
      </div>
    </div>

    <!-- Section 5: ZVS Energy Budget, Dead-Time Sweep & Full Vin x Load ZVS Matrix -->
    <div class="rpt-sec rpt-page-break">
      <h2 class="rpt-sec-title">五、ZVS 能量預算、Dead Time 掃描曲線與全範圍 ZVS / 操作模式矩陣</h2>
      <div class="rpt-grid-2 rpt-avoid-break" style="margin-bottom:8px;">
        <table class="rpt-table">${$('table-zvs-budget').innerHTML}</table>
        <table class="rpt-table">${$('table-zvs-matrix').innerHTML}</table>
      </div>
      <div class="rpt-fig">
        <div class="rpt-fig-cap">高側死區 td21 掃描優化曲線（S1 導通殘留電壓 Vds1_on vs. 轉態總損耗）</div>
        <img src="${imgDtSweep}" alt="Dead Time 掃描曲線" />
      </div>
    </div>

    <!-- Section 6: Loss Breakdown & Efficiency Curves -->
    <div class="rpt-sec rpt-avoid-break">
      <h2 class="rpt-sec-title">六、元件損耗拆解與全負載效率曲線（${escHtml($('loss-total-caption').textContent)}）</h2>
      <div class="rpt-grid-2">
        <div class="rpt-fig">
          <div class="rpt-fig-cap">各元件損耗拆解排行</div>
          <img src="${imgLossBars}" alt="損耗拆解圖" />
        </div>
        <div class="rpt-fig">
          <div class="rpt-fig-cap">不同輸入電壓下之負載效率曲線 (10% → Peak ${s.peakLoadPct || 100}%)</div>
          <img src="${imgEffCurves}" alt="負載效率曲線" />
        </div>
      </div>
    </div>

    <!-- Section 7: Actual vs Optimal BOM Stress & Magnetics Verification -->
    <div class="rpt-sec rpt-avoid-break">
      <h2 class="rpt-sec-title">七、實選零件電氣應力對照表與變壓器磁芯核算（Steinmetz 鐵損 &amp; Bpeak 防飽和驗證）</h2>
      <table class="rpt-table" style="margin-bottom:8px;">${$('table-bom-stress').innerHTML}</table>
      <table class="rpt-table">${$('table-magnetics').innerHTML}</table>
    </div>

    ${pdoReportBlock}
  `;
  } finally {
    state.suppressReportFormulas = false;
    if (isFormulaUnlocked()) {
      renderPage1Results();
      recomputePage2();
    }
  }
}

function printFullEngineeringReport() {
  buildFullEngineeringReport();
  const prevTitle = document.title;
  const cleanName = (state.projectName || '').trim();
  if (cleanName) {
    document.title = `${cleanName} - AHB Flyback 設計計算報告`;
  }
  window.print();
  setTimeout(() => {
    document.title = prevTitle;
  }, 500);
}

// ---------- Local Browser Persistence (Only on User's Own Machine) ----------
const LS_AUTOSAVE_KEY = 'ahb_flyback_local_autosave_v2';
const LS_PROJECTS_KEY = 'ahb_flyback_local_projects_v2';
let autoSaveTimer = null;
let bootReadyForSave = false;

function buildCurrentSnapshot() {
  return {
    version: '2.4',
    savedAt: new Date().toISOString(),
    projectName: state.projectName || '',
    optObjective: state.optObjective,
    opVin: state.opVin,
    opLoadPct: state.opLoadPct,
    activePdoIndex: state.activePdoIndex,
    spec: JSON.parse(JSON.stringify(state.spec)),
    actual: JSON.parse(JSON.stringify(state.actual))
  };
}

function applySnapshotToState(snap) {
  if (!snap || !snap.spec || !snap.actual) return false;
  const sp = { ...snap.spec };
  const ac = { ...snap.actual };
  if (sp.voRipple_mV == null) sp.voRipple_mV = 200;
  if (sp.peakLoadPct == null) sp.peakLoadPct = 120;
  if (!sp.core) sp.core = { ...findCorePreset(sp.coreId), name: '自訂磁芯' };
  if (!ac.core) ac.core = { ...findCorePreset(ac.coreId), name: '自訂磁芯' };
  if (typeof snap.projectName === 'string') state.projectName = snap.projectName;
  state.spec = sp;
  state.actual = ac;
  state.optObjective = snap.optObjective || 'efficiency';
  state.opVin = Number.isFinite(snap.opVin) ? snap.opVin : sp.vinNom;
  state.opLoadPct = Number.isFinite(snap.opLoadPct) ? snap.opLoadPct : 100;
  state.activePdoIndex = Number.isFinite(snap.activePdoIndex) ? snap.activePdoIndex : Math.max(0, (sp.pdos?.length || 1) - 1);
  return true;
}

function scheduleLocalAutoSave() {
  if (!bootReadyForSave || state.suppressReportFormulas) return;
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => {
    try {
      localStorage.setItem(LS_AUTOSAVE_KEY, JSON.stringify(buildCurrentSnapshot()));
      const el = $('local-save-status');
      if (el) {
        const t = new Date().toLocaleTimeString('zh-TW', { hour12: false });
        el.textContent = `已自動儲存於本機瀏覽器 (${t})`;
      }
    } catch (_) {}
  }, 220);
}

function readLocalProjectsMap() {
  try {
    const raw = localStorage.getItem(LS_PROJECTS_KEY);
    const obj = raw ? JSON.parse(raw) : {};
    return (obj && typeof obj === 'object') ? obj : {};
  } catch (_) {
    return {};
  }
}

function writeLocalProjectsMap(map) {
  try {
    localStorage.setItem(LS_PROJECTS_KEY, JSON.stringify(map));
  } catch (_) {}
}

function refreshLocalProjectDropdown(selectedName = '') {
  const sel = $('select-local-project');
  const delBtn = $('btn-del-local-project');
  if (!sel) return;
  const map = readLocalProjectsMap();
  const names = Object.keys(map).sort((a, b) => (map[b]?.savedAt || '').localeCompare(map[a]?.savedAt || ''));
  sel.innerHTML = `<option value="">本機已存專案 (${names.length})</option>`;
  names.forEach(name => {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    sel.appendChild(opt);
  });
  if (selectedName && map[selectedName]) {
    sel.value = selectedName;
  }
  if (delBtn) {
    delBtn.style.display = sel.value ? 'inline-flex' : 'none';
  }
}

function saveNamedLocalProject() {
  const name = (state.projectName || '').trim() || `AHB-${new Date().toISOString().slice(0, 10)}`;
  state.projectName = name;
  if ($('p1-project-name')) $('p1-project-name').value = name;
  if ($('p2-project-name')) $('p2-project-name').value = name;
  const map = readLocalProjectsMap();
  map[name] = buildCurrentSnapshot();
  writeLocalProjectsMap(map);
  scheduleLocalAutoSave();
  refreshLocalProjectDropdown(name);
  const el = $('local-save-status');
  if (el) el.textContent = `已存入本機專案庫：「${name}」`;
}

function loadNamedLocalProject(name) {
  if (!name) {
    if ($('btn-del-local-project')) $('btn-del-local-project').style.display = 'none';
    return;
  }
  const map = readLocalProjectsMap();
  const snap = map[name];
  if (!snap) return;
  if (applySnapshotToState(snap)) {
    syncPage1UiFromState();
    runPage1Optimization(false);
    syncPage2UiFromState();
    recomputePage2();
    refreshLocalProjectDropdown(name);
    const el = $('local-save-status');
    if (el) el.textContent = `已從本機載入：「${name}」`;
  }
}

function deleteNamedLocalProject() {
  const sel = $('select-local-project');
  if (!sel || !sel.value) return;
  const target = sel.value;
  const map = readLocalProjectsMap();
  delete map[target];
  writeLocalProjectsMap(map);
  refreshLocalProjectDropdown('');
  const el = $('local-save-status');
  if (el) el.textContent = `已刪除本機紀錄：「${target}」`;
}

/* __OFFLINE_STRIP_UI_START__ */
function openFormulaPasswordModal() {
  const pwModal = $('formula-pw-modal');
  const pwInput = $('input-formula-pw');
  const pwErr = $('pw-error-msg');
  if (!pwModal) return;
  pwModal.style.display = 'flex';
  if (pwErr) pwErr.style.display = 'none';
  if (pwInput) {
    pwInput.value = '';
    setTimeout(() => pwInput.focus(), 40);
  }
}

function buildFormulaCardGridHtml(title, inputNote, cards) {
  return `
    <div class="panel-card formula-vault-panel">
      <div class="formula-vault-head">
        <h2>${escHtml(title)}</h2>
        <span class="badge badge-ok">標準數學分式 · 所有非輸入符號皆具閉合定義</span>
      </div>
      ${inputNote ? `<div class="formula-input-legend"><strong>已知直接輸入參數：</strong>${escHtml(inputNote)}</div>` : ''}
      <div class="formula-cards-grid">
        ${cards.map(c => `
          <div class="formula-card">
            <h3>${escHtml(c.title)}</h3>
            <div class="formula-eq-list">
              ${(c.eqsHtml || []).map(eqHtml => `<div class="formula-eq math-expr">${eqHtml}</div>`).join('')}
            </div>
            <div class="formula-note">${escHtml(c.note)}</div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

function renderFormulaPanels() {
  const btn = $('btn-formula-toggle');
  const navStep = $('nav-formulas-step');
  const unifiedWrap = $('unified-formula-container');
  const dtHeading = $('dt-zoom-tab-heading');

  if (isOfflineFormulaStripped()) {
    if (btn) btn.remove();
    if ($('nav-page-formulas')) $('nav-page-formulas').remove();
    if ($('page-formulas')) $('page-formulas').remove();
    return;
  }

  const unlocked = shouldShowFormulas();
  const vault = unlocked ? getUnlockedFormulas() : null;

  if (btn) {
    btn.textContent = isFormulaUnlocked() ? '🔓 公式已解鎖 (點擊鎖定)' : '🔒 公式頁面';
    btn.classList.toggle('btn-formula-unlocked', isFormulaUnlocked());
  }
  if (navStep) {
    navStep.textContent = isFormulaUnlocked() ? '3' : '🔒';
  }

  if (dtHeading) {
    dtHeading.textContent = (unlocked && vault?.inline?.dtZoomTitle)
      ? vault.inline.dtZoomTitle
      : '死區時間轉態放大波形（計入一次側與二次側等效節點電容耦合放電）';
  }

  if (unifiedWrap) {
    if (unlocked && vault) {
      unifiedWrap.innerHTML = `
        <div class="formula-page-banner">
          <div>
            <h2>AHB Flyback 完整設計推導與穩態損耗數學公式總覽（全系統整合）</h2>
            <p>涵蓋第一部分「規格最佳化與元件合成（第 1～4 節）」與第二部分「實選零件穩態波形、ILm 負電流控制、ZVS 轉態與全損耗（第 5～8 節）」；列印報告與儲存本機離線網頁時皆自動排除本頁所有公式。</p>
          </div>
          <button type="button" id="btn-lock-from-page3" class="btn">🔒 立即鎖定公式</button>
        </div>
        ${buildFormulaCardGridHtml(vault.p1Title, vault.p1InputNote, vault.p1Cards)}
        ${buildFormulaCardGridHtml(vault.p2Title, vault.p2InputNote, vault.p2Cards)}
      `;
      $('btn-lock-from-page3')?.addEventListener('click', () => {
        lockFormulas();
        renderPage1Results();
        recomputePage2();
        renderFormulaPanels();
      });
    } else {
      unifiedWrap.innerHTML = `
        <div class="formula-locked-gate">
          <h3>🔒 完整數學公式總覽頁面目前為加密鎖定狀態</h3>
          <p>本頁面整合全部 AHB Flyback 規格合成、Peak Load 防飽和、IC 負激磁電流控制（CrM + 輕載/低壓 DCM）、5 狀態 ZVS 死區轉態、二次側結電容抽流振鈴及 Steinmetz 鐵損／開關損耗之上下分式數學模型。<br/>請輸入授權密碼解鎖檢視。</p>
          <button type="button" id="btn-unlock-from-page3" class="btn btn-primary">輸入密碼解鎖全部公式</button>
        </div>
      `;
      $('btn-unlock-from-page3')?.addEventListener('click', openFormulaPasswordModal);
    }
  }
}

/* __OFFLINE_STRIP_UI_END__ */

/* __OFFLINE_STRIP_BUILDER_START__ */
async function downloadOfflineStandaloneHtml() {
  const btn = $('btn-download-offline');
  const origLabel = btn ? btn.textContent : '';
  try {
    if (btn) {
      btn.disabled = true;
      btn.textContent = '打包離線網頁中...';
    }

    const fetchText = async (relPath) => {
      const r = await fetch(relPath, { cache: 'no-cache' });
      if (!r.ok) throw new Error(`無法讀取 ${relPath}`);
      return await r.text();
    };

    const [htmlRaw, cssRaw, presetsJs, engineJs, schematicJs, chartsJs, appJs] = await Promise.all([
      fetchText('./index.html'),
      fetchText('./styles.css'),
      fetchText('./js/presets.js'),
      fetchText('./js/ahb-engine.js'),
      fetchText('./js/schematic.js'),
      fetchText('./js/charts.js'),
      fetchText('./js/app.js')
    ]);

    const stripEsImportsExports = (code) => code
      .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
      .replace(/^\s*export\s+(async\s+function|function|const|let|class)\s+/gm, '$1 ')
      .replace(/^\s*export\s*\{[^}]*\};?\s*$/gm, '');

    // Permanently delete encrypted formula bundle & offline builder from bundled code!
    const vaultStripped = [
      'function isOfflineFormulaStripped() { return true; }',
      'function isFormulaUnlocked() { return false; }',
      'function getUnlockedFormulas() { return null; }',
      'function lockFormulas() {}',
      'async function unlockFormulasWithPassword() { return false; }'
    ].join('\n');
    const appStripped = stripEsImportsExports(
      appJs
        .replace(/\/\* __OFFLINE_STRIP_UI_START__ \*\/[\s\S]*?\/\* __OFFLINE_STRIP_UI_END__ \*\//g, 'function renderFormulaPanels() {}')
        .replace(/\/\* __OFFLINE_STRIP_BUILDER_START__ \*\/[\s\S]*?\/\* __OFFLINE_STRIP_BUILDER_END__ \*\//g, '')
        .replace(/\/\* __OFFLINE_STRIP_PW_BIND_START__ \*\/[\s\S]*?\/\* __OFFLINE_STRIP_PW_BIND_END__ \*\//g, '')
    );

    const snapshotJson = JSON.stringify(buildCurrentSnapshot()).replace(/<\/script>/gi, '<\\/script>');

    const combinedJs = [
      'window.__OFFLINE_NO_FORMULA__ = true;',
      `window.__EMBEDDED_INITIAL_SNAPSHOT__ = ${snapshotJson};`,
      stripEsImportsExports(presetsJs),
      vaultStripped,
      stripEsImportsExports(engineJs),
      stripEsImportsExports(schematicJs),
      stripEsImportsExports(chartsJs),
      appStripped
    ].join('\n\n').replace(/<\/script>/gi, '<\\/script>');

    // Strip online Google Font links, external stylesheet, formula buttons/panels/modal, and module script tag
    let outHtml = htmlRaw
      .replace(/<!--[\s]*__OFFLINE_STRIP_START__[\s]*-->[\s\S]*?<!--[\s]*__OFFLINE_STRIP_END__[\s]*-->/g, '')
      .replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/gi, '')
      .replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/gi, '')
      .replace(/<link[^>]*href=["']styles\.css["'][^>]*>/i, () => `<style>\n${cssRaw.replace(/\/\* __OFFLINE_STRIP_CSS_START__ \*\/[\s\S]*?\/\* __OFFLINE_STRIP_CSS_END__ \*\//g, '')}\n</style>`)
      .replace(/<script[^>]*src=["']js\/app\.js["'][^>]*><\/script>/i, () => `<script>\n${combinedJs}\n</script>`);

    const blob = new Blob([outHtml], { type: 'text/html;charset=utf-8' });
    const aEl = document.createElement('a');
    const slug = (state.projectName || '').trim().replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'AHB-Flyback-Offline';
    aEl.href = URL.createObjectURL(blob);
    aEl.download = `${slug}-離線單機版.html`;
    aEl.click();
    URL.revokeObjectURL(aEl.href);
  } catch (err) {
    alert('打包離線網頁失敗：' + (err?.message || err));
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origLabel;
    }
  }
}
/* __OFFLINE_STRIP_BUILDER_END__ */

// ---------- Wire Up Event Listeners ----------
function bindEvents() {
  $('btn-save-local-project')?.addEventListener('click', saveNamedLocalProject);
  $('select-local-project')?.addEventListener('change', (e) => loadNamedLocalProject(e.target.value));
  $('btn-del-local-project')?.addEventListener('click', deleteNamedLocalProject);

  /* __OFFLINE_STRIP_PW_BIND_START__ */
  if (!isOfflineFormulaStripped()) {
    const pwModal = $('formula-pw-modal');
    const pwInput = $('input-formula-pw');
    const pwErr = $('pw-error-msg');
    const closePwModal = () => {
      if (pwModal) pwModal.style.display = 'none';
      if (pwInput) pwInput.value = '';
      if (pwErr) pwErr.style.display = 'none';
    };

    $('btn-formula-toggle')?.addEventListener('click', () => {
      if (isFormulaUnlocked()) {
        lockFormulas();
        renderPage1Results();
        recomputePage2();
        renderFormulaPanels();
      } else {
        openFormulaPasswordModal();
      }
    });

    $('nav-page-formulas')?.addEventListener('click', () => {
      if (!isFormulaUnlocked()) {
        openFormulaPasswordModal();
      }
    });

    $('btn-pw-close')?.addEventListener('click', closePwModal);
    $('btn-pw-cancel')?.addEventListener('click', closePwModal);
    pwModal?.addEventListener('click', (e) => {
      if (e.target === pwModal) closePwModal();
    });

    $('form-formula-pw')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ok = await unlockFormulasWithPassword(pwInput ? pwInput.value : '');
      if (ok) {
        closePwModal();
        renderPage1Results();
        recomputePage2();
        switchPage('page-formulas');
      } else if (pwErr) {
        pwErr.style.display = 'block';
        pwInput?.select();
      }
    });

    if (typeof downloadOfflineStandaloneHtml === 'function') {
      $('btn-download-offline')?.addEventListener('click', downloadOfflineStandaloneHtml);
    }
  }
  /* __OFFLINE_STRIP_PW_BIND_END__ */

  $('btn-export-json').addEventListener('click', exportJson);
  $('btn-import-json').addEventListener('click', () => $('file-import-json').click());
  $('file-import-json').addEventListener('change', (e) => {
    if (e.target.files?.[0]) {
      importJsonFile(e.target.files[0]);
      e.target.value = '';
    }
  });
  $('btn-print-report').addEventListener('click', printFullEngineeringReport);
  window.addEventListener('beforeprint', buildFullEngineeringReport);
  $('btn-export-csv').addEventListener('click', exportCsvBom);

  const onProjectNameInput = (val, sourceId) => {
    state.projectName = val;
    const otherId = sourceId === 'p1-project-name' ? 'p2-project-name' : 'p1-project-name';
    if ($(otherId) && $(otherId).value !== val) $(otherId).value = val;
    scheduleLocalAutoSave();
  };
  $('p1-project-name').addEventListener('input', (e) => onProjectNameInput(e.target.value, 'p1-project-name'));
  $('p2-project-name').addEventListener('input', (e) => onProjectNameInput(e.target.value, 'p2-project-name'));

  // 2-Page Navigation
  document.querySelectorAll('.page-nav-btn').forEach(btn => {
    btn.addEventListener('click', () => switchPage(btn.dataset.page));
  });
  window.addEventListener('hashchange', () => {
    if (window.location.hash === '#verify') switchPage('page-verify', false);
    else if (window.location.hash === '#formulas' && !isOfflineFormulaStripped()) switchPage('page-formulas', false);
    else if (window.location.hash === '#design') switchPage('page-design', false);
  });

  // Handoff & Restore buttons
  $('btn-push-optimal').addEventListener('click', () => applyDesignToPage2('optimal', true));
  $('btn-push-commercial').addEventListener('click', () => applyDesignToPage2('commercial', true));
  $('p2-btn-load-optimal').addEventListener('click', () => applyDesignToPage2('optimal', false));
  $('p2-btn-load-commercial').addEventListener('click', () => applyDesignToPage2('commercial', false));
  $('btn-run-optimize').addEventListener('click', () => runPage1Optimization(false));

  // ---------- PAGE 1 INPUTS ----------
  document.querySelectorAll('[data-output-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.spec.outputMode = btn.dataset.outputMode;
      syncPage1UiFromState();
      runPage1Optimization(false);
    });
  });

  document.querySelectorAll('[data-control-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.spec.controlMode = btn.dataset.controlMode;
      syncPage1UiFromState();
      runPage1Optimization(false);
    });
  });

  document.querySelectorAll('[data-p1-craux]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.spec.crAuxEnabled = btn.dataset.p1Craux === 'on';
      syncPage1UiFromState();
      runPage1Optimization(false);
    });
  });

  $('p1-btn-add-pdo').addEventListener('click', () => {
    const last = state.spec.pdos[state.spec.pdos.length - 1] || { vo: 20, io: 3 };
    const nextVo = Math.min(48, last.vo + 5);
    state.spec.pdos.push({ label: `${nextVo}V / ${last.io}A`, vo: nextVo, io: last.io });
    syncPage1UiFromState();
    runPage1Optimization(false);
  });

  document.querySelectorAll('[data-p1-rect-type]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.spec.rectType = btn.dataset.p1RectType;
      const first = RECTIFIER_LIBRARY[state.spec.rectType][0];
      state.spec.rectPresetId = first.id;
      state.spec.rect = { ...first };
      state.spec.rectVMaxRated = first.vMax || 100;
      syncPage1UiFromState();
      runPage1Optimization(false);
    });
  });

  document.querySelectorAll('[data-opt-obj]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.optObjective = btn.dataset.optObj;
      syncPage1UiFromState();
      runPage1Optimization(false);
    });
  });

  const bindP1Num = (id, setter, min, max, alsoSync = false) => {
    $(id).addEventListener('change', (e) => {
      const val = parseFloat(e.target.value);
      if (Number.isFinite(val)) {
        setter(Math.min(max, Math.max(min, val)));
        if (alsoSync) syncPage1UiFromState();
        runPage1Optimization(false);
      }
    });
  };
  bindP1Num('p1-vin-min', v => { state.spec.vinMin = v; if (state.spec.vinMin >= state.spec.vinMax) state.spec.vinMax = v + 10; }, 40, 580);
  bindP1Num('p1-vin-nom', v => { state.spec.vinNom = v; }, 40, 600);
  bindP1Num('p1-vin-max', v => { state.spec.vinMax = v; if (state.spec.vinMax <= state.spec.vinMin) state.spec.vinMin = v - 10; }, 50, 650);
  bindP1Num('p1-vo', v => { state.spec.vo = v; }, 3.3, 120, true);
  bindP1Num('p1-io', v => { state.spec.io = v; }, 0.2, 40, true);
  bindP1Num('p1-fs-nom', v => { state.spec.fsNom = v; }, 30, 450);
  bindP1Num('p1-fs-min', v => { state.spec.fsMin = v; }, 20, 350);
  bindP1Num('p1-fs-max', v => { state.spec.fsMax = v; }, 40, 550);
  bindP1Num('p1-peak-load', v => { state.spec.peakLoadPct = v; }, 100, 250, true);
  bindP1Num('p1-ripple-mv', v => { state.spec.voRipple_mV = v; }, 10, 2000);
  bindP1Num('p1-zvs-margin', v => { state.spec.zvsMarginI = v; }, 0.1, 2.5);
  bindP1Num('p1-craux-vthresh', v => { state.spec.crAuxVThresh = v; }, 4, 40);
  bindP1Num('p1-craux-ron', v => { state.spec.rAuxSwOn = v / 1000; }, 1, 500);

  // Page 1 Direct Primary Switch Inputs (All 12 Parameters)
  bindP1Num('p1-sw-rdson', v => { state.spec.sw1.rdsOn25 = v / 1000; state.spec.sw2.rdsOn25 = v / 1000; }, 5, 3000);
  bindP1Num('p1-sw-tc', v => { state.spec.sw1.tempCoeff = v / 100; state.spec.sw2.tempCoeff = v / 100; }, 0, 2.5);
  bindP1Num('p1-sw-tj', v => { state.spec.tjSwitch = v; }, 25, 150);
  bindP1Num('p1-cds1', v => { state.spec.sw1.coTr = v; }, 5, 2000);
  bindP1Num('p1-cds2', v => { state.spec.sw2.coTr = v; }, 5, 2000);
  bindP1Num('p1-sw-coer', v => { state.spec.sw1.coEr = v; state.spec.sw2.coEr = v; }, 5, 2000);
  bindP1Num('p1-sw-qg', v => { state.spec.sw1.qg = v; state.spec.sw2.qg = v; }, 0.5, 300);
  bindP1Num('p1-sw-vgs', v => { state.spec.sw1.vgs = v; state.spec.sw2.vgs = v; }, 3, 20);
  bindP1Num('p1-sw-tf', v => { state.spec.sw1.tf = v; state.spec.sw2.tf = v; }, 1, 200);
  bindP1Num('p1-sw-vsd', v => { state.spec.sw1.vsd = v; state.spec.sw2.vsd = v; }, 0.3, 7);
  bindP1Num('p1-sw-qrr', v => { state.spec.sw1.qrr = v; state.spec.sw2.qrr = v; }, 0, 3000);
  bindP1Num('p1-sw-tonsw', v => { state.spec.sw1.tonSw = v; state.spec.sw2.tonSw = v; }, 1, 150);

  // Page 1 Direct Secondary Rectifier Inputs (SR MOS / Diode)
  bindP1Num('p1-sr-vrated', v => { state.spec.rectVMaxRated = v; }, 30, 600);
  bindP1Num('p1-sr-derate', v => { state.spec.rectDeratingPct = v; }, 50, 95);
  bindP1Num('p1-cds-sr', v => { state.spec.rect.cd = v; }, 10, 8000);
  bindP1Num('p1-sr-rdson', v => { state.spec.rect.rdsOn25 = v / 1000; }, 0.5, 150);
  bindP1Num('p1-sr-qg', v => { state.spec.rect.qg = v; }, 1, 200);
  bindP1Num('p1-sr-tj', v => { state.spec.tjRect = v; }, 25, 150);
  bindP1Num('p1-rect-vf', v => { state.spec.rect.vf = v; }, 0.2, 2.5);
  bindP1Num('p1-rect-rd', v => { state.spec.rect.rd = v / 1000; }, 0, 200);
  bindP1Num('p1-rect-qrr', v => { state.spec.rect.qrr = v; }, 0, 1000);

  // Page 1 Custom Transformer Core & Winding Parameters
  bindP1Num('p1-core-ae', v => { state.spec.core.ae = v; state.spec.core.name = '自訂磁芯'; }, 10, 1000);
  bindP1Num('p1-core-ve', v => { state.spec.core.ve = v; state.spec.core.name = '自訂磁芯'; }, 300, 80000);
  bindP1Num('p1-core-le', v => { state.spec.core.le = v; state.spec.core.name = '自訂磁芯'; }, 10, 250);
  bindP1Num('p1-core-bsat', v => { state.spec.core.bSat = v; }, 0.2, 0.6);
  bindP1Num('p1-rac-pri', v => { state.spec.rAcPri = v; }, 0.01, 5);
  bindP1Num('p1-rac-sec', v => { state.spec.rAcSec = v; }, 0.001, 1);

  // ---------- PAGE 2 INPUTS (ACTUAL SELECTED PARTS) ----------
  const bindP2Num = (id, setter, min, max) => {
    $(id).addEventListener('input', (e) => {
      const val = parseFloat(e.target.value);
      if (Number.isFinite(val)) {
        setter(Math.min(max, Math.max(min, val)));
        recomputePage2();
      }
    });
  };

  bindP2Num('in-np', v => {
    state.actual.Np = Math.round(v);
    state.actual.N = Math.round((state.actual.Np / Math.max(1, state.actual.Ns)) * 100) / 100;
    $('in-n').value = state.actual.N;
  }, 4, 150);
  bindP2Num('in-ns', v => {
    state.actual.Ns = Math.max(1, Math.round(v));
    state.actual.N = Math.round((state.actual.Np / state.actual.Ns) * 100) / 100;
    $('in-n').value = state.actual.N;
  }, 1, 50);
  bindP2Num('in-n', v => { state.actual.N = v; }, 1, 25);

  bindP2Num('in-lm', v => { state.actual.Lm_uH = v; }, 15, 3000);
  bindP2Num('in-lr', v => { state.actual.Lr_uH = v; }, 0.5, 400);
  bindP2Num('in-cr', v => { state.actual.Cr_nF = v; }, 2, 1500);
  bindP2Num('in-co', v => { state.actual.Co_uF = v; }, 22, 15000);

  document.querySelectorAll('[data-p2-craux]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.actual.crAuxEnabled = btn.dataset.p2Craux === 'on';
      if (state.actual.crAuxEnabled && !(state.actual.CrAux_nF > 0)) {
        state.actual.CrAux_nF = state.optResult?.optimal?.synth?.CrAux_nF || Math.round(state.actual.Cr_nF * 1.2);
      }
      syncPage2UiFromState();
      recomputePage2();
    });
  });
  bindP2Num('in-ilm-neg', v => { state.actual.ilmNegTarget = v; }, 0, 6);
  $('chk-td-auto').addEventListener('change', (e) => {
    state.actual.deadTimeAuto = e.target.checked;
    syncPage2UiFromState();
    recomputePage2();
  });
  bindP2Num('in-craux', v => { state.actual.CrAux_nF = v; }, 0, 3000);
  bindP2Num('in-craux-vthresh', v => { state.actual.crAuxVThresh = v; }, 4, 40);
  bindP2Num('in-craux-ron', v => { state.actual.rAuxSwOn = v / 1000; }, 1, 500);

  bindP2Num('in-core-ae', v => { state.actual.core.ae = v; state.actual.core.name = '自訂磁芯'; }, 10, 1000);
  bindP2Num('in-core-ve', v => { state.actual.core.ve = v; state.actual.core.name = '自訂磁芯'; }, 300, 80000);
  bindP2Num('in-core-le', v => { state.actual.core.le = v; state.actual.core.name = '自訂磁芯'; }, 10, 250);
  bindP2Num('in-core-bsat', v => { state.actual.core.bSat = v; }, 0.2, 0.6);

  bindP2Num('in-rac-pri', v => { state.actual.rAcPri = v; }, 0.01, 5);
  bindP2Num('in-rac-sec', v => { state.actual.rAcSec = v; }, 0.001, 1);
  bindP2Num('in-esr-co', v => { state.actual.esrCo = v; }, 0.001, 0.5);

  $('range-td21').addEventListener('input', (e) => {
    state.actual.td21_ns = parseInt(e.target.value, 10);
    $('num-td21').value = state.actual.td21_ns;
    recomputePage2();
  });
  $('num-td21').addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    if (Number.isFinite(v) && v >= 15 && v <= 600) {
      state.actual.td21_ns = v;
      $('range-td21').value = Math.min(500, v);
      recomputePage2();
    }
  });
  $('range-td12').addEventListener('input', (e) => {
    state.actual.td12_ns = parseInt(e.target.value, 10);
    $('num-td12').value = state.actual.td12_ns;
    recomputePage2();
  });
  $('num-td12').addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    if (Number.isFinite(v) && v >= 15 && v <= 450) {
      state.actual.td12_ns = v;
      $('range-td12').value = Math.min(350, v);
      recomputePage2();
    }
  });

  $('btn-apply-opt-td').addEventListener('click', () => {
    const { vo, ioMax } = getActiveVoIo();
    const io = Math.max(0.05, ioMax * (state.opLoadPct / 100));
    for (let iter = 0; iter < 2; iter++) {
      const r = solveOperatingPoint(getVerifyEngineParams(), { vin: state.opVin, vo, io, includeWaveforms: false });
      if (r.zvs.s1.tdRecommended !== null) state.actual.td21_ns = Math.min(500, Math.max(15, Math.round(r.zvs.s1.tdRecommended * 1e9)));
      if (r.zvs.s2.tdRecommended !== null) state.actual.td12_ns = Math.min(350, Math.max(15, Math.round(r.zvs.s2.tdRecommended * 1e9)));
    }
    syncPage2UiFromState();
    recomputePage2();
  });

  // Page 2 Direct Primary Switch Inputs (All 12 Parameters)
  bindP2Num('in-sw-rdson', v => { state.actual.sw1.rdsOn25 = v / 1000; state.actual.sw2.rdsOn25 = v / 1000; }, 5, 3000);
  bindP2Num('in-sw-tc', v => { state.actual.sw1.tempCoeff = v / 100; state.actual.sw2.tempCoeff = v / 100; }, 0, 2.5);
  bindP2Num('in-sw-tj', v => { state.actual.tjSwitch = v; }, 25, 150);
  bindP2Num('in-sw1-cotr', v => { state.actual.sw1.coTr = v; }, 5, 2000);
  bindP2Num('in-sw2-cotr', v => { state.actual.sw2.coTr = v; }, 5, 2000);
  bindP2Num('in-sw-coer', v => { state.actual.sw1.coEr = v; state.actual.sw2.coEr = v; }, 5, 2000);
  bindP2Num('in-sw-qg', v => { state.actual.sw1.qg = v; state.actual.sw2.qg = v; }, 0.5, 300);
  bindP2Num('in-sw-vgs', v => { state.actual.sw1.vgs = v; state.actual.sw2.vgs = v; }, 3, 20);
  bindP2Num('in-sw-tf', v => { state.actual.sw1.tf = v; state.actual.sw2.tf = v; }, 1, 200);
  bindP2Num('in-sw-vsd', v => { state.actual.sw1.vsd = v; state.actual.sw2.vsd = v; }, 0.3, 7);
  bindP2Num('in-sw-qrr', v => { state.actual.sw1.qrr = v; state.actual.sw2.qrr = v; }, 0, 3000);
  bindP2Num('in-sw-tonsw', v => { state.actual.sw1.tonSw = v; state.actual.sw2.tonSw = v; }, 1, 150);

  // Page 2 Direct Secondary Rectifier Inputs (SR MOS / Diode)
  document.querySelectorAll('[data-rect-type]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.actual.rectType = btn.dataset.rectType;
      const first = RECTIFIER_LIBRARY[state.actual.rectType][0];
      state.actual.rectPresetId = first.id;
      state.actual.rect = { ...first };
      state.actual.rectVMaxRated = first.vMax || 100;
      syncPage2UiFromState();
      recomputePage2();
    });
  });

  bindP2Num('in-rect-cd', v => { state.actual.rect.cd = v; }, 10, 8000);
  bindP2Num('in-rect-rdson', v => { state.actual.rect.rdsOn25 = v / 1000; }, 0.5, 150);
  bindP2Num('in-rect-qg', v => { state.actual.rect.qg = v; }, 1, 200);
  bindP2Num('in-rect-tj', v => { state.actual.tjRect = v; }, 25, 150);
  bindP2Num('in-rect-vf', v => { state.actual.rect.vf = v; }, 0.2, 3.0);
  bindP2Num('in-rect-rd', v => { state.actual.rect.rd = v / 1000; }, 0, 200);
  bindP2Num('in-rect-qrr', v => { state.actual.rect.qrr = v; }, 0, 1000);
  bindP2Num('in-rect-vrated', v => { state.actual.rectVMaxRated = v; }, 30, 600);
  bindP2Num('in-rect-derate', v => { state.actual.rectDeratingPct = v; }, 50, 95);

  document.querySelectorAll('[data-p2-control-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.actual.controlMode = btn.dataset.p2ControlMode;
      syncPage2UiFromState();
      recomputePage2();
    });
  });
  bindP2Num('p2-fs-nom', v => { state.actual.fsNom = v; }, 25, 500);
  bindP2Num('p2-fs-min', v => { state.actual.fsMin = v; }, 20, 400);
  bindP2Num('p2-fs-max', v => { state.actual.fsMax = v; }, 35, 600);

  $('range-op-vin').addEventListener('input', (e) => {
    state.opVin = parseFloat(e.target.value);
    $('val-op-vin').textContent = `${Math.round(state.opVin)} V`;
    recomputePage2();
  });
  $('range-op-load').addEventListener('input', (e) => {
    state.opLoadPct = parseInt(e.target.value, 10);
    $('val-op-load').textContent = state.opLoadPct > 100 ? `${state.opLoadPct}% (Peak)` : `${state.opLoadPct}%`;
    recomputePage2();
  });
  $('p2-btn-load-100').addEventListener('click', () => {
    state.opLoadPct = 100;
    recomputePage2();
  });
  $('p2-btn-load-peak').addEventListener('click', () => {
    state.opLoadPct = Math.max(100, Math.round(state.spec.peakLoadPct || 100));
    recomputePage2();
  });
  $('p2-select-pdo').addEventListener('change', (e) => {
    state.activePdoIndex = parseInt(e.target.value, 10);
    recomputePage2();
  });

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === state.activeTab));
      renderPage2VisibleCharts();
    });
  });

  const wfCanvas = $('canvas-waveforms');
  wfCanvas.addEventListener('mousemove', (e) => {
    const rect = wfCanvas.getBoundingClientRect();
    const padL = 64;
    const padR = 54;
    const plotW = Math.max(1, rect.width - padL - padR);
    const frac = (e.clientX - rect.left - padL) / plotW;
    state.waveformHoverFrac = Math.max(0, Math.min(1, frac));
    if (state.lastResult && state.activePage === 'page-verify' && state.activeTab === 'tab-waveforms') {
      drawSteadyStateWaveforms(wfCanvas, state.lastResult, state.waveformHoverFrac);
    }
  });
  wfCanvas.addEventListener('mouseleave', () => {
    state.waveformHoverFrac = null;
    if (state.lastResult && state.activePage === 'page-verify' && state.activeTab === 'tab-waveforms') {
      drawSteadyStateWaveforms(wfCanvas, state.lastResult, null);
    }
  });

  // Interactive hover crosshair on both Dead-Time Zoom canvases (Tab A & Tab B)
  const bindDtZoomHover = (canvasEl, tabId) => {
    if (!canvasEl) return;
    canvasEl.addEventListener('mousemove', (e) => {
      const rect = canvasEl.getBoundingClientRect();
      const gap = 26;
      const panelW = (rect.width - gap) / 2;
      const padL = 44;
      const padR = 52;
      const pw = Math.max(1, panelW - padL - padR);
      const x = e.clientX - rect.left;
      let panel = null;
      let frac = 0;
      if (x >= padL && x <= panelW - padR) {
        panel = 0;
        frac = (x - padL) / pw;
      } else if (x >= panelW + gap + padL && x <= rect.width - padR) {
        panel = 1;
        frac = (x - (panelW + gap + padL)) / pw;
      }
      state.dtZoomHover = panel !== null ? { panel, frac: Math.max(0, Math.min(1, frac)) } : null;
      if (state.lastResult && state.activePage === 'page-verify' && state.activeTab === tabId) {
        drawDeadTimeZoomChart(canvasEl, state.lastResult, state.actual, state.dtZoomHover);
      }
    });
    canvasEl.addEventListener('mouseleave', () => {
      state.dtZoomHover = null;
      if (state.lastResult && state.activePage === 'page-verify' && state.activeTab === tabId) {
        drawDeadTimeZoomChart(canvasEl, state.lastResult, state.actual, null);
      }
    });
  };
  bindDtZoomHover($('canvas-wf-dt-zoom'), 'tab-waveforms');
  bindDtZoomHover($('canvas-dt-zoom'), 'tab-zvs');

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderPage2VisibleCharts, 100);
  });
}

// ---------- Boot ----------
function init() {
  bindEvents();
  loadPreset('pd65_gan');

  // Restore user's local browser autosave (or embedded snapshot inside downloaded offline HTML)
  let restored = false;
  try {
    const rawAuto = localStorage.getItem(LS_AUTOSAVE_KEY);
    if (rawAuto) {
      const snap = JSON.parse(rawAuto);
      restored = applySnapshotToState(snap);
    } else if (typeof window !== 'undefined' && window.__EMBEDDED_INITIAL_SNAPSHOT__) {
      restored = applySnapshotToState(window.__EMBEDDED_INITIAL_SNAPSHOT__);
    }
  } catch (_) {}

  if (restored) {
    syncPage1UiFromState();
    runPage1Optimization(false);
    syncPage2UiFromState();
    recomputePage2();
  }

  refreshLocalProjectDropdown();
  renderFormulaPanels();
  bootReadyForSave = true;

  if (window.location.hash === '#verify') {
    switchPage('page-verify', false);
  } else if (window.location.hash === '#formulas' && !isOfflineFormulaStripped()) {
    switchPage('page-formulas', false);
  }
}

document.addEventListener('DOMContentLoaded', init);
