import { DESIGN_PRESETS, SWITCH_LIBRARY, RECTIFIER_LIBRARY } from '../js/presets.js';
import {
  synthesizeDesign,
  optimizeDesignFromSpec,
  solveOperatingPoint,
  sweepDeadTime21,
  sweepLoadEfficiency,
  computeZvsMatrix,
  evaluateAllPdos
} from '../js/ahb-engine.js';

function getSwitch(id) {
  return [...SWITCH_LIBRARY.gan, ...SWITCH_LIBRARY.si].find(s => s.id === id);
}
function getRect(type, id) {
  return RECTIFIER_LIBRARY[type].find(r => r.id === id);
}

let allPassed = true;
function assert(cond, msg) {
  if (!cond) {
    console.error('FAIL:', msg);
    allPassed = false;
  } else {
    console.log('PASS:', msg);
  }
}

for (const [key, preset] of Object.entries(DESIGN_PRESETS)) {
  console.log(`\n========== Testing Preset: ${key} (${preset.name}) ==========`);
  const sw = getSwitch(preset.switchPresetId);
  const rect = getRect(preset.rectifierType, preset.rectifierPresetId);

  const spec = { ...preset, sw1: sw, sw2: sw, rect };
  const synth = synthesizeDesign(spec);
  console.log('Synthesized:', {
    N: synth.N, Np: synth.Np, Ns: synth.Ns,
    Lm_uH: synth.Lm_uH, Lr_uH: synth.Lr_uH, Cr_nF: synth.Cr_nF, Co_uF: synth.Co_uF,
    fr_kHz: synth.fr_kHz.toFixed(1), td21_ns: synth.td21_ns, td12_ns: synth.td12_ns
  });

  const params = { ...spec, ...synth };
  const res = solveOperatingPoint(params, { vin: params.vinNom, vo: params.vo, io: params.io, includeWaveforms: true });

  console.log('Operating Point:', {
    fs_kHz: res.timing.fs_kHz.toFixed(1),
    D: (res.timing.D * 100).toFixed(1) + '%',
    secZcs: res.timing.secReachedZcs,
    iSecAvg: res.currents.iSecAvg.toFixed(3) + 'A (target ' + params.io + 'A)',
    iLmAvg: res.currents.iLmAvg.toFixed(3) + 'A (theory Io/N=' + (params.io / params.N).toFixed(3) + 'A)',
    iLmMin: res.currents.iLmMin.toFixed(2) + 'A',
    iLmMax: res.currents.iLmMax.toFixed(2) + 'A',
    vCrAvg: res.voltages.vCrAvg.toFixed(1) + 'V',
    vCrRipplePP: res.voltages.vCrRipplePP.toFixed(1) + 'V',
    cTotal_pF: res.capacitances.cTotal_pF.toFixed(1),
    cdRefl_pF: res.capacitances.cdReflected_pF.toFixed(1),
    s1Zvs: res.zvs.s1.zvsStatus,
    s1VdsOn: res.zvs.s1.vDs1On.toFixed(1) + 'V',
    td21Win: res.zvs.s1.tdMin !== null ? `[${(res.zvs.s1.tdMin * 1e9).toFixed(0)}ns, ${res.zvs.s1.tdMax ? (res.zvs.s1.tdMax * 1e9).toFixed(0) : 'inf'}ns]` : 'NO ZVS',
    s2Zvs: res.zvs.s2.zvsStatus,
    pLoss: res.losses.pLossTotal.toFixed(2) + 'W',
    eff: res.losses.efficiency.toFixed(2) + '%',
    bPeak: res.magnetics.bPeak_T.toFixed(3) + 'T'
  });

  // Check current regulation accuracy
  const ioErrPct = Math.abs(res.currents.iSecAvg - params.io) / params.io * 100;
  assert(ioErrPct < 3.0, `[${key}] Output current accuracy ${ioErrPct.toFixed(2)}% < 3%`);
  // Check efficiency sanity (85% - 98%)
  assert(res.losses.efficiency > 85 && res.losses.efficiency < 98.5, `[${key}] Realistic efficiency: ${res.losses.efficiency.toFixed(2)}%`);
  // Check S1 & S2 ZVS achieved at nominal design point!
  assert(res.zvs.s1.zvsStatus === 'full', `[${key}] S1 achieves full ZVS at nominal design point`);
  assert(res.zvs.s2.zvsStatus === 'full', `[${key}] S2 achieves full ZVS at nominal design point`);
  // Check waveforms exist & have no NaNs
  const hasNaN = res.waveforms.vSw.some(Number.isNaN) || res.waveforms.iLr.some(Number.isNaN);
  assert(!hasNaN, `[${key}] No NaN in waveforms`);

  // Check dead-time sweep
  const sweep = sweepDeadTime21(params, res);
  assert(sweep.items.length === 64, `[${key}] Dead-time sweep returned 64 points`);
  const shortTd = sweep.items[0]; // 15ns should have partial/hard switching!
  assert(shortTd.vDs1On > 10, `[${key}] Very short td21 (15ns) shows incomplete ZVS (Vds1=${shortTd.vDs1On.toFixed(1)}V)`);

  // Check PDO sweep if multi-output
  if (params.outputMode === 'multi') {
    const pdos = evaluateAllPdos(params, params.vinNom);
    console.log('PDO Summary:', pdos.map(p => `${p.label}: fs=${p.fs_kHz.toFixed(0)}kHz, D=${(p.D * 100).toFixed(0)}%, S1=${p.s1Zvs}, eff=${p.efficiency.toFixed(1)}%`).join(' | '));
    assert(pdos.every(p => p.efficiency > 75 && p.efficiency < 99), `[${key}] All PDO efficiencies valid`);
  }

  // Check ZVS matrix and efficiency curves
  const mat = computeZvsMatrix(params, params.vo, params.io);
  assert(mat.rows.length === 5 && mat.rows[0].cells.length === 5, `[${key}] 5x5 ZVS matrix generated`);
  const effCurves = sweepLoadEfficiency(params, params.vo, params.io);
  assert(effCurves.length === 3 && effCurves[0].points.length === 10, `[${key}] 3x10 efficiency curves generated`);

  // Check Page 1 Multi-Point Spec Optimizer & Commercial E12 snapping
  const opt = optimizeDesignFromSpec(spec, 'efficiency');
  assert(opt.evaluated >= 27, `[${key}] Optimizer evaluated ${opt.evaluated} candidates`);
  assert(opt.optimal.rNom.losses.efficiency >= 88 && opt.optimal.rMax.zvs.s1.zvsStatus === 'full',
    `[${key}] Optimizer achieved ${opt.optimal.rNom.losses.efficiency.toFixed(2)}% with Full ZVS @ Vin_max`);
  assert(opt.srConstraint.met,
    `[${key}] SR voltage rating satisfied: Vpk=${opt.srConstraint.vPeakMax.toFixed(1)}V <= ${opt.srConstraint.vAllowed.toFixed(0)}V`);
  assert(opt.commercial.synth.Co_uF >= opt.optimal.synth.Co_uF,
    `[${key}] Commercial Co (${opt.commercial.synth.Co_uF}uF) >= optimal (${opt.optimal.synth.Co_uF}uF)`);
}

// Explicit Cds_sr waveform & ZVS sensitivity test
console.log('\n========== Testing Cds_sr Impact on Waveforms, Ringing & Dead Time ==========');
{
  const p = DESIGN_PRESETS.pd65_gan;
  const sw = getSwitch(p.switchPresetId);
  const rect = getRect(p.rectifierType, p.rectifierPresetId);
  const baseOpt = optimizeDesignFromSpec({ ...p, sw1: sw, sw2: sw, rect: { ...rect } }, 'efficiency');
  const rSmall = solveOperatingPoint({ ...p, ...baseOpt.optimal.synth, sw1: sw, sw2: sw, rect: { ...rect, cd: 300 } }, { vin: 390, vo: 20, io: 3.25, includeWaveforms: true });
  const rLarge = solveOperatingPoint({ ...p, ...baseOpt.optimal.synth, sw1: sw, sw2: sw, rect: { ...rect, cd: 2500 } }, { vin: 390, vo: 20, io: 3.25, includeWaveforms: true });
  assert(rLarge.zvs.s1.tdMin > rSmall.zvs.s1.tdMin, `Larger Cds_sr increases td21_min (${Math.round(rSmall.zvs.s1.tdMin * 1e9)}ns -> ${Math.round(rLarge.zvs.s1.tdMin * 1e9)}ns)`);
  assert(rLarge.currents.iLrDropAfterS1Off > rSmall.currents.iLrDropAfterS1Off + 0.15, `Larger Cds_sr increases post-S1-off iLr drop (${rSmall.currents.iLrDropAfterS1Off.toFixed(2)}A -> ${rLarge.currents.iLrDropAfterS1Off.toFixed(2)}A)`);
  assert(rLarge.currents.iSecStepAtSrOn > rSmall.currents.iSecStepAtSrOn + 0.5, `Larger Cds_sr increases SR turn-on current step (${rSmall.currents.iSecStepAtSrOn.toFixed(2)}A -> ${rLarge.currents.iSecStepAtSrOn.toFixed(2)}A)`);
  assert(rLarge.srCheck.tSrOn_ns > rSmall.srCheck.tSrOn_ns, `Larger Cds_sr delays SR turn-on after S1 OFF (${rSmall.srCheck.tSrOn_ns.toFixed(1)}ns -> ${rLarge.srCheck.tSrOn_ns.toFixed(1)}ns)`);
  assert(rLarge.srCheck.fRing_MHz < rSmall.srCheck.fRing_MHz, `Larger Cds_sr lowers Lr-Cds_sr ringing freq (${rSmall.srCheck.fRing_MHz.toFixed(1)}MHz -> ${rLarge.srCheck.fRing_MHz.toFixed(1)}MHz)`);
  assert(rLarge.srCheck.overshootV > rSmall.srCheck.overshootV, `Larger Cds_sr increases Vds_sr ringing overshoot (+${rSmall.srCheck.overshootV.toFixed(1)}V -> +${rLarge.srCheck.overshootV.toFixed(1)}V)`);
  assert(rLarge.losses.pCdsSrRing > rSmall.losses.pCdsSrRing, `Larger Cds_sr increases ringing loss (${rSmall.losses.pCdsSrRing.toFixed(4)}W -> ${rLarge.losses.pCdsSrRing.toFixed(4)}W)`);
  assert(rLarge.waveforms.vDsSr.length === rLarge.waveforms.t.length && !rLarge.waveforms.vDsSr.some(Number.isNaN), `vDsSr waveform populated without NaN`);

  // Verify Cstray removed: Ctotal == Cds1 + Cds2 + Cds_sr/N^2
  const expectedCtot = rSmall.capacitances.cds1_pF + rSmall.capacitances.cds2_pF + rSmall.capacitances.cdReflected_pF;
  assert(Math.abs(rSmall.capacitances.cTotal_pF - expectedCtot) < 1e-6, `Ctotal equals Cds1+Cds2+Cds_sr/N^2 with no Cstray (${rSmall.capacitances.cTotal_pF.toFixed(2)} pF)`);

  // Verify expanded-context zoomTd21 (starts left of iLr=iLm ZCS & extends past S1 ON) and zoomTd12 (extends before S1 OFF & after S2 ON)
  const z21 = rLarge.waveforms.zoomTd21;
  const z12 = rLarge.waveforms.zoomTd12;
  assert(z21 && z21.points.length > 100 && z21.tZcsRel !== null && z21.tStart < z21.tZcsRel - 100e-9 && z21.tEnd > z21.td + 150e-9,
    `zoomTd21 covers left of iLr=iLm (${(z21.tStart * 1e9).toFixed(0)}ns < ZCS ${(z21.tZcsRel * 1e9).toFixed(0)}ns) through S1 ON (${(z21.td * 1e9).toFixed(0)}ns) to +${(z21.tEnd * 1e9).toFixed(0)}ns`);
  assert(z12 && z12.points.length > 100 && z12.tStart < -100e-9 && z12.tEnd > z12.td + 180e-9,
    `zoomTd12 covers before S1 OFF (${(z12.tStart * 1e9).toFixed(0)}ns) through S2 ON (${(z12.td * 1e9).toFixed(0)}ns) to +${(z12.tEnd * 1e9).toFixed(0)}ns`);
  assert(!z21.points.some(p => Number.isNaN(p.vSw) || Number.isNaN(p.iLr)) && !z12.points.some(p => Number.isNaN(p.vSw) || Number.isNaN(p.iLr)),
    `zoomTd21 and zoomTd12 contain no NaNs`);
}

if (!allPassed) {
  process.exit(1);
}
console.log('\nALL PHYSICS VERIFICATION TESTS PASSED!');
