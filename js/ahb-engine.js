/**
 * AHB Flyback (Asymmetrical Half-Bridge Flyback) Engineering Physics & Design Engine
 *
 * Topology:
 *  - Input bus: Vin
 *  - High-side MOSFET S1 (Cds1, body diode / 3rd-quadrant)
 *  - Low-side MOSFET S2 (Cds2, body diode / 3rd-quadrant)
 *  - Series resonant / leakage inductance Lr
 *  - Transformer magnetizing inductance Lm, turns ratio N:1 (opposite dot polarity, Flyback)
 *  - Resonant / DC-blocking capacitor Cr (primary bottom to primary GND)
 *  - Secondary SR MOSFET (with Cds_sr) or Diode (with Cd)
 *  - Output capacitor Co, load R (Vo, Io)
 *
 * Includes exact Lr - (Cds_sr / N^2) parasitic resonance modeling across:
 *  - Dead-time ZVS transitions (td21 & td12)
 *  - S1 turn-on ringing overshoot on Vds_sr & primary current iLr
 *  - Post-ZCS S2 turn-off ringing on Vds_sr & primary current iLr
 *  - SR MOSFET voltage rating & derating constraint enforcement in optimizer
 */

import { CORE_LIBRARY, FERRITE_STEINMETZ } from './presets.js';

const MU0 = 4 * Math.PI * 1e-7;

export function getRdsOnHot(rdsOn25, tempCoeff, tj) {
  return rdsOn25 * Math.max(1.0, 1 + tempCoeff * (tj - 25));
}

export function resolveCore(params) {
  const fallback = CORE_LIBRARY.find(c => c.id === params.coreId) || CORE_LIBRARY[1];
  const c = params.core;
  if (!c) return fallback;
  return {
    id: c.id || params.coreId || 'custom',
    name: c.name || fallback.name,
    ae: Math.max(5, Number(c.ae) || fallback.ae),
    ve: Math.max(100, Number(c.ve) || fallback.ve),
    le: Math.max(5, Number(c.le) || fallback.le),
    bSat: Math.max(0.15, Number(c.bSat) || fallback.bSat)
  };
}

/**
 * Compute effective primary-side capacitances for ZVS timing (time-related)
 * and hard-switching energy loss (energy-related).
 * Reflects secondary capacitance Cds_sr (or Cd) across N:1 as Cds_sr / N^2.
 */
export function computeEffectiveCapacitances(params) {
  const N = params.N;
  const cds1Tr = params.sw1.coTr * 1e-12;
  const cds2Tr = params.sw2.coTr * 1e-12;
  const cds1Er = params.sw1.coEr * 1e-12;
  const cds2Er = params.sw2.coEr * 1e-12;
  const cdSec = params.rect.cd * 1e-12;
  const cdReflected = cdSec / (N * N);

  return {
    cds1Tr,
    cds2Tr,
    cds1Er,
    cds2Er,
    cdSec,
    cdReflected,
    cHbTr: cds1Tr + cds2Tr,
    cHbEr: cds1Er + cds2Er,
    cTotalTr: cds1Tr + cds2Tr + cdReflected,
    cTotalEr: cds1Er + cds2Er + cdReflected
  };
}

/**
 * Synthesize passive components (N, Lm, Lr, Cr, Co, Np, Ns, td21, td12)
 * for a given candidate (dMaxTarget, lrLmRatio, kRes, zvsMarginI) from specification.
 */
export function synthesizeDesign(spec) {
  const vinMin = spec.vinMin;
  const vinNom = spec.vinNom;
  const vinMax = spec.vinMax;

  let voMax = spec.vo;
  let ioAtVoMax = spec.io;
  if (spec.outputMode === 'multi' && Array.isArray(spec.pdos) && spec.pdos.length > 0) {
    let best = spec.pdos[0];
    for (const p of spec.pdos) {
      if (p.vo > best.vo || (p.vo === best.vo && p.io > best.io)) best = p;
    }
    voMax = best.vo;
    ioAtVoMax = best.io;
  }

  const fsNom = spec.fsNom * 1e3;
  const dMax = Math.min(0.64, Math.max(0.24, spec.dMaxTarget || 0.44));
  const lrLmRatio = Math.min(0.20, Math.max(0.025, spec.lrLmRatio || 0.06));
  const kRes = Math.min(1.20, Math.max(0.72, spec.kRes || 0.92));

  const vfEff = spec.rect.type === 'sr'
    ? ioAtVoMax * getRdsOnHot(spec.rect.rdsOn25, spec.rect.tempCoeff, spec.tjRect) * 1.5
    : spec.rect.vf;

  // 1. Turns ratio N (allow direct N override from optimizer, or derive from dMax)
  const Nraw = spec.NOverride || ((dMax * vinMin) / ((voMax + vfEff) * (1 + lrLmRatio)));
  const N = Math.max(1.0, Math.round(Nraw * 20) / 20);

  const vroMax = N * (voMax + vfEff);
  const dNom = Math.min(0.72, (vroMax * (1 + lrLmRatio)) / vinNom);
  const dMinVinMax = Math.min(0.72, (vroMax * (1 + lrLmRatio)) / vinMax);

  // 2. Effective capacitances (explicitly incorporating Cds1, Cds2, and Cds_sr/N^2)
  const caps = computeEffectiveCapacitances({
    N,
    sw1: spec.sw1,
    sw2: spec.sw2,
    rect: spec.rect
  });

  // Size Lm so negative magnetizing current overcomes Cds1 + Cds2 + Cds_sr/N^2 at Vin_max
  const iLmAvgMax = ioAtVoMax / N;
  const vCrMinEst = vroMax * 0.80;
  let Lm = (vroMax * (1 - dNom)) / (2 * fsNom * (iLmAvgMax + (spec.zvsMarginI || 0.4)));
  for (let iter = 0; iter < 6; iter++) {
    const Ltot = Lm * (1 + lrLmRatio);
    const zZvs = Math.sqrt(Ltot / Math.max(1e-12, caps.cTotalTr));
    const vTerm = Math.max(0, vinMax * (vinMax - 2 * vCrMinEst));
    const iZvsMinReq = Math.sqrt(vTerm) / zZvs;
    const iNegTarget = iZvsMinReq + (spec.zvsMarginI || 0.35);
    const deltaILmReq = 2 * (iLmAvgMax + iNegTarget);
    Lm = (vroMax * (1 - dNom)) / (fsNom * deltaILmReq);
  }
  const Lm_uH = Math.max(20, Math.round(Lm * 1e6));
  Lm = Lm_uH * 1e-6;

  // 3. Leakage / resonant inductance Lr
  const Lr_uH = Math.max(1.0, Math.round(Lm_uH * lrLmRatio * 10) / 10);
  const Lr = Lr_uH * 1e-6;

  // 4. Resonant capacitor Cr sized for clean AHB secondary ZCS at Vo_max
  const ton2Nom = (1 - dNom) / fsNom;
  const targetAngle = (1.45 * Math.PI) / kRes;
  const Cr_F = Math.pow(ton2Nom / targetAngle, 2) / Lr;
  const Cr_nF = Math.max(4.7, Math.round(Cr_F * 1e9 * 10) / 10);
  const Cr = Cr_nF * 1e-9;

  // 4b. Optional low-voltage switched parallel resonant capacitor Cr_aux (for Vo <= crAuxVThresh)
  let CrAux_nF = 0;
  if (spec.crAuxEnabled) {
    const vThresh = spec.crAuxVThresh ?? 12;
    let lowPdo = null;
    if (spec.outputMode === 'multi' && Array.isArray(spec.pdos)) {
      for (const p of spec.pdos) {
        if (p.vo <= vThresh && (!lowPdo || p.vo * p.io > lowPdo.vo * lowPdo.io)) lowPdo = p;
      }
    }
    const voLow = lowPdo ? lowPdo.vo : Math.min(voMax * 0.5, vThresh);
    const ioLow = lowPdo ? lowPdo.io : ioAtVoMax;
    const vroLow = N * (voLow + vfEff);
    const dLow = Math.min(0.62, Math.max(0.05, (vroLow * (1 + lrLmRatio)) / vinNom));
    const fsLow = Math.max((spec.fsMin || 55) * 1e3, Math.min(fsNom, (vroLow * (1 - dLow)) / Math.max(1e-9, Lm * 2 * (ioLow / N + (spec.zvsMarginI || 0.35)))));
    const ton2Low = (1 - dLow) / fsLow;
    const crLowEff_nF = (Math.pow(ton2Low / targetAngle, 2) / Lr) * 1e9;
    CrAux_nF = Math.max(0, Math.min(Cr_nF * 3.5, Math.round((crLowEff_nF - Cr_nF) * 10) / 10));
  }

  // 5. Output capacitor Co from peak-to-peak ripple voltage target in mV
  const rippleMv = spec.voRipple_mV ?? (spec.voRipplePct ? voMax * spec.voRipplePct * 10 : 200);
  const dVoTarget = Math.max(0.01, rippleMv * 1e-3);
  const coMin_F = (ioAtVoMax * dMax) / (fsNom * (dVoTarget * 0.65));
  const Co_uF = Math.max(100, Math.ceil((coMin_F * 1e6 * 1.5) / 100) * 100);

  // 6. Transformer core turns (Np, Ns) using custom or preset core parameters — safe up to Peak Load!
  const core = resolveCore(spec);
  const peakMult = Math.max(1.0, (spec.peakLoadPct || 100) / 100);
  const iLmPkNomEst = iLmAvgMax + (vroMax * (1 - dMinVinMax)) / (2 * Lm * fsNom);
  const fsPeakEst = Math.max((spec.fsMin || 45) * 1e3, fsNom / Math.sqrt(peakMult));
  const iLmPkPeakEst = iLmAvgMax * peakMult + (vroMax * (1 - dNom)) / (2 * Lm * fsPeakEst);
  const bNomLimit = Math.min(0.28, core.bSat * 0.72);
  const bPeakLimit = Math.min(0.34, core.bSat * 0.85);
  const aeM2 = core.ae * 1e-6;
  const nsMinNom = Math.ceil((Lm * iLmPkNomEst) / (bNomLimit * aeM2 * N));
  const nsMinPeak = Math.ceil((Lm * iLmPkPeakEst) / (bPeakLimit * aeM2 * N));
  const nsMin = Math.max(2, nsMinNom, nsMinPeak);
  const Np = Math.max(8, Math.round(nsMin * N));
  const Ns = Math.max(2, Math.round(Np / N));
  const actualN = Math.round((Np / Ns) * 100) / 100;
  const iLmPkEst = iLmPkNomEst;

  // 7. Initial dead times refined by exact operating point solver
  const iNegEst = Math.max(0.35, (vroMax * (1 - dNom)) / (2 * Lm * fsNom) - iLmAvgMax);
  const td21Est_ns = Math.min(320, Math.max(50, Math.round(((caps.cTotalTr * vinNom) / Math.max(0.3, iNegEst)) * 1e9 * 1.25)));
  const td12Est_ns = Math.min(220, Math.max(35, Math.round(((caps.cTotalTr * vinNom) / Math.max(0.6, iLmPkEst)) * 1e9 * 1.35)));

  const draft = {
    ...spec,
    N: actualN,
    Np,
    Ns,
    Lm_uH,
    Lr_uH,
    Cr_nF,
    CrAux_nF,
    Co_uF,
    td21_ns: td21Est_ns,
    td12_ns: td12Est_ns
  };
  let td21_ns = td21Est_ns;
  let td12_ns = td12Est_ns;
  try {
    const check = solveOperatingPoint(draft, { vin: vinNom, vo: voMax, io: ioAtVoMax, includeWaveforms: false });
    if (check.zvs.s1.tdRecommended !== null) {
      td21_ns = Math.min(380, Math.max(35, Math.round(check.zvs.s1.tdRecommended * 1e9)));
    }
    if (check.zvs.s2.tdRecommended !== null) {
      td12_ns = Math.min(260, Math.max(30, Math.round(check.zvs.s2.tdRecommended * 1e9)));
    }
  } catch (_) {
    // Keep analytical estimate
  }

  return {
    N: actualN,
    Np,
    Ns,
    Lm_uH,
    Lr_uH,
    Cr_nF,
    CrAux_nF,
    Co_uF,
    td21_ns,
    td12_ns,
    fr_kHz: 1 / (2 * Math.PI * Math.sqrt(Lr * Cr)) / 1e3,
    frLow_kHz: 1 / (2 * Math.PI * Math.sqrt(Lr * (Cr_nF + CrAux_nF) * 1e-9)) / 1e3,
    dNom,
    dMaxCalc: dMax,
    lrLmActual: +(Lr_uH / Lm_uH).toFixed(3),
    iLmPkEst
  };
}

/**
 * Simulate dead-time transition S2 -> S1 (td21) using fine-step RK2 integration.
 * Explicitly accounts for Cds1 + Cds2 + Cds_sr/N^2 and tracks clamping current for ringing analysis.
 */
export function simulateDeadTime21({
  td, vin, vro, Lm, Lr, vCr, iLr0, iLm0, secConducting0,
  cHbTr, cTotalTr, vsd1, recordTrace = false
}) {
  const Ltot = Lm + Lr;
  const maxSearch = Math.max(td * 1.5, 1.4e-6);
  const steps = Math.max(260, Math.min(900, Math.ceil(maxSearch / 2e-9)));
  const dt = maxSearch / steps;

  let vSw = 0;
  let iLr = iLr0;
  let iLm = iLm0;
  let secOn = secConducting0 && (iLm - iLr > 1e-5);

  let tdMin = null;
  let tdMax = null;
  let iAtClamp = 0;
  let bodyDiodeActive = false;
  let reachedZvsEver = false;
  let vSwPeakEver = 0;
  let bestValleyT = td;
  let bestValleyV = -1;

  let capturedAtTd = false;
  let vSwAtTd = 0;
  let iLrAtTd = iLr0;
  let iLmAtTd = iLm0;
  let dtCondEnergyAtTd = 0;
  let dtCondTimeAtTd = 0;
  let iBodyDiodePeakAtTd = 0;
  let zvsStatusAtTd = 'hard';
  let lostZvsByOvershoot = false;

  const trace = recordTrace ? [] : null;
  let condEnergy = 0;
  let condTime = 0;
  let bodyPeak = 0;

  for (let k = 0; k <= steps; k++) {
    const t = k * dt;

    if (vSw > bestValleyV && t <= Math.max(td * 2.0, 500e-9)) {
      bestValleyV = vSw;
      bestValleyT = t;
    }

    if (recordTrace && t <= Math.max(td * 1.4, (tdMin || td) * 1.35) + dt) {
      trace.push({ t, vSw, iLr, iLm, secOn, bodyDiodeActive });
    }

    if (!capturedAtTd && t >= td) {
      capturedAtTd = true;
      vSwAtTd = vSw;
      iLrAtTd = iLr;
      iLmAtTd = iLm;
      dtCondEnergyAtTd = condEnergy;
      dtCondTimeAtTd = condTime;
      iBodyDiodePeakAtTd = bodyPeak;

      const vRes = Math.max(0, vin - vSwAtTd);
      if (vRes <= 1.5 && bodyDiodeActive) {
        zvsStatusAtTd = 'full';
      } else if (reachedZvsEver && tdMax !== null && td > tdMax) {
        zvsStatusAtTd = vRes < vin * 0.45 ? 'partial' : 'hard';
        lostZvsByOvershoot = true;
      } else if (vRes < vin * 0.45) {
        zvsStatusAtTd = 'partial';
      } else {
        zvsStatusAtTd = 'hard';
      }
    }

    if (k === steps) break;

    if (bodyDiodeActive) {
      vSw = vin;
      const di = ((vin - vCr) / Ltot) * dt;
      const iNext = iLr + di;
      const iAvg = Math.abs(0.5 * (iLr + Math.min(0, iNext)));
      condEnergy += vsd1 * iAvg * dt;
      condTime += dt;
      if (Math.abs(iLr) > bodyPeak) bodyPeak = Math.abs(iLr);

      if (iNext >= 0) {
        const frac = Math.abs(iLr) / Math.max(1e-12, Math.abs(di));
        if (tdMax === null) tdMax = t + frac * dt;
        bodyDiodeActive = false;
        iLr = Math.max(0, iNext);
        iLm = iLr;
        secOn = false;
      } else {
        iLr = iNext;
        iLm = iNext;
      }
    } else if (secOn) {
      const dv1 = -iLr / cHbTr;
      const di1 = (vSw + vro - vCr) / Lr;
      const dim1 = -vro / Lm;

      const vMid = Math.max(0, vSw + 0.5 * dt * dv1);
      const iLrMid = iLr + 0.5 * dt * di1;

      const dv2 = -iLrMid / cHbTr;
      const di2 = (vMid + vro - vCr) / Lr;

      vSw = vSw + dt * dv2;
      iLr = iLr + dt * di2;
      iLm = iLm + dt * dim1;

      if (iLm - iLr <= 0) {
        secOn = false;
        iLm = iLr;
      }

      if (vSw >= vin) {
        vSw = vin;
        if (tdMin === null) {
          tdMin = t + dt;
          iAtClamp = Math.abs(iLr);
        }
        reachedZvsEver = true;
        if (iLr < 0) {
          bodyDiodeActive = true;
          secOn = false;
          iLm = iLr;
        }
      } else if (vSw < 0) {
        vSw = 0;
      }
    } else {
      const dv1 = -iLr / cTotalTr;
      const di1 = (vSw - vCr) / Ltot;

      const vMid = vSw + 0.5 * dt * dv1;
      const iMid = iLr + 0.5 * dt * di1;

      const dv2 = -iMid / cTotalTr;
      const di2 = (vMid - vCr) / Ltot;

      vSw = vSw + dt * dv2;
      iLr = iLr + dt * di2;
      iLm = iLr;

      if (vSw >= vin) {
        vSw = vin;
        if (tdMin === null) {
          tdMin = t + dt;
          iAtClamp = Math.abs(iLr);
        }
        reachedZvsEver = true;
        if (iLr < 0) {
          bodyDiodeActive = true;
        }
      } else if (vSw < 0) {
        vSw = 0;
        if (iLr > 0) {
          iLr = iLr + (-vCr / Ltot) * dt;
          iLm = iLr;
        }
      }
    }

    if (vSw > vSwPeakEver) vSwPeakEver = vSw;
  }

  const vDs1On = Math.max(0, vin - vSwAtTd);

  let tdRecommended = null;
  if (tdMin !== null) {
    const upperSafe = tdMax !== null ? tdMax * 0.85 : tdMin * 1.8;
    tdRecommended = Math.min(upperSafe, Math.max(tdMin * 1.18, tdMin + 12e-9));
  } else {
    tdRecommended = Math.max(30e-9, bestValleyT);
  }

  return {
    vSwAtTd,
    vDs1On,
    iLrAtTd,
    iLmAtTd,
    iAtClamp,
    dtCondEnergy: dtCondEnergyAtTd,
    dtCondTime: dtCondTimeAtTd,
    iBodyDiodePeak: iBodyDiodePeakAtTd,
    zvsStatus: zvsStatusAtTd,
    lostZvsByOvershoot,
    reachedZvsEver,
    vSwPeakEver,
    tdMin,
    tdMax,
    tdRecommended,
    trace
  };
}

/**
 * Exact 5-state coupled ODE simulation immediately after S1 turns OFF (during td12 and into S2 ON
 * until Cds_sr finishes discharging to 0V / vp reaches -vro):
 *   States: vSw (on C_hb = Cds1+Cds2), iLr (in Lr), iLm (in Lm), vp (on Cds_sr/N^2), vCr (on Cr)
 *
 * Captures the true physical impact of Cds_sr right after S1 OFF:
 *  - Because Cds_sr holds vp positive while Vsw plunges to 0V, Lr sees -(vp + vCr) and iLr drops sharply below iLm!
 *  - The gap (iLm - iLr) is the exact reflected Cds_sr discharge current.
 *  - Once vp hits -vro (Vds_sr = 0V), secondary SR/diode turns on with instantaneous current step N*(iLm - iLr).
 */
export function simulateDeadTime12({
  td, vin, vro, Lm, Lr, Cr, N, vCr, iLr0, cHbTr, cdReflected, vsd2,
  maxExtraS2 = 350e-9, recordTrace = false
}) {
  const Ltot = Lm + Lr;
  const cSecPri = Math.max(1.5e-12, cdReflected || 1.5e-12);
  const wSec = 1 / Math.sqrt(Lr * cSecPri);

  // Adaptive RK2 timestep guaranteeing unconditional stability even for small Cds_sr
  const dtRaw = Math.min(1.5e-9, 0.28 / wSec, td / 40);
  const dt = Math.max(0.25e-9, dtRaw);

  const searchHorizon = Math.max(td * 1.45, td + maxExtraS2, 0.65e-6);
  const maxSteps = Math.min(2400, Math.ceil(searchHorizon / dt));

  let vSw = vin;
  let iLr = iLr0;
  let iLm = iLr0;
  let vp = (vin - vCr) * (Lm / Ltot); // initial primary winding voltage across Cds_sr'
  let vc = vCr;

  let tdMin = null;
  let tdMax = null;
  let tSrOn = null;
  let s2BodyDiodeActive = false;
  let s2SwitchForcedOn = false;
  let srClamped = false;
  let reachedZvsEver = false;
  let vSwMinEver = vin;

  // Captured state right at t = td (S2 gate turn-on instant)
  let capturedAtTd = false;
  let vSwAtTd = vin;
  let iLrAtTd = iLr0;
  let iLmAtTd = iLr0;
  let vpAtTd = vp;
  let vCrAtTd = vCr;
  let dtCondEnergyAtTd = 0;
  let dtCondTimeAtTd = 0;
  let iBodyDiodePeakAtTd = 0;
  let zvsStatusAtTd = 'hard';
  let lostZvsByOvershoot = false;

  // Captured handoff state when BOTH t >= td AND srClamped (start of analytical S2 ON resonant conduction)
  let handoffCaptured = false;
  let handoffState = {
    tExtraS2: 0,
    iLm: iLr0,
    iLr: iLr0,
    vCr: vCr,
    iSecStepAtSrOn: 0
  };
  let iSecStepAtSrOn = 0;

  const trace = recordTrace ? [] : null;
  const traceLimitT = Math.max(td * 1.4, td + 140e-9);
  let condEnergy = 0;
  let condTime = 0;
  let bodyPeak = 0;
  let qSecPreTd = 0; // secondary forward charge delivered if SR turns on before td12 ends

  const voRef = Math.max(0, vro / N);

  for (let k = 0; k <= maxSteps; k++) {
    const t = k * dt;

    if (recordTrace && t <= traceLimitT + dt) {
      const iSecWinding = N * Math.max(0, iLm - iLr);
      const iSecFwd = srClamped ? iSecWinding : 0;
      const vDsSr = Math.max(0, voRef + vp / N);
      trace.push({ t, vSw, iLr, iLm, vp, vCr: vc, vDsSr, iSecFwd, iSecWinding, srClamped, bodyDiodeActive: s2BodyDiodeActive });
    }

    if (!capturedAtTd && t >= td) {
      capturedAtTd = true;
      vSwAtTd = vSw;
      iLrAtTd = iLr;
      iLmAtTd = iLm;
      vpAtTd = vp;
      vCrAtTd = vc;
      dtCondEnergyAtTd = condEnergy;
      dtCondTimeAtTd = condTime;
      iBodyDiodePeakAtTd = bodyPeak;

      if (vSwAtTd <= 1.5 && (s2BodyDiodeActive || reachedZvsEver)) {
        zvsStatusAtTd = (tdMax !== null && td > tdMax) ? (vSwAtTd < vin * 0.45 ? 'partial' : 'hard') : 'full';
        if (tdMax !== null && td > tdMax) lostZvsByOvershoot = true;
      } else if (reachedZvsEver && tdMax !== null && td > tdMax) {
        zvsStatusAtTd = vSwAtTd < vin * 0.45 ? 'partial' : 'hard';
        lostZvsByOvershoot = true;
      } else if (vSwAtTd < vin * 0.45) {
        zvsStatusAtTd = 'partial';
      } else {
        zvsStatusAtTd = 'hard';
      }

      // Now S2 MOSFET turns ON, forcing vSw = 0 for any remaining Cds_sr discharge
      s2SwitchForcedOn = true;
      vSw = 0;
    }

    if (capturedAtTd && !handoffCaptured && (srClamped || t >= td + maxExtraS2)) {
      handoffCaptured = true;
      handoffState = {
        tExtraS2: Math.max(0, t - td),
        iLm,
        iLr,
        vCr: vc,
        iSecStepAtSrOn
      };
    }

    // Stop early once we have both td capture, handoff, tdMax (or horizon), and trace
    if (capturedAtTd && handoffCaptured && (!recordTrace || t > traceLimitT) && (tdMax !== null || t >= Math.max(td * 1.4, 380e-9))) {
      break;
    }

    if (k === maxSteps) break;

    const vSwFixedZero = s2BodyDiodeActive || s2SwitchForcedOn;

    // Track body diode conduction energy during dead time (before td)
    if (!capturedAtTd && s2BodyDiodeActive) {
      const iPos = Math.max(0, iLr);
      condEnergy += vsd2 * iPos * dt;
      condTime += dt;
      if (iPos > bodyPeak) bodyPeak = iPos;
    }

    // Track any secondary forward current during dead time (after SR clamps before td)
    if (srClamped && !handoffCaptured) {
      qSecPreTd += Math.max(0, iLm - iLr) * dt;
    }

    // RK2 step on coupled 5-state system
    const evalDeriv = (vs, ir, im, v_p, v_c) => {
      const dvs = vSwFixedZero ? 0 : (-ir / cHbTr);
      const dir = (vs - v_p - v_c) / Lr;
      const dim = v_p / Lm;
      const dvp = srClamped ? 0 : ((ir - im) / cSecPri);
      const dvc = ir / Cr;
      return [dvs, dir, dim, dvp, dvc];
    };

    const k1 = evalDeriv(vSw, iLr, iLm, vp, vc);
    const vsMid = vSwFixedZero ? 0 : Math.max(0, Math.min(vin, vSw + 0.5 * dt * k1[0]));
    const irMid = iLr + 0.5 * dt * k1[1];
    const imMid = iLm + 0.5 * dt * k1[2];
    const vpMid = srClamped ? -vro : Math.max(-vro, vp + 0.5 * dt * k1[3]);
    const vcMid = vc + 0.5 * dt * k1[4];

    const k2 = evalDeriv(vsMid, irMid, imMid, vpMid, vcMid);
    const vSwNext = vSwFixedZero ? 0 : (vSw + dt * k2[0]);
    const iLrNext = iLr + dt * k2[1];
    const iLmNext = iLm + dt * k2[2];
    const vpNext = srClamped ? -vro : (vp + dt * k2[3]);
    const vcNext = vc + dt * k2[4];

    // Check S2 body diode clamping (before td)
    if (!s2SwitchForcedOn) {
      if (!s2BodyDiodeActive && vSwNext <= 0) {
        vSw = 0;
        if (tdMin === null) tdMin = t + dt;
        reachedZvsEver = true;
        if (iLrNext > 0) s2BodyDiodeActive = true;
      } else if (s2BodyDiodeActive && iLrNext <= 0) {
        // S2 body diode current crossed zero -> turns off
        if (tdMax === null) {
          const frac = Math.max(0, iLr) / Math.max(1e-12, iLr - iLrNext);
          tdMax = t + frac * dt;
        }
        s2BodyDiodeActive = false;
        vSw = Math.max(0, vSwNext);
      } else {
        vSw = Math.max(0, Math.min(vin, vSwNext));
      }
    } else {
      vSw = 0;
    }

    iLr = iLrNext;
    iLm = iLmNext;
    vc = vcNext;

    // Check SR / Diode turn-on clamp (vp <= -vro => Vds_sr = 0V)
    if (!srClamped && vpNext <= -vro) {
      vp = -vro;
      srClamped = true;
      tSrOn = t + dt;
      iSecStepAtSrOn = N * Math.max(0, iLm - iLr);
    } else if (!srClamped) {
      vp = vpNext;
    } else {
      vp = -vro;
    }

    if (vSw < vSwMinEver) vSwMinEver = vSw;
  }

  let tdRecommended = null;
  if (tdMin !== null) {
    const upperSafe = tdMax !== null ? tdMax * 0.85 : tdMin * 1.8;
    tdRecommended = Math.min(upperSafe, Math.max(tdMin * 1.18, tdMin + 10e-9));
  }

  return {
    vSwAtTd,
    vDs2On: Math.max(0, vSwAtTd),
    iLrAtTd,
    iLmAtTd,
    vpAtTd,
    vCrAtTd,
    iLrDropDuringTd12: iLr0 - iLrAtTd,
    tSrOn,
    iSecStepAtSrOn,
    qSecPreTd,
    handoffState,
    dtCondEnergy: dtCondEnergyAtTd,
    dtCondTime: dtCondTimeAtTd,
    iBodyDiodePeak: iBodyDiodePeakAtTd,
    zvsStatus: zvsStatusAtTd,
    lostZvsByOvershoot,
    reachedZvsEver,
    vSwMinEver,
    tdMin,
    tdMax,
    tdRecommended,
    trace
  };
}

/**
 * Fast lightweight post-S1-off coupled 5-state step for use inside evaluateCycle's Newton solver.
 * Computes exact (I2_m, I2_r, Vc2, tExtraS2, qSecPreTd) after Cds_sr finishes discharging!
 */
function fastPostS1Off({ vin, vro, Lm, Lr, Cr, td12, cHbTr, cdReflected, I1, Vc1, maxExtraS2 }) {
  const Ltot = Lm + Lr;
  const cSecPri = Math.max(1.5e-12, cdReflected || 1.5e-12);
  const wSec = 1 / Math.sqrt(Lr * cSecPri);
  const dtTarget = Math.max(0.35e-9, Math.min(2.0e-9, 0.28 / wSec));
  const nTd = Math.min(240, Math.max(24, Math.ceil(td12 / dtTarget)));
  const dt = td12 / nTd;
  const nExtraMax = Math.min(360, Math.ceil(maxExtraS2 / dt));

  let vSw = vin;
  let iLr = I1;
  let iLm = I1;
  let vp = (vin - Vc1) * (Lm / Ltot);
  let vc = Vc1;
  let vSwZero = false;
  let srClamped = false;
  let qSecPre = 0;

  const rk2Step = (h) => {
    if (h <= 1e-15) return;
    const dvs1 = vSwZero ? 0 : (-iLr / cHbTr);
    const dir1 = (vSw - vp - vc) / Lr;
    const dim1 = vp / Lm;
    const dvp1 = srClamped ? 0 : ((iLr - iLm) / cSecPri);
    const dvc1 = iLr / Cr;

    const vsM = vSwZero ? 0 : Math.max(0, vSw + 0.5 * h * dvs1);
    const irM = iLr + 0.5 * h * dir1;
    const imM = iLm + 0.5 * h * dim1;
    const vpM = srClamped ? -vro : Math.max(-vro, vp + 0.5 * h * dvp1);
    const vcM = vc + 0.5 * h * dvc1;

    const dvs2 = vSwZero ? 0 : (-irM / cHbTr);
    const dir2 = (vsM - vpM - vcM) / Lr;
    const dim2 = vpM / Lm;
    const dvp2 = srClamped ? 0 : ((irM - imM) / cSecPri);
    const dvc2 = irM / Cr;

    const vSwNext = vSwZero ? 0 : (vSw + h * dvs2);
    const iLrNext = iLr + h * dir2;
    const iLmNext = iLm + h * dim2;
    const vpNext = srClamped ? -vro : (vp + h * dvp2);
    const vcNext = vc + h * dvc2;

    // Detect smooth fractional crossing of vSw -> 0 or vp -> -vro within step h
    let fSw = 2;
    let fSr = 2;
    if (!vSwZero && vSwNext <= 0 && vSw > 0) {
      fSw = vSw / Math.max(1e-12, vSw - vSwNext);
    }
    if (!srClamped && vpNext <= -vro && vp > -vro) {
      fSr = (vp + vro) / Math.max(1e-12, vp - vpNext);
    }

    if (fSw < 1 || fSr < 1) {
      const fMin = Math.min(1, Math.max(0, Math.min(fSw, fSr)));
      const iLrCross = iLr + fMin * (iLrNext - iLr);
      const iLmCross = iLm + fMin * (iLmNext - iLm);
      if (srClamped) {
        qSecPre += 0.5 * (Math.max(0, iLm - iLr) + Math.max(0, iLmCross - iLrCross)) * (fMin * h);
      }
      vSw = vSwZero ? 0 : Math.max(0, vSw + fMin * (vSwNext - vSw));
      iLr = iLrCross;
      iLm = iLmCross;
      vp = srClamped ? -vro : Math.max(-vro, vp + fMin * (vpNext - vp));
      vc = vc + fMin * (vcNext - vc);

      if (fSw <= fSr) {
        vSw = 0;
        vSwZero = true;
      }
      if (fSr <= fSw) {
        vp = -vro;
        srClamped = true;
      }
      // Integrate the remainder of the step smoothly in the new mode
      const hRem = (1 - fMin) * h;
      if (hRem > 1e-14) rk2Step(hRem);
      return;
    }

    if (srClamped) {
      qSecPre += 0.5 * (Math.max(0, iLm - iLr) + Math.max(0, iLmNext - iLrNext)) * h;
    }
    vSw = vSwZero ? 0 : vSwNext;
    iLr = iLrNext;
    iLm = iLmNext;
    vp = srClamped ? -vro : vpNext;
    vc = vcNext;
  };

  // Phase A: Dead time td12 (exact nTd steps -> lands at t = td12 exactly)
  for (let k = 0; k < nTd; k++) {
    rk2Step(dt);
  }

  // Phase B: S2 turns ON at t = td12 -> vSw clamped to 0; continue until Cds_sr finishes discharging
  vSw = 0;
  vSwZero = true;
  let tExtraS2 = 0;
  if (!srClamped) {
    for (let k = 0; k < nExtraMax; k++) {
      const iLrPrev = iLr, iLmPrev = iLm, vpPrev = vp, vcPrev = vc;
      // Single unclamped step to check exact SR clamp instant
      const dir1 = (0 - vp - vc) / Lr;
      const dim1 = vp / Lm;
      const dvp1 = (iLr - iLm) / cSecPri;
      const dvc1 = iLr / Cr;

      const irM = iLr + 0.5 * dt * dir1;
      const imM = iLm + 0.5 * dt * dim1;
      const vpM = vp + 0.5 * dt * dvp1;
      const vcM = vc + 0.5 * dt * dvc1;

      const iLrNext = iLr + dt * ((0 - vpM - vcM) / Lr);
      const iLmNext = iLm + dt * (vpM / Lm);
      const vpNext = vp + dt * ((irM - imM) / cSecPri);
      const vcNext = vc + dt * (irM / Cr);

      if (vpNext <= -vro) {
        const frac = Math.min(1, Math.max(0, (vpPrev + vro) / Math.max(1e-12, vpPrev - vpNext)));
        iLr = iLrPrev + frac * (iLrNext - iLrPrev);
        iLm = iLmPrev + frac * (iLmNext - iLmPrev);
        vc = vcPrev + frac * (vcNext - vcPrev);
        vp = -vro;
        srClamped = true;
        tExtraS2 += frac * dt;
        break;
      }
      iLr = iLrNext;
      iLm = iLmNext;
      vp = vpNext;
      vc = vcNext;
      tExtraS2 += dt;
    }
  }

  return {
    I2_m: iLm,
    I2_r: iLr,
    Vc2: vc,
    srClamped,
    tExtraS2,
    qSecPre
  };
}

/**
 * Exact piecewise-analytical evaluation of one AHB Flyback switching cycle
 * for given (I0, Vc0, D) at fixed Ts, including exact post-S1-off Cds_sr current drop.
 */
function evaluateCycle(I0, Vc0, D, { vin, vro, Lm, Lr, Cr, N, Ts, td12, td21, cHbTr, cdReflected }) {
  const tAct = Math.max(200e-9, Ts - td12 - td21);
  const ton1 = D * tAct;
  const ton2 = (1 - D) * tAct;

  const Ltot = Lm + Lr;
  const w1 = 1 / Math.sqrt(Ltot * Cr);
  const Z1 = Math.sqrt(Ltot / Cr);
  const wr = 1 / Math.sqrt(Lr * Cr);
  const Zr = Math.sqrt(Lr / Cr);

  // Interval 1: S1 ON
  const c1 = Math.cos(w1 * ton1);
  const s1 = Math.sin(w1 * ton1);
  const I1 = I0 * c1 + ((vin - Vc0) / Z1) * s1;
  const Vc1 = vin - (vin - Vc0) * c1 + I0 * Z1 * s1;

  // Interval 2: Exact coupled 5-state post-S1-off transition (td12 + any remaining Cds_sr discharge)
  const post = fastPostS1Off({
    vin, vro, Lm, Lr, Cr, td12,
    cHbTr: cHbTr || 120e-12,
    cdReflected: cdReflected || 10e-12,
    I1, Vc1,
    maxExtraS2: Math.min(ton2 * 0.45, 320e-9)
  });

  const I2_m = post.I2_m;
  const I2_r = post.I2_r;
  const Vc2 = post.Vc2;
  const tExtraS2 = post.tExtraS2;

  // Interval 3: S2 ON (remaining duration after Cds_sr finishes discharging)
  const remAfterExtra = Math.max(10e-9, ton2 - tExtraS2);
  const vThresh = vro * (1 + Lr / Lm);
  let qSecPri = post.qSecPre;

  // Check if small post-Cds_sr step current decays to 0 before vCr reaches vThresh
  let tDip = 0;
  let I2d_m = I2_m;
  let I2d_r = I2_r;
  let Vc2d = Vc2;
  let secConducted = post.srClamped && (I2_m - I2_r > 1e-5 || (-vro / Lm - (vro - Vc2) / Lr) > 0);

  if (post.srClamped && (I2_m - I2_r > 1e-5) && Vc2 < vThresh) {
    const iSecEarly = (t) => (I2_m - (vro / Lm) * t) - (I2_r * Math.cos(wr * t) + ((vro - Vc2) / Zr) * Math.sin(wr * t));
    const tDipMax = Math.min(remAfterExtra, (0.55 * Math.PI) / wr);
    const nDipScan = 36;
    let prevVal = I2_m - I2_r;
    for (let j = 1; j <= nDipScan; j++) {
      const t = (j / nDipScan) * tDipMax;
      const val = iSecEarly(t);
      if (val <= 0) {
        let a = ((j - 1) / nDipScan) * tDipMax;
        let b = t;
        for (let k = 0; k < 16; k++) {
          const m = 0.5 * (a + b);
          if (iSecEarly(m) > 0) a = m;
          else b = m;
        }
        tDip = 0.5 * (a + b);
        const cwd = Math.cos(wr * tDip);
        const swd = Math.sin(wr * tDip);
        const iLmDip = I2_m - (vro / Lm) * tDip;
        const vCrDip = vro - (vro - Vc2) * cwd + I2_r * Zr * swd;
        const intILmDip = I2_m * tDip - 0.5 * (vro / Lm) * tDip * tDip;
        const intILrDip = Cr * (vCrDip - Vc2);
        qSecPri += Math.max(0, intILmDip - intILrDip);
        I2d_m = iLmDip;
        I2d_r = iLmDip;
        Vc2d = vCrDip;
        secConducted = false;
        break;
      }
      if (val > prevVal) break; // passed local minimum > 0; stays conducting!
      prevVal = val;
    }
  }

  const remAfterDip = Math.max(10e-9, remAfterExtra - tDip);
  let tauStart = 0;
  let I2s_m = I2d_m;
  let I2s_r = I2d_r;
  let Vc2s = Vc2d;

  if (!secConducted) {
    const iAvg2 = 0.5 * (I2d_m + I2d_r);
    const vAt = (t) => Vc2d * Math.cos(w1 * t) + iAvg2 * Z1 * Math.sin(w1 * t);
    const nPre = 32;
    for (let j = 1; j <= nPre; j++) {
      const t = (j / nPre) * remAfterDip;
      if (vAt(t) > vThresh) {
        let a = ((j - 1) / nPre) * remAfterDip;
        let b = t;
        for (let k = 0; k < 14; k++) {
          const m = 0.5 * (a + b);
          if (vAt(m) <= vThresh) a = m;
          else b = m;
        }
        tauStart = 0.5 * (a + b);
        I2s_m = iAvg2 * Math.cos(w1 * tauStart) - (Vc2d / Z1) * Math.sin(w1 * tauStart);
        I2s_r = I2s_m;
        Vc2s = vAt(tauStart);
        secConducted = true;
        break;
      }
    }
  }

  let I3_m, I3_r, Vc3;
  let secReachedZcs = true;
  let tc = 0;
  let vCrAtZcs = Vc2s;
  const remTon2 = remAfterDip - tauStart;

  if (secConducted && remTon2 > 1e-10) {
    // Note: I2s_m != I2s_r when Cds_sr step persists into main conduction!
    const iSecAt = (t) => (I2s_m - (vro / Lm) * t) - (I2s_r * Math.cos(wr * t) + ((vro - Vc2s) / Zr) * Math.sin(wr * t));
    tc = remTon2;
    secReachedZcs = false;
    const nScan = 72;
    for (let j = 1; j <= nScan; j++) {
      const t = (j / nScan) * remTon2;
      if (iSecAt(t) <= 0) {
        let a = ((j - 1) / nScan) * remTon2;
        let b = t;
        for (let k = 0; k < 18; k++) {
          const m = 0.5 * (a + b);
          if (iSecAt(m) > 0) a = m;
          else b = m;
        }
        tc = 0.5 * (a + b);
        secReachedZcs = true;
        break;
      }
    }

    const cw = Math.cos(wr * tc);
    const sw = Math.sin(wr * tc);
    const iLmTc = I2s_m - (vro / Lm) * tc;
    const iLrTc = I2s_r * cw + ((vro - Vc2s) / Zr) * sw;
    const vCrTc = vro - (vro - Vc2s) * cw + I2s_r * Zr * sw;
    vCrAtZcs = vCrTc;

    const intILm = I2s_m * tc - 0.5 * (vro / Lm) * tc * tc;
    const intILr = Cr * (vCrTc - Vc2s);
    qSecPri += Math.max(0, intILm - intILr);

    if (secReachedZcs && tc < remTon2) {
      const u = remTon2 - tc;
      const cu = Math.cos(w1 * u);
      const su = Math.sin(w1 * u);
      I3_m = iLmTc * cu - (vCrTc / Z1) * su;
      I3_r = I3_m;
      Vc3 = vCrTc * cu + iLmTc * Z1 * su;
    } else {
      I3_m = iLmTc;
      I3_r = iLrTc;
      Vc3 = vCrTc;
      const iDiff = Math.max(0, I3_m - I3_r);
      const vComm = Math.max(20, vin + vro - Vc3);
      const tComm = (Lr * iDiff) / vComm;
      qSecPri += 0.5 * iDiff * tComm;
    }
  } else {
    const iAvg2 = 0.5 * (I2d_m + I2d_r);
    I3_m = iAvg2 * Math.cos(w1 * remAfterDip) - (Vc2d / Z1) * Math.sin(w1 * remAfterDip);
    I3_r = I3_m;
    Vc3 = Vc2d * Math.cos(w1 * remAfterDip) + iAvg2 * Z1 * Math.sin(w1 * remAfterDip);
  }

  // Interval 4: td21
  const Iend = I3_m + ((0.5 * vin - Vc3) / Ltot) * td21;
  const VcEnd = Vc3 + (0.5 * (I3_r + Iend) * td21) / Cr;
  const ioCalc = (N * qSecPri) / Ts;

  return {
    I1, Vc1, I2_m, I2_r, Vc2, tExtraS2, tDip, I2d_m, I2d_r, Vc2d,
    I2s_m, I2s_r, Vc2s, I3_m, I3_r, Vc3, vCrAtZcs,
    Iend, VcEnd,
    ton1, ton2, tauStart, tc,
    secConducted, secReachedZcs,
    qSecPri, ioCalc, Ts
  };
}

function solve3x3(J, rhs) {
  const A = [
    [J[0][0], J[0][1], J[0][2], rhs[0]],
    [J[1][0], J[1][1], J[1][2], rhs[1]],
    [J[2][0], J[2][1], J[2][2], rhs[2]]
  ];
  for (let c = 0; c < 3; c++) {
    let piv = c;
    for (let r = c + 1; r < 3; r++) {
      if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    }
    if (Math.abs(A[piv][c]) < 1e-14) return null;
    [A[c], A[piv]] = [A[piv], A[c]];
    for (let r = c + 1; r < 3; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 4; k++) A[r][k] -= f * A[c][k];
    }
  }
  const x = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    let sum = A[i][3];
    for (let k = i + 1; k < 3; k++) sum -= A[i][k] * x[k];
    x[i] = sum / A[i][i];
  }
  return x;
}

function solveSteadyState3D(baseParams, ioTarget) {
  const { vin, vro, Lm, Lr, Cr, N, Ts } = baseParams;

  const dInit = Math.min(0.75, Math.max(0.03, (vro * (1 + Lr / Lm)) / vin));
  const dIEst = (vro * (1 - dInit) * Ts) / Lm;
  const dVcEst = (ioTarget * dInit * Ts) / (N * Cr);

  const initialGuesses = [
    [ioTarget / N - 0.5 * dIEst, Math.max(2, vro * (1 + Lr / Lm) - 0.5 * dVcEst), dInit],
    [ioTarget / N - 0.5 * dIEst, Math.max(2, vro * 0.85), dInit * 0.90],
    [ioTarget / N - 0.35 * dIEst, Math.max(2, vro * 0.95), Math.min(0.80, dInit * 1.05)]
  ];

  let bestGlobal = null;
  let bestGlobalNorm = Infinity;

  const evalErrNorm = (I0, Vc0, D, r) => {
    const f0 = r.Iend - I0;
    const f1 = (r.VcEnd - Vc0) / Math.max(20, vin * 0.25);
    const f2 = (r.ioCalc - ioTarget) / Math.max(0.5, ioTarget);
    return Math.sqrt(f0 * f0 + f1 * f1 + f2 * f2);
  };

  for (const guess of initialGuesses) {
    let [I0, Vc0, D] = guess;
    let r = evaluateCycle(I0, Vc0, D, baseParams);
    let norm = evalErrNorm(I0, Vc0, D, r);

    if (norm < bestGlobalNorm) {
      bestGlobalNorm = norm;
      bestGlobal = { I0, Vc0, D, res: r, norm };
    }

    for (let iter = 0; iter < 24; iter++) {
      if (norm < 1e-5) break;

      const F = [r.Iend - I0, r.VcEnd - Vc0, r.ioCalc - ioTarget];
      const h0 = 1e-4;
      const h1 = 1e-3;
      const h2 = 1e-5;

      const r0 = evaluateCycle(I0 + h0, Vc0, D, baseParams);
      const r1 = evaluateCycle(I0, Vc0 + h1, D, baseParams);
      const r2 = evaluateCycle(I0, Vc0, D + h2, baseParams);

      const J = [
        [(r0.Iend - h0 - r.Iend) / h0, (r1.Iend - r.Iend) / h1, (r2.Iend - r.Iend) / h2],
        [(r0.VcEnd - r.VcEnd) / h0, (r1.VcEnd - h1 - r.VcEnd) / h1, (r2.VcEnd - r.VcEnd) / h2],
        [(r0.ioCalc - r.ioCalc) / h0, (r1.ioCalc - r.ioCalc) / h1, (r2.ioCalc - r.ioCalc) / h2]
      ];

      const dx = solve3x3(J, [-F[0], -F[1], -F[2]]);
      if (!dx || dx.some(v => !Number.isFinite(v))) break;

      const maxScale = Math.min(
        1.0,
        2.0 / Math.max(1e-9, Math.abs(dx[0])),
        45.0 / Math.max(1e-9, Math.abs(dx[1])),
        0.08 / Math.max(1e-9, Math.abs(dx[2]))
      );

      let accepted = false;
      let alpha = maxScale;
      for (let ls = 0; ls < 7; ls++) {
        const nI = I0 + alpha * dx[0];
        const nV = Math.max(0.5, Math.min(vin * 0.96, Vc0 + alpha * dx[1]));
        const nD = Math.max(0.015, Math.min(0.86, D + alpha * dx[2]));
        const nr = evaluateCycle(nI, nV, nD, baseParams);
        const nNorm = evalErrNorm(nI, nV, nD, nr);
        if (nNorm < norm) {
          I0 = nI; Vc0 = nV; D = nD; r = nr; norm = nNorm;
          accepted = true;
          break;
        }
        alpha *= 0.45;
      }

      if (norm < bestGlobalNorm) {
        bestGlobalNorm = norm;
        bestGlobal = { I0, Vc0, D, res: r, norm };
      }
      if (!accepted) break;
    }

    if (bestGlobalNorm < 1e-4) break;
  }

  return bestGlobal;
}

function getSpecVoMax(params) {
  let voMax = params.vo || 20;
  if (params.outputMode === 'multi' && Array.isArray(params.pdos) && params.pdos.length > 0) {
    for (const p of params.pdos) {
      if (p.vo > voMax) voMax = p.vo;
    }
  }
  return voMax;
}

/**
 * Commercial AHB Conduction Mode & Frequency Controller:
 *  - Heavy / Nominal / Peak load -> CrM (Critical Conduction Mode):
 *      Switching frequency varies strictly within the CrM band [fsMin, fsMax].
 *  - Light load (natural CrM frequency > fsMax) -> DCM (Light-Load Frequency Foldback):
 *      Active switching pulse runs at the CrM->DCM boundary (fsMax, ioCrit), followed by
 *      a zero-current DCM idle interval tDcmIdle > 0 so effective fs folds back below fsMax.
 *  - Low output voltage (vo <= 0.58 * voMax & natural CrM frequency < fsMin) -> Low-Vo DCM:
 *      Leaves CrM lower bound fsMin and runs in low-Vo DCM (down to 25 kHz anti-audible floor).
 */
function determineConductionModeAndTiming(params, vin, vo, io, vfEff, caps) {
  const { N, Lm, Lr, fsMin, fsMax, fsNom, zvsMarginI } = params;
  const fsNomHz = (fsNom || 120) * 1e3;

  if (params.controlMode !== 'variable_freq') {
    const Ts = 1 / fsNomHz;
    return {
      fs: fsNomHz,
      Ts,
      fsAct: fsNomHz,
      TsAct: Ts,
      tDcmIdle: 0,
      etaAct: 1,
      ioActive: io,
      opMode: 'FIXED',
      modeReason: '定頻 PWM',
      hitFsMinInCrm: false
    };
  }

  const fsMinHz = Math.max(20e3, (fsMin || 60) * 1e3);
  const fsMaxHz = Math.max(fsMinHz + 5e3, (fsMax || 240) * 1e3);
  const voMax = getSpecVoMax(params);
  const isLowVo = vo <= voMax * 0.58;

  const vro = N * (vo + vfEff);
  const dEst = Math.min(0.72, Math.max(0.03, (vro * (1 + Lr / Lm)) / vin));
  const Ltot = Lm + Lr;
  const zZvs = Math.sqrt(Ltot / Math.max(1e-12, caps.cTotalTr));
  const vCrEst = Math.min(vin * 0.78, vro * 0.85);
  const vTerm = Math.max(0, vin * (vin - 2 * vCrEst));
  const iZvsReq = Math.sqrt(vTerm) / zZvs;

  // Rated current reference for smooth CrM negative-current adaptation
  let ioNomRef = params.io || 3.0;
  if (params.outputMode === 'multi' && Array.isArray(params.pdos) && params.pdos.length > 0) {
    const matched = params.pdos.find(p => Math.abs(p.vo - vo) < 0.25);
    if (matched) ioNomRef = matched.io;
  }
  const loadScale = Math.min(1.0, io / Math.max(0.4, ioNomRef));
  // Controller regulates the magnetizing-current negative valley (ILm_neg) at S2 turn-off.
  // If the user fixes an explicit ILm_neg target (A), it is used directly; else ZVS-required + margin.
  const ilmNegFixed = params.ilmNegTarget > 0 ? params.ilmNegTarget : 0;
  const iNegTarget = ilmNegFixed > 0
    ? ilmNegFixed
    : iZvsReq + Math.max(0.08, (zvsMarginI || 0.35) * (0.20 + 0.70 * loadScale));
  const deltaIReq = 2 * (io / N + iNegTarget);
  const fsCrmNatural = (vro * (1 - dEst)) / Math.max(1e-9, Lm * deltaIReq);

  // Case 1: Light load exceeds CrM fs_max -> Transition into DCM (Frequency Foldback with idle tDcmIdle > 0)
  if (fsCrmNatural > fsMaxHz) {
    const TsAct = 1 / fsMaxHz;
    const iNegBound = ilmNegFixed > 0 ? ilmNegFixed : iZvsReq + Math.max(0.08, (zvsMarginI || 0.35) * 0.35);
    const ioCritRaw = N * ((vro * (1 - dEst)) / Math.max(1e-9, 2 * Lm * fsMaxHz) - iNegBound);
    const ioCrit = Math.max(io * 1.06, Math.max(0.18, ioCritRaw));
    const etaAct = Math.max(0.05, Math.min(0.96, io / ioCrit));
    const Ts = TsAct / etaAct;
    const fs = 1 / Ts;
    return {
      fs,
      Ts,
      fsAct: fsMaxHz,
      TsAct,
      tDcmIdle: Math.max(0, Ts - TsAct),
      etaAct,
      ioActive: io / etaAct,
      opMode: 'DCM',
      modeReason: isLowVo ? '低壓輕載 DCM' : '輕載 DCM 折返',
      hitFsMinInCrm: false
    };
  }

  // Case 2: Low output voltage falls below CrM fs_min -> Transition into Low-Vo DCM (outside CrM band)
  if (isLowVo && fsCrmNatural < fsMinHz) {
    const fsLowDcm = Math.max(25e3, fsCrmNatural);
    const Ts = 1 / fsLowDcm;
    return {
      fs: fsLowDcm,
      Ts,
      fsAct: fsLowDcm,
      TsAct: Ts,
      tDcmIdle: 0,
      etaAct: 1,
      ioActive: io,
      opMode: 'DCM',
      modeReason: '低壓 DCM',
      hitFsMinInCrm: false
    };
  }

  // Case 3: Heavy / Nominal / Peak load -> CrM strictly clamped within [fs_min, fs_max]
  const hitFsMinInCrm = fsCrmNatural < fsMinHz;
  const fsCrm = Math.max(fsMinHz, Math.min(fsMaxHz, fsCrmNatural));
  const Ts = 1 / fsCrm;
  return {
    fs: fsCrm,
    Ts,
    fsAct: fsCrm,
    TsAct: Ts,
    tDcmIdle: 0,
    etaAct: 1,
    ioActive: io,
    opMode: 'CrM',
    modeReason: hitFsMinInCrm ? 'CrM (達 fs_min 下限)' : 'CrM 變頻',
    hitFsMinInCrm
  };
}

function computeSnubbedTurnOffEnergy(iOff, vin, tf, cHb) {
  const I = Math.abs(iOff);
  if (I < 1e-5 || tf <= 0) return 0;
  const vAtTf = (I * tf) / (2 * cHb);
  if (vAtTf <= vin) {
    return (I * I * tf * tf) / (24 * cHb);
  } else {
    const tv = Math.sqrt((2 * cHb * vin * tf) / I);
    const e1 = (I * I * Math.pow(tv, 3)) / (6 * cHb * tf) - (I * I * Math.pow(tv, 4)) / (8 * cHb * tf * tf);
    const rem = 1 - tv / tf;
    const e2 = 0.5 * vin * I * tf * rem * rem;
    return Math.max(0, e1 + e2);
  }
}

/**
 * Public operating-point solver.
 * Control model (as in commercial AHB controllers): the IC regulates the NEGATIVE magnetizing
 * current ILm_neg at S2 turn-off (sets fs in CrM), and the dead times are NOT programmed but
 * result from the ZVS transition itself (Cds1+Cds2+Cds_sr/N^2 swing driven by ILm_neg).
 * With params.deadTimeAuto === true, td21 / td12 are derived from the ILm_neg-driven transition.
 */
export function solveOperatingPoint(params, opPoint = {}) {
  if (params.deadTimeAuto !== true) return solveOperatingPointCore(params, opPoint);
  let p = { ...params };
  for (let i = 0; i < 2; i++) {
    const r = solveOperatingPointCore(p, { ...opPoint, includeWaveforms: false });
    const t21 = r.zvs.s1.tdRecommended;
    const t12 = r.zvs.s2.tdRecommended;
    p = {
      ...p,
      td21_ns: t21 !== null ? Math.min(500, Math.max(15, Math.round(t21 * 1e9))) : p.td21_ns,
      td12_ns: t12 !== null ? Math.min(350, Math.max(15, Math.round(t12 * 1e9))) : p.td12_ns
    };
  }
  const out = solveOperatingPointCore(p, opPoint);
  out.timing.deadTimeAuto = true;
  out.timing.iNegTarget_A = params.ilmNegTarget > 0 ? params.ilmNegTarget : null;
  return out;
}

/**
 * Full Operating Point Solver including:
 *  - Commercial CrM (variable frequency strictly in [fs_min, fs_max]) + Light-Load / Low-Vo DCM
 *  - Exact 5-state coupled post-S1-off transient (Cds_sr discharge & instantaneous iLr drop!)
 *  - Exact Lr - (Cds_sr / N^2) parasitic resonance on Vds_sr(t), iLr(t), peak SR voltage overshoot, and ringing losses
 */
function solveOperatingPointCore(params, opPoint = {}) {
  const vin = opPoint.vin ?? params.vinNom;
  const vo = opPoint.vo ?? params.vo;
  const io = Math.max(0.05, opPoint.io ?? params.io);

  const N = params.N;
  const Lm = params.Lm_uH * 1e-6;
  const Lr = params.Lr_uH * 1e-6;
  const crMain_nF = params.Cr_nF;
  const crAux_nF = params.CrAux_nF || 0;
  const crAuxVThresh = params.crAuxVThresh ?? 12;
  const crAuxActive = !!(params.crAuxEnabled && crAux_nF > 0 && vo <= crAuxVThresh);
  const crEff_nF = crAuxActive ? (crMain_nF + crAux_nF) : crMain_nF;
  const Cr = crEff_nF * 1e-9;
  const Co = params.Co_uF * 1e-6;
  const td12 = params.td12_ns * 1e-9;
  const td21 = params.td21_ns * 1e-9;

  const rds1Hot = getRdsOnHot(params.sw1.rdsOn25, params.sw1.tempCoeff, params.tjSwitch);
  const rds2Hot = getRdsOnHot(params.sw2.rdsOn25, params.sw2.tempCoeff, params.tjSwitch);
  const rdsSrHot = params.rect.type === 'sr'
    ? getRdsOnHot(params.rect.rdsOn25, params.rect.tempCoeff, params.tjRect)
    : 0;

  const vfEff = params.rect.type === 'sr'
    ? Math.max(0.02, io * rdsSrHot * 1.6)
    : params.rect.vf + io * (params.rect.rd || 0);
  const vro = N * (vo + vfEff);

  const caps = computeEffectiveCapacitances(params);

  const modeInfo = determineConductionModeAndTiming({ ...params, Lm, Lr, Cr }, vin, vo, io, vfEff, caps);
  const { fs, Ts, fsAct, TsAct, tDcmIdle, etaAct, ioActive, hitFsMinInCrm } = modeInfo;
  let { opMode, modeReason } = modeInfo;

  const baseCycleParams = {
    vin, vro, Lm, Lr, Cr, N, Ts: TsAct, td12, td21,
    cHbTr: caps.cHbTr,
    cdReflected: caps.cdReflected
  };
  const solved = solveSteadyState3D(baseCycleParams, ioActive);
  const { I0, Vc0, D: DAct, res } = solved;
  const { ton1, ton2, tExtraS2, tDip, tauStart, tc } = res;
  const D = ton1 / Ts;

  // Low-Vo secondary DCM detection: if Vo is low and secondary finishes well before S2 OFF
  const voMax = getSpecVoMax(params);
  if (opMode === 'CrM' && tDcmIdle === 0 && vo <= voMax * 0.58 && res.secReachedZcs && (tauStart + tc) / Math.max(1e-9, ton2) < 0.72) {
    opMode = 'DCM';
    modeReason = '低壓 DCM';
  }

  // --- Detailed Dead-Time Simulations ---
  const secStillOnAtTd21 = res.secConducted && !res.secReachedZcs && (res.I3_m - res.I3_r > 1e-4);

  const dt21Sim = simulateDeadTime21({
    td: td21,
    vin,
    vro,
    Lm,
    Lr,
    vCr: res.Vc3,
    iLr0: res.I3_r,
    iLm0: res.I3_m,
    secConducting0: secStillOnAtTd21,
    cHbTr: caps.cHbTr,
    cTotalTr: caps.cTotalTr,
    vsd1: params.sw1.vsd,
    recordTrace: !!opPoint.includeWaveforms
  });

  const dt12Sim = simulateDeadTime12({
    td: td12,
    vin,
    vro,
    Lm,
    Lr,
    Cr,
    N,
    vCr: res.Vc1,
    iLr0: res.I1,
    cHbTr: caps.cHbTr,
    cdReflected: caps.cdReflected,
    vsd2: params.sw2.vsd,
    maxExtraS2: Math.min(ton2 * 0.45, 350e-9),
    recordTrace: !!opPoint.includeWaveforms
  });

  // --- Exact Lr - (Cds_sr / N^2) Parasitic Resonance Model ---
  const Ltot = Lm + Lr;
  const kM = Lm / Ltot;
  const Lring = (Lr * Lm) / Ltot;
  const cSecPri = Math.max(1e-13, caps.cdReflected);
  const wRing = 1 / Math.sqrt(Lring * cSecPri);
  const fRing_MHz = (wRing / (2 * Math.PI)) / 1e6;
  const zRing = Math.sqrt(Lring / cSecPri);
  const rDamp = (params.rAcPri || 0.2) + rds1Hot + N * N * (params.rAcSec || 0.01) + 4.5;
  const zetaRing = Math.min(0.42, Math.max(0.11, rDamp / (2 * zRing) + 0.09));
  const wdRing = wRing * Math.sqrt(Math.max(0.05, 1 - zetaRing * zetaRing));

  const dvp1 = dt21Sim.vDs1On * kM;
  const iCap1 = (caps.cdReflected / Math.max(1e-13, caps.cTotalTr)) * (dt21Sim.iAtClamp || Math.abs(dt21Sim.iLrAtTd));
  const eRing1 = 0.5 * cSecPri * dvp1 * dvp1 + 0.5 * Lring * iCap1 * iCap1;

  const remAfterExtra = Math.max(10e-9, ton2 - tExtraS2);
  const hasPostZcs = res.secConducted && res.secReachedZcs && (tDip + tauStart + tc < remAfterExtra - 5e-9);
  const dvpZcs = hasPostZcs ? Math.max(0, vro - res.vCrAtZcs * kM) : 0;
  const eRingZcs = hasPostZcs ? 0.5 * cSecPri * dvpZcs * dvpZcs : 0;
  const pCdsSrRing = (eRing1 + eRingZcs) * fs;

  // --- Sample Full Cycle Waveforms (exact post-S1-off Cds_sr current drop included!) ---
  const w1 = 1 / Math.sqrt(Ltot * Cr);
  const Z1 = Math.sqrt(Ltot / Cr);
  const wr = 1 / Math.sqrt(Lr * Cr);
  const Zr = Math.sqrt(Lr / Cr);

  const nS1 = 150;
  const nD12 = 40;
  const nExtra = tExtraS2 > 1e-9 ? 20 : 0;
  const nS2 = 170;
  const nD21 = 30;

  let sumS1Sq = 0, sumS2Sq = 0, sumPriSq = 0, sumSecSq = 0, sumSec = 0;
  let iPriPk = -1e9, iPriMin = 1e9, iLmMax = -1e9, iLmMin = 1e9, iSecPk = 0;
  let vCrMax = -1e9, vCrMin = 1e9;
  let vDiodeIdealMax = 0;
  let vDiodePeakWithRing = 0;

  const waveforms = opPoint.includeWaveforms ? {
    t: [], vSw: [], vDs1: [], iLr: [], iLm: [], iSec: [], vCr: [], vDsSr: [], g1: [], g2: []
  } : null;

  const pushPt = (t, vSw, iLr, iLm, iSec, vCr, vDsSr, g1, g2) => {
    if (!waveforms) return;
    waveforms.t.push(t);
    waveforms.vSw.push(vSw);
    waveforms.vDs1.push(vin - vSw);
    waveforms.iLr.push(iLr);
    waveforms.iLm.push(iLm);
    waveforms.iSec.push(iSec);
    waveforms.vCr.push(vCr);
    waveforms.vDsSr.push(vDsSr);
    waveforms.g1.push(g1);
    waveforms.g2.push(g2);
  };

  // Helper to lookup nearest point from dt12Sim.trace at local time tLocal
  const sampleDt12Trace = (tLocal) => {
    const tr = dt12Sim.trace;
    if (!tr || tr.length < 2) {
      return {
        vSw: tLocal < td12 ? vin * (1 - tLocal / Math.max(1e-12, td12)) : 0,
        iLr: dt12Sim.iLrAtTd,
        iLm: dt12Sim.iLmAtTd,
        vCr: res.Vc1,
        vDsSr: Math.max(0, vo + ((vin * (1 - Math.min(1, tLocal / Math.max(1e-12, td12))) - res.Vc1) * kM) / N),
        iSecFwd: 0
      };
    }
    const tMax = tr[tr.length - 1].t;
    const idx = Math.min(tr.length - 1, Math.max(0, Math.round((tLocal / Math.max(1e-12, tMax)) * (tr.length - 1))));
    return tr[idx];
  };

  // Segment 1: S1 ON
  const dt1 = ton1 / nS1;
  for (let i = 0; i < nS1; i++) {
    const tau = (i + 0.5) * dt1;
    const c = Math.cos(w1 * tau);
    const s = Math.sin(w1 * tau);
    const iLm = I0 * c + ((vin - Vc0) / Z1) * s;
    const vCr = vin - (vin - Vc0) * c + I0 * Z1 * s;

    const env1 = Math.exp(-zetaRing * wRing * tau);
    const cosR1 = Math.cos(wdRing * tau);
    const sinR1 = Math.sin(wdRing * tau);
    const vpEq = (vin - vCr) * kM;
    const vpRing = env1 * (-dvp1 * cosR1 + (iCap1 * zRing - (zetaRing * dvp1) / Math.sqrt(1 - zetaRing * zetaRing)) * sinR1);
    const diLrRing = env1 * ((dvp1 / zRing) * sinR1 + iCap1 * cosR1);

    const iLr = iLm + diLrRing;
    const vDsSrIdeal = Math.max(0, vo + vpEq / N);
    const vDsSr = Math.max(0, vo + (vpEq + vpRing) / N);

    if (vDsSrIdeal > vDiodeIdealMax) vDiodeIdealMax = vDsSrIdeal;
    if (vDsSr > vDiodePeakWithRing) vDiodePeakWithRing = vDsSr;

    sumS1Sq += iLr * iLr * dt1;
    sumPriSq += iLr * iLr * dt1;
    if (iLr > iPriPk) iPriPk = iLr;
    if (iLr < iPriMin) iPriMin = iLr;
    if (iLm > iLmMax) iLmMax = iLm;
    if (iLm < iLmMin) iLmMin = iLm;
    if (vCr > vCrMax) vCrMax = vCr;
    if (vCr < vCrMin) vCrMin = vCr;

    pushPt(i * dt1, vin, iLr, iLm, 0, vCr, vDsSr, 1, 0);
  }

  // Segment 2: td12 (exact coupled 5-state Cds_sr discharge & sharp iLr drop!)
  const dt2 = td12 / nD12;
  for (let i = 0; i < nD12; i++) {
    const tLocal = (i + 0.5) * dt2;
    const pt = sampleDt12Trace(tLocal);
    sumPriSq += pt.iLr * pt.iLr * dt2;
    sumSecSq += pt.iSecFwd * pt.iSecFwd * dt2;
    sumSec += pt.iSecFwd * dt2;
    if (pt.iSecFwd > iSecPk) iSecPk = pt.iSecFwd;
    pushPt(ton1 + i * dt2, pt.vSw, pt.iLr, pt.iLm, pt.iSecFwd, pt.vCr, pt.vDsSr, 0, 0);
  }

  // Segment 3a (optional): Extra S2 ON while large Cds_sr finishes discharging to 0V
  if (nExtra > 0) {
    const dtEx = tExtraS2 / nExtra;
    for (let i = 0; i < nExtra; i++) {
      const tLocal = td12 + (i + 0.5) * dtEx;
      const pt = sampleDt12Trace(tLocal);
      sumS2Sq += pt.iLr * pt.iLr * dtEx;
      sumPriSq += pt.iLr * pt.iLr * dtEx;
      sumSecSq += pt.iSecFwd * pt.iSecFwd * dtEx;
      sumSec += pt.iSecFwd * dtEx;
      if (pt.iSecFwd > iSecPk) iSecPk = pt.iSecFwd;
      pushPt(ton1 + td12 + i * dtEx, 0, pt.iLr, pt.iLm, pt.iSecFwd, pt.vCr, pt.vDsSr, 0, 1);
    }
  }

  // Segment 3b: Main S2 ON (resonant conduction starting from exact post-Cds_sr-discharge I2s_m & I2s_r!)
  const dt3 = remAfterExtra / nS2;
  const cwTc = Math.cos(wr * tc);
  const swTc = Math.sin(wr * tc);
  const iLmTc = res.I2s_m - (vro / Lm) * tc;
  const vCrTc = vro - (vro - res.Vc2s) * cwTc + res.I2s_r * Zr * swTc;

  for (let i = 0; i < nS2; i++) {
    const tau = (i + 0.5) * dt3;
    let iLr, iLm, vCr, iSec, vDsSr;
    if (tDip > 0 && tau < tDip) {
      const cw = Math.cos(wr * tau);
      const sw = Math.sin(wr * tau);
      iLm = res.I2_m - (vro / Lm) * tau;
      iLr = res.I2_r * cw + ((vro - res.Vc2) / Zr) * sw;
      vCr = vro - (vro - res.Vc2) * cw + res.I2_r * Zr * sw;
      iSec = Math.max(0, N * (iLm - iLr));
      vDsSr = 0;
    } else if (!res.secConducted || tau < tDip + tauStart) {
      const u = Math.max(0, tau - tDip);
      const iAvg2 = 0.5 * (res.I2d_m + res.I2d_r);
      const cu = Math.cos(w1 * u);
      const su = Math.sin(w1 * u);
      iLm = iAvg2 * cu - (res.Vc2d / Z1) * su;
      iLr = iLm;
      vCr = res.Vc2d * cu + iAvg2 * Z1 * su;
      iSec = 0;
      vDsSr = Math.max(0, vo - (vCr * kM) / N);
    } else if (tau <= tDip + tauStart + tc) {
      const u = tau - (tDip + tauStart);
      const cw = Math.cos(wr * u);
      const sw = Math.sin(wr * u);
      iLm = res.I2s_m - (vro / Lm) * u;
      iLr = res.I2s_r * cw + ((vro - res.Vc2s) / Zr) * sw;
      vCr = vro - (vro - res.Vc2s) * cw + res.I2s_r * Zr * sw;
      iSec = Math.max(0, N * (iLm - iLr));
      vDsSr = 0;
    } else {
      const u = tau - (tDip + tauStart + tc);
      const cu = Math.cos(w1 * u);
      const su = Math.sin(w1 * u);
      iLm = iLmTc * cu - (vCrTc / Z1) * su;
      vCr = vCrTc * cu + iLmTc * Z1 * su;
      iSec = 0;

      const env2 = Math.exp(-zetaRing * wRing * u);
      const vpEq2 = -vCr * kM;
      const vpRing2 = -dvpZcs * env2 * Math.cos(wdRing * u);
      const diLrRing2 = (dvpZcs / zRing) * env2 * Math.sin(wdRing * u);

      iLr = iLm + diLrRing2;
      vDsSr = Math.max(0, vo + (vpEq2 + vpRing2) / N);
      if (vDsSr > vDiodePeakWithRing) vDiodePeakWithRing = vDsSr;
    }

    sumS2Sq += iLr * iLr * dt3;
    sumPriSq += iLr * iLr * dt3;
    sumSecSq += iSec * iSec * dt3;
    sumSec += iSec * dt3;
    if (iLr > iPriPk) iPriPk = iLr;
    if (iLr < iPriMin) iPriMin = iLr;
    if (iLm > iLmMax) iLmMax = iLm;
    if (iLm < iLmMin) iLmMin = iLm;
    if (iSec > iSecPk) iSecPk = iSec;
    if (vCr > vCrMax) vCrMax = vCr;
    if (vCr < vCrMin) vCrMin = vCr;

    pushPt(ton1 + td12 + tExtraS2 + i * dt3, 0, iLr, iLm, iSec, vCr, vDsSr, 0, 1);
  }

  // Segment 4: td21
  const dt4 = td21 / nD21;
  for (let i = 0; i <= nD21; i++) {
    const frac = i / nD21;
    const tLocal = frac * td21;
    let vSw = dt21Sim.vSwAtTd * frac;
    let iLr = res.I3_r;
    let iLm = res.I3_m;
    if (dt21Sim.trace && dt21Sim.trace.length > 1) {
      const tEnd = dt21Sim.trace[dt21Sim.trace.length - 1].t;
      const idx = Math.min(dt21Sim.trace.length - 1, Math.floor((tLocal / Math.max(1e-12, tEnd)) * (dt21Sim.trace.length - 1)));
      vSw = dt21Sim.trace[idx].vSw;
      iLr = dt21Sim.trace[idx].iLr;
      iLm = dt21Sim.trace[idx].iLm;
    }
    const vDsSr = Math.max(0, vo + ((vSw - res.Vc3) * kM) / N);
    if (vDsSr > vDiodePeakWithRing) vDiodePeakWithRing = vDsSr;
    if (i < nD21) sumPriSq += iLr * iLr * dt4;
    pushPt(ton1 + td12 + ton2 + tLocal, vSw, iLr, iLm, 0, res.Vc3, vDsSr, 0, 0);
  }

  // Segment 5 (Light-Load DCM Idle Interval): both S1 & S2 OFF, iLr = iLm = iSec = 0, Vsw settles to VCr
  if (tDcmIdle > 1e-10) {
    const nDcm = 28;
    const vStartDcm = Math.min(vin, Math.max(0, dt21Sim.vSwAtTd));
    const vSettle = Math.min(vin, Math.max(0, Vc0));
    const dV = vStartDcm - vSettle;
    const wDcm = 1 / Math.sqrt(Ltot * Math.max(1e-12, caps.cTotalTr));
    for (let i = 1; i <= nDcm; i++) {
      const u = (i / nDcm) * tDcmIdle;
      const damp = Math.exp(-u / Math.max(150e-9, tDcmIdle * 0.14));
      const vSw = Math.min(vin, Math.max(0, vSettle + dV * damp * Math.cos(wDcm * u)));
      const vDsSr = Math.max(0, vo + ((vSw - vSettle) * kM) / N);
      pushPt(TsAct + u, vSw, 0, 0, 0, vSettle, vDsSr, 0, 0);
    }
  }

  // --- Expanded-Context Dead-Time Zoom Traces ---
  // 1) td(S2->S1): from left of (iLr = iLm) ZCS point through td21 to past S1 turn-on
  // 2) td(S1->S2): with generous pre-S1-OFF and post-S2-ON margins showing Cds_sr current drop
  if (waveforms) {
    const evalSeg1Pt = (tau) => {
      const c = Math.cos(w1 * tau);
      const s = Math.sin(w1 * tau);
      const iLm = I0 * c + ((vin - Vc0) / Z1) * s;
      const vCr = vin - (vin - Vc0) * c + I0 * Z1 * s;
      const env1 = Math.exp(-zetaRing * wRing * tau);
      const cosR1 = Math.cos(wdRing * tau);
      const sinR1 = Math.sin(wdRing * tau);
      const vpEq = (vin - vCr) * kM;
      const vpRing = env1 * (-dvp1 * cosR1 + (iCap1 * zRing - (zetaRing * dvp1) / Math.sqrt(1 - zetaRing * zetaRing)) * sinR1);
      const diLrRing = env1 * ((dvp1 / zRing) * sinR1 + iCap1 * cosR1);
      const iLr = iLm + diLrRing;
      const vDsSr = Math.max(0, vo + (vpEq + vpRing) / N);
      return { vSw: vin, iLr, iLm, iSec: 0, vDsSr };
    };

    const evalSeg3bPt = (tau) => {
      let iLr, iLm, vCr, iSec, vDsSr;
      if (tDip > 0 && tau < tDip) {
        const cw = Math.cos(wr * tau);
        const sw = Math.sin(wr * tau);
        iLm = res.I2_m - (vro / Lm) * tau;
        iLr = res.I2_r * cw + ((vro - res.Vc2) / Zr) * sw;
        vCr = vro - (vro - res.Vc2) * cw + res.I2_r * Zr * sw;
        iSec = Math.max(0, N * (iLm - iLr));
        vDsSr = 0;
      } else if (!res.secConducted || tau < tDip + tauStart) {
        const u = Math.max(0, tau - tDip);
        const iAvg2 = 0.5 * (res.I2d_m + res.I2d_r);
        const cu = Math.cos(w1 * u);
        const su = Math.sin(w1 * u);
        iLm = iAvg2 * cu - (res.Vc2d / Z1) * su;
        iLr = iLm;
        vCr = res.Vc2d * cu + iAvg2 * Z1 * su;
        iSec = 0;
        vDsSr = Math.max(0, vo - (vCr * kM) / N);
      } else if (tau <= tDip + tauStart + tc) {
        const u = tau - (tDip + tauStart);
        const cw = Math.cos(wr * u);
        const sw = Math.sin(wr * u);
        iLm = res.I2s_m - (vro / Lm) * u;
        iLr = res.I2s_r * cw + ((vro - res.Vc2s) / Zr) * sw;
        vCr = vro - (vro - res.Vc2s) * cw + res.I2s_r * Zr * sw;
        iSec = Math.max(0, N * (iLm - iLr));
        vDsSr = 0;
      } else {
        const u = tau - (tDip + tauStart + tc);
        const cu = Math.cos(w1 * u);
        const su = Math.sin(w1 * u);
        iLm = iLmTc * cu - (vCrTc / Z1) * su;
        vCr = vCrTc * cu + iLmTc * Z1 * su;
        iSec = 0;
        const env2 = Math.exp(-zetaRing * wRing * u);
        const vpEq2 = -vCr * kM;
        const vpRing2 = -dvpZcs * env2 * Math.cos(wdRing * u);
        const diLrRing2 = (dvpZcs / zRing) * env2 * Math.sin(wdRing * u);
        iLr = iLm + diLrRing2;
        vDsSr = Math.max(0, vo + (vpEq2 + vpRing2) / N);
      }
      return { vSw: 0, iLr, iLm, iSec, vDsSr };
    };

    const interpTrace = (tr, tLocal) => {
      if (!tr || tr.length < 2) return null;
      if (tLocal <= tr[0].t) return tr[0];
      const last = tr[tr.length - 1];
      if (tLocal >= last.t) return last;
      let lo = 0, hi = tr.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (tr[mid].t <= tLocal) lo = mid;
        else hi = mid;
      }
      const a = tr[lo], b = tr[hi];
      const f = (tLocal - a.t) / Math.max(1e-15, b.t - a.t);
      return {
        vSw: a.vSw + f * (b.vSw - a.vSw),
        iLr: a.iLr + f * (b.iLr - a.iLr),
        iLm: a.iLm + f * (b.iLm - a.iLm),
        iSecFwd: (a.iSecFwd || 0) + f * ((b.iSecFwd || 0) - (a.iSecFwd || 0)),
        vDsSr: (a.vDsSr || 0) + f * ((b.vDsSr || 0) - (a.vDsSr || 0))
      };
    };

    // --- Zoom Window 1: td(S2 -> S1) (extend td21 / 2 on left & right of [0, td21]) ---
    const hasZcs21 = res.secConducted && res.secReachedZcs;
    const tPostZcs = hasZcs21 ? Math.max(0, remAfterExtra - (tDip + tauStart + tc)) : 0;
    const halfTd21 = 0.5 * td21;
    const tStart21 = -Math.min(remAfterExtra, halfTd21);
    const postMargin21 = Math.min(ton1 * 0.45, halfTd21);
    const tEnd21 = td21 + postMargin21;
    const pts21 = [];

    const nPre21 = 64;
    for (let i = 0; i <= nPre21; i++) {
      const tRel = tStart21 + (i / nPre21) * (0 - tStart21);
      const tau = Math.max(0, Math.min(remAfterExtra, remAfterExtra + tRel));
      const p = evalSeg3bPt(tau);
      pts21.push({ t: tRel, vSw: p.vSw, iLr: p.iLr, iLm: p.iLm, iSec: p.iSec, vDsSr: p.vDsSr });
    }
    const nDt21 = 96;
    for (let i = 1; i <= nDt21; i++) {
      const tRel = (i / nDt21) * td21;
      const trPt = interpTrace(dt21Sim.trace, tRel);
      const vSw = trPt ? trPt.vSw : dt21Sim.vSwAtTd * (i / nDt21);
      const iLr = trPt ? trPt.iLr : res.I3_r;
      const iLm = trPt ? trPt.iLm : res.I3_m;
      const iSec = Math.max(0, N * (iLm - iLr));
      const vDsSr = Math.max(0, vo + ((vSw - res.Vc3) * kM) / N);
      pts21.push({ t: tRel, vSw, iLr, iLm, iSec, vDsSr });
    }
    const nPost21 = 64;
    for (let i = 0; i <= nPost21; i++) {
      const tau = (i / nPost21) * postMargin21;
      const tRel = td21 + tau;
      const p = evalSeg1Pt(tau);
      pts21.push({ t: tRel, vSw: p.vSw, iLr: p.iLr, iLm: p.iLm, iSec: p.iSec, vDsSr: p.vDsSr });
    }
    waveforms.zoomTd21 = {
      tStart: tStart21,
      tEnd: tEnd21,
      td: td21,
      tZcsRel: (hasZcs21 && -tPostZcs >= tStart21) ? -tPostZcs : null,
      tdMin: dt21Sim.tdMin,
      tdMax: dt21Sim.tdMax,
      vDs1On: dt21Sim.vDs1On,
      points: pts21
    };

    // --- Zoom Window 2: td(S1 -> S2) (extend td12 / 2 on left & right of [0, td12]) ---
    const halfTd12 = 0.5 * td12;
    const tStart12 = -Math.min(ton1 * 0.45, halfTd12);
    const postMargin12 = Math.min(ton2 * 0.45, halfTd12);
    const tEnd12 = td12 + postMargin12;
    const pts12 = [];

    const nPre12 = 56;
    for (let i = 0; i <= nPre12; i++) {
      const tRel = tStart12 + (i / nPre12) * (0 - tStart12);
      const tau = Math.max(0, Math.min(ton1, ton1 + tRel));
      const p = evalSeg1Pt(tau);
      pts12.push({ t: tRel, vSw: p.vSw, iLr: p.iLr, iLm: p.iLm, iSec: p.iSec, vDsSr: p.vDsSr });
    }
    const dt12Span = td12 + tExtraS2;
    const dt12VisibleEnd = Math.min(dt12Span, tEnd12);
    const nDt12 = 96;
    for (let i = 1; i <= nDt12; i++) {
      const tRel = (i / nDt12) * dt12VisibleEnd;
      const trPt = interpTrace(dt12Sim.trace, tRel) || sampleDt12Trace(tRel);
      pts12.push({
        t: tRel,
        vSw: tRel >= td12 ? 0 : trPt.vSw,
        iLr: trPt.iLr,
        iLm: trPt.iLm,
        iSec: trPt.iSecFwd || 0,
        vDsSr: trPt.vDsSr || 0
      });
    }
    const postRem12 = Math.max(0, tEnd12 - dt12Span);
    const nPost12 = 56;
    if (postRem12 > 1e-11) {
      for (let i = 1; i <= nPost12; i++) {
        const tau = (i / nPost12) * postRem12;
        const tRel = dt12Span + tau;
        const p = evalSeg3bPt(tau);
        pts12.push({ t: tRel, vSw: 0, iLr: p.iLr, iLm: p.iLm, iSec: p.iSec, vDsSr: p.vDsSr });
      }
    }
    waveforms.zoomTd12 = {
      tStart: tStart12,
      tEnd: tEnd12,
      td: td12,
      tSrOn: dt12Sim.tSrOn,
      iLrDrop: dt12Sim.iLrDropDuringTd12,
      iSecStep: dt12Sim.iSecStepAtSrOn,
      vDs2On: dt12Sim.vDs2On,
      points: pts12
    };
  }

  const iS1Rms = Math.sqrt(sumS1Sq / Ts);
  const iS2Rms = Math.sqrt(sumS2Sq / Ts);
  const iPriRms = Math.sqrt(sumPriSq / Ts);
  const iSecRms = Math.sqrt(sumSecSq / Ts);
  const iSecAvg = sumSec / Ts;
  const iCoRms = Math.sqrt(Math.max(0, iSecRms * iSecRms - iSecAvg * iSecAvg));

  // --- Complete Loss Model (Unified Power Switch — driven strictly by user inputs!) ---
  // In Light-Load DCM (tDcmIdle > 0), Vsw settles near Vc0 before next S1 turn-on (valley switching, iLr=0)
  const inIdleDcm = tDcmIdle > 1e-10;
  let pS1On = 0;
  if (inIdleDcm) {
    const vValley = Math.max(0, vin - Vc0);
    dt21Sim.vDs1On = vValley;
    dt21Sim.zvsStatus = vValley < vin * 0.15 ? 'full' : 'partial';
    pS1On = (0.5 * caps.cTotalEr * vValley * vValley) * fs;
  } else if (dt21Sim.vDs1On > 1.5) {
    const eCoss1 = 0.5 * caps.cTotalEr * dt21Sim.vDs1On * dt21Sim.vDs1On;
    const eOverlap1 = 0.5 * dt21Sim.vDs1On * Math.abs(dt21Sim.iLrAtTd) * ((params.sw1.tonSw || 8) * 1e-9);
    const eQrr1 = ((params.sw2.qrr || 0) > 0 && dt21Sim.vDs1On > vin * 0.25 && dt21Sim.iLrAtTd > 0)
      ? (params.sw2.qrr * 1e-9) * vin
      : 0;
    pS1On = (eCoss1 + eOverlap1 + eQrr1) * fs;
  }

  let pS2On = 0;
  if (dt12Sim.vDs2On > 1.5) {
    const eCoss2 = 0.5 * caps.cTotalEr * dt12Sim.vDs2On * dt12Sim.vDs2On;
    const eOverlap2 = 0.5 * dt12Sim.vDs2On * Math.abs(dt12Sim.iLrAtTd) * ((params.sw2.tonSw || 8) * 1e-9);
    const eQrr2 = ((params.sw1.qrr || 0) > 0 && dt12Sim.vDs2On > vin * 0.25 && dt12Sim.iLrAtTd < 0)
      ? (params.sw1.qrr * 1e-9) * vin
      : 0;
    pS2On = (eCoss2 + eOverlap2 + eQrr2) * fs;
  }

  const pS1Off = computeSnubbedTurnOffEnergy(res.I1, vin, params.sw1.tf * 1e-9, caps.cHbTr) * fs;
  const pS2Off = computeSnubbedTurnOffEnergy(res.I3_r, vin, params.sw2.tf * 1e-9, caps.cHbTr) * fs;

  const pS1Cond = iS1Rms * iS1Rms * rds1Hot;
  const pS2Cond = iS2Rms * iS2Rms * rds2Hot;

  const pDt1 = inIdleDcm ? 0 : (dt21Sim.dtCondEnergy * fs);
  const pDt2 = dt12Sim.dtCondEnergy * fs;

  const pGatePri = (params.sw1.qg * 1e-9 * params.sw1.vgs + params.sw2.qg * 1e-9 * params.sw2.vgs) * fs;

  // Secondary Rectifier Losses (now explicitly including Cds_sr Lr-ringing loss!)
  const vDiodeMax = Math.max(vDiodeIdealMax, vo + ((vin - vCrMin) / N) * kM);
  const vDiodePeak = Math.max(vDiodeMax, vDiodePeakWithRing);
  let pRectCond = 0;
  let pRectSw = pCdsSrRing; // Lr-Cds_sr parasitic ringing / damping loss
  let pRectGate = 0;
  if (params.rect.type === 'sr') {
    pRectCond = iSecRms * iSecRms * rdsSrHot;
    pRectGate = (params.rect.qg * 1e-9) * (params.rect.vgs || 10) * fs;
    const tSrDt = (params.rect.srDeadTime || 25) * 1e-9;
    pRectSw += (params.rect.vf || 0.75) * (iSecPk * 0.20) * tSrDt * fs;
    if (!res.secReachedZcs) {
      const iSecEnd = Math.max(0, N * (res.I3_m - res.I3_r));
      pRectSw += 0.5 * vDiodePeak * iSecEnd * 15e-9 * fs;
    }
  } else {
    pRectCond = params.rect.vf * io + iSecRms * iSecRms * (params.rect.rd || 0);
    if (!res.secReachedZcs) {
      pRectSw += ((params.rect.qrr || 0) * 1e-9) * vDiodePeak * fs;
    }
  }
  const pRectTotal = pRectCond + pRectSw + pRectGate;

  const pXfrmCu = iPriRms * iPriRms * params.rAcPri + iSecRms * iSecRms * params.rAcSec;
  const core = resolveCore(params);
  const np = Math.max(4, params.Np || Math.round(N * 6));
  const aeM2 = core.ae * 1e-6;
  const veM3 = core.ve * 1e-9;
  const deltaB = (Lm * Math.max(0, iLmMax - iLmMin)) / (np * aeM2);
  const bPeak = (Lm * Math.max(Math.abs(iLmMax), Math.abs(iLmMin))) / (np * aeM2);
  const st = FERRITE_STEINMETZ.pc95;
  const pvCore = st.kc * Math.pow(fsAct, st.alpha) * Math.pow(Math.max(1e-4, deltaB / 2), st.beta);
  const pXfrmCore = pvCore * veM3 * etaAct;
  const airGap_mm = ((MU0 * np * np * aeM2) / Lm) * 1e3;

  // Resonant capacitor ESR + switched parallel Cr_aux branch loss (current splits by C ratio)
  const shareMain = crAuxActive ? (crMain_nF / crEff_nF) : 1;
  const shareAux = crAuxActive ? (crAux_nF / crEff_nF) : 0;
  const iCrMainRms = iPriRms * shareMain;
  const iCrAuxRms = iPriRms * shareAux;
  const rAuxBranch = (params.esrCr || 0.025) + (params.rAuxSwOn ?? 0.045);
  const pCrEsr = iCrMainRms * iCrMainRms * params.esrCr + iCrAuxRms * iCrAuxRms * rAuxBranch;
  const pCoEsr = iCoRms * iCoRms * params.esrCo;

  const pSwTotal = pS1On + pS2On + pS1Off + pS2Off;
  const pCondTotal = pS1Cond + pS2Cond;
  const pDtTotal = pDt1 + pDt2;
  const pXfrmTotal = pXfrmCu + pXfrmCore;
  const pCapTotal = pCrEsr + pCoEsr;

  const pOut = vo * io;
  const pLossTotal = pSwTotal + pCondTotal + pDtTotal + pGatePri + pRectTotal + pXfrmTotal + pCapTotal;
  const pIn = pOut + pLossTotal;
  const efficiency = pOut > 0 ? (pOut / pIn) * 100 : 0;

  // ZVS Energy Budget for S1
  const vCrAtS2Off = res.Vc3;
  const lEffZvs1 = secStillOnAtTd21 ? Lr : Ltot;
  const cEffZvs1 = secStillOnAtTd21 ? caps.cHbTr : caps.cTotalTr;
  const eAvailZvs1_uJ = 0.5 * lEffZvs1 * res.I3_r * res.I3_r * 1e6;
  const vReqTerm = Math.max(0, vin * (vin - 2 * vCrAtS2Off));
  const eReqZvs1_uJ = 0.5 * cEffZvs1 * vReqTerm * 1e6;
  const iZvs1MinReq = Math.sqrt(vReqTerm) / Math.sqrt(lEffZvs1 / Math.max(1e-12, cEffZvs1));
  const iZvs1Actual = Math.max(0, -res.I3_r);

  const vOutRippleCap = (io * (1 - etaAct * (1 - DAct))) / (fs * Co);
  const vOutRippleEsr = iSecPk * params.esrCo;
  const vOutRipplePP = Math.sqrt(vOutRippleCap * vOutRippleCap + vOutRippleEsr * vOutRippleEsr);

  // SR MOSFET / Diode Voltage Rating Check
  const rectVMaxRated = params.rectVMaxRated || params.rect.vMax || 100;
  const rectDeratingPct = params.rectDeratingPct || 80;
  const vSrAllowed = rectVMaxRated * (rectDeratingPct / 100);
  const srVoltagePassed = vDiodePeak <= vSrAllowed;

  return {
    opPoint: { vin, vo, io, pOut },
    crAux: {
      enabled: !!params.crAuxEnabled,
      active: crAuxActive,
      vThresh: crAuxVThresh,
      crMain_nF,
      crAux_nF,
      crEff_nF,
      iCrMainRms,
      iCrAuxRms
    },
    timing: {
      opMode,
      modeReason,
      fs_kHz: fs / 1e3,
      fsAct_kHz: fsAct / 1e3,
      Ts_us: Ts * 1e6,
      tAct_us: TsAct * 1e6,
      tDcm_us: tDcmIdle * 1e6,
      etaAct,
      fr_kHz: (1 / (2 * Math.PI * Math.sqrt(Lr * Cr))) / 1e3,
      fRing_MHz,
      D,
      DAct,
      ton1_us: ton1 * 1e6,
      ton2_us: ton2 * 1e6,
      tauStart_us: tauStart * 1e6,
      tauZcs_us: (tauStart + tc) * 1e6,
      secReachedZcs: res.secReachedZcs,
      td12_ns: params.td12_ns,
      td21_ns: params.td21_ns,
      hitFsMinInCrm
    },
    currents: {
      iS1Rms,
      iS2Rms,
      iPriRms,
      iPriPk,
      iPriMin,
      iLmMax,
      iLmMin,
      iLmAvg: 0.5 * (iLmMax + iLmMin),
      iSecRms,
      iSecPk,
      iSecAvg,
      iCoRms,
      iS1Off: res.I1,
      iS2Off: res.I3_r,
      iLrAfterS1Off: dt12Sim.iLrAtTd,
      iLrDropAfterS1Off: dt12Sim.iLrDropDuringTd12,
      iSecStepAtSrOn: dt12Sim.iSecStepAtSrOn
    },
    voltages: {
      vCrMax,
      vCrMin,
      vCrAvg: 0.5 * (vCrMax + vCrMin),
      vCrRipplePP: vCrMax - vCrMin,
      vDiodeMax,
      vDiodePeakWithRing: vDiodePeak,
      vDiodeOvershoot: Math.max(0, vDiodePeak - vDiodeMax),
      vOutRipplePP_mV: vOutRipplePP * 1e3,
      vDsMax: vin
    },
    srCheck: {
      vRated: rectVMaxRated,
      deratingPct: rectDeratingPct,
      vAllowed: vSrAllowed,
      vPeak: vDiodePeak,
      vIdeal: vDiodeMax,
      overshootV: Math.max(0, vDiodePeak - vDiodeMax),
      fRing_MHz,
      pCdsSrRing,
      tSrOn_ns: dt12Sim.tSrOn !== null ? dt12Sim.tSrOn * 1e9 : null,
      iSecStepAtSrOn: dt12Sim.iSecStepAtSrOn,
      passed: srVoltagePassed
    },
    capacitances: {
      cds1_pF: params.sw1.coTr,
      cds2_pF: params.sw2.coTr,
      cdSec_pF: params.rect.cd,
      cdReflected_pF: caps.cdReflected * 1e12,
      cTotal_pF: caps.cTotalTr * 1e12,
      cdSharePct: (caps.cdReflected / caps.cTotalTr) * 100
    },
    zvs: {
      s1: dt21Sim,
      s2: dt12Sim,
      s1EnergyAvail_uJ: eAvailZvs1_uJ,
      s1EnergyReq_uJ: eReqZvs1_uJ,
      s1EnergyMarginRatio: eReqZvs1_uJ > 1e-6 ? eAvailZvs1_uJ / eReqZvs1_uJ : 9.99,
      iZvs1MinReq,
      iZvs1Actual,
      secClampedDuringTd21: secStillOnAtTd21,
      vCrAtS2Off
    },
    magnetics: {
      coreName: core.name,
      ae_mm2: core.ae,
      ve_mm3: core.ve,
      le_mm: core.le,
      Np: np,
      Ns: Math.max(1, Math.round(np / N)),
      bPeak_T: bPeak,
      deltaB_T: deltaB,
      bSat_T: core.bSat,
      airGap_mm,
      saturated: bPeak > core.bSat * 0.88
    },
    losses: {
      pS1On,
      pS2On,
      pS1Off,
      pS2Off,
      pSwTotal,
      pS1Cond,
      pS2Cond,
      pCondTotal,
      pDt1,
      pDt2,
      pDtTotal,
      pGatePri,
      pRectCond,
      pRectSw,
      pCdsSrRing,
      pRectGate,
      pRectTotal,
      pXfrmCu,
      pXfrmCore,
      pXfrmTotal,
      pCrEsr,
      pCoEsr,
      pCapTotal,
      pLossTotal,
      pIn,
      efficiency
    },
    waveforms
  };
}

/**
 * Sweep td21 across a range to plot the Dead-Time Optimization Curve.
 */
export function sweepDeadTime21(params, baseResult, minNs = 15, maxNs = 420, points = 64) {
  const { vin } = baseResult.opPoint;
  const fs = baseResult.timing.fs_kHz * 1e3;
  const Lm = params.Lm_uH * 1e-6;
  const Lr = params.Lr_uH * 1e-6;
  const caps = computeEffectiveCapacitances(params);
  const vro = params.N * (baseResult.opPoint.vo + (params.rect.type === 'sr' ? 0.1 : params.rect.vf));

  const iLr0 = baseResult.currents.iS2Off;
  const iLm0 = baseResult.zvs.secClampedDuringTd21 ? baseResult.currents.iLmMin : iLr0;
  const vCr = baseResult.zvs.vCrAtS2Off;

  const sweepMax = Math.max(
    maxNs,
    baseResult.zvs.s1.tdMax ? Math.min(900, baseResult.zvs.s1.tdMax * 1e9 * 1.35) : 420,
    params.td21_ns * 1.4
  );
  const clampedMax = Math.min(900, Math.ceil(sweepMax / 20) * 20);

  const items = [];
  for (let i = 0; i < points; i++) {
    const tdNs = minNs + (i / (points - 1)) * (clampedMax - minNs);
    const sim = simulateDeadTime21({
      td: tdNs * 1e-9,
      vin,
      vro,
      Lm,
      Lr,
      vCr,
      iLr0,
      iLm0,
      secConducting0: baseResult.zvs.secClampedDuringTd21,
      cHbTr: caps.cHbTr,
      cTotalTr: caps.cTotalTr,
      vsd1: params.sw1.vsd,
      recordTrace: false
    });

    let pS1On = 0;
    if (sim.vDs1On > 1.5) {
      const eCoss = 0.5 * caps.cTotalEr * sim.vDs1On * sim.vDs1On;
      const eOv = 0.5 * sim.vDs1On * Math.abs(sim.iLrAtTd) * ((params.sw1.tonSw || 8) * 1e-9);
      const eQrr = ((params.sw2.qrr || 0) > 0 && sim.vDs1On > vin * 0.25 && sim.iLrAtTd > 0)
        ? (params.sw2.qrr * 1e-9) * vin
        : 0;
      pS1On = (eCoss + eOv + eQrr) * fs;
    }
    const pDt1 = sim.dtCondEnergy * fs;

    items.push({
      tdNs,
      vDs1On: sim.vDs1On,
      pS1On,
      pDt1,
      pTotalS1Transition: pS1On + pDt1,
      status: sim.zvsStatus
    });
  }

  return {
    items,
    tdMin_ns: baseResult.zvs.s1.tdMin !== null ? baseResult.zvs.s1.tdMin * 1e9 : null,
    tdMax_ns: baseResult.zvs.s1.tdMax !== null ? baseResult.zvs.s1.tdMax * 1e9 : null,
    tdRec_ns: baseResult.zvs.s1.tdRecommended !== null ? baseResult.zvs.s1.tdRecommended * 1e9 : null,
    maxNs: clampedMax
  };
}

export function sweepLoadEfficiency(params, vo, ioMax) {
  const peakPct = Math.max(100, Math.round(params.peakLoadPct || 100));
  const loadPcts = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  if (peakPct > 100) {
    if (peakPct >= 140) loadPcts.push(Math.round((100 + peakPct) / 2));
    loadPcts.push(peakPct);
  }
  const vins = [
    { key: 'min', label: `Vin_min (${params.vinMin}V)`, vin: params.vinMin },
    { key: 'nom', label: `Vin_nom (${params.vinNom}V)`, vin: params.vinNom },
    { key: 'max', label: `Vin_max (${params.vinMax}V)`, vin: params.vinMax }
  ];

  return vins.map(v => {
    const pts = loadPcts.map(pct => {
      const io = Math.max(0.05, ioMax * (pct / 100));
      const r = solveOperatingPoint(params, { vin: v.vin, vo, io, includeWaveforms: false });
      return {
        pct,
        io,
        pOut: vo * io,
        efficiency: r.losses.efficiency,
        pLoss: r.losses.pLossTotal,
        fs_kHz: r.timing.fs_kHz,
        opMode: r.timing.opMode,
        s1Zvs: r.zvs.s1.zvsStatus,
        s2Zvs: r.zvs.s2.zvsStatus
      };
    });
    return { ...v, points: pts };
  });
}

export function computeZvsMatrix(params, vo, ioMax) {
  const peakPct = Math.max(100, Math.round(params.peakLoadPct || 100));
  const loadPcts = peakPct > 100 ? [10, 25, 50, 75, 100, peakPct] : [10, 25, 50, 75, 100];
  const nVin = 5;
  const vinList = [];
  for (let i = 0; i < nVin; i++) {
    vinList.push(Math.round(params.vinMin + (i / (nVin - 1)) * (params.vinMax - params.vinMin)));
  }

  const rows = vinList.map(vin => {
    const cells = loadPcts.map(pct => {
      const io = Math.max(0.05, ioMax * (pct / 100));
      const r = solveOperatingPoint(params, { vin, vo, io, includeWaveforms: false });
      return {
        vin,
        pct,
        isPeak: pct > 100,
        opMode: r.timing.opMode,
        tDcm_us: r.timing.tDcm_us,
        s1Status: r.zvs.s1.zvsStatus,
        s2Status: r.zvs.s2.zvsStatus,
        vDs1On: r.zvs.s1.vDs1On,
        vDs2On: r.zvs.s2.vDs2On,
        fs_kHz: r.timing.fs_kHz,
        eff: r.losses.efficiency
      };
    });
    return { vin, cells };
  });

  return { loadPcts, rows };
}

export function evaluateAllPdos(params, vin) {
  if (!Array.isArray(params.pdos)) return [];
  return params.pdos.map((pdo, idx) => {
    const r = solveOperatingPoint(params, { vin, vo: pdo.vo, io: pdo.io, includeWaveforms: false });
    return {
      idx,
      label: pdo.label || `${pdo.vo}V / ${pdo.io}A`,
      vo: pdo.vo,
      io: pdo.io,
      pOut: pdo.vo * pdo.io,
      opMode: r.timing.opMode,
      modeReason: r.timing.modeReason,
      tDcm_us: r.timing.tDcm_us,
      fs_kHz: r.timing.fs_kHz,
      D: r.timing.D,
      crAuxActive: r.crAux.active,
      crEff_nF: r.crAux.crEff_nF,
      vCrAvg: r.voltages.vCrAvg,
      vDiodePeak: r.voltages.vDiodePeakWithRing,
      iPriRms: r.currents.iPriRms,
      s1Zvs: r.zvs.s1.zvsStatus,
      s2Zvs: r.zvs.s2.zvsStatus,
      secZcs: r.timing.secReachedZcs,
      pLoss: r.losses.pLossTotal,
      efficiency: r.losses.efficiency
    };
  });
}

const E12_BASE = [1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2, 10.0];
const E24_BASE = [
  1.0, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2.0, 2.2, 2.4, 2.7, 3.0,
  3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1, 10.0
];

export function snapToStandardValue(val, series = 'E12') {
  if (!Number.isFinite(val) || val <= 0) return val;
  const table = series === 'E24' ? E24_BASE : E12_BASE;
  const exp = Math.floor(Math.log10(val));
  const scale = Math.pow(10, exp);
  const norm = val / scale;
  let best = table[0];
  let bestDiff = Infinity;
  for (const cand of table) {
    const diff = Math.abs(norm - cand);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = cand;
    }
  }
  const snapped = best * scale;
  return snapped >= 100 ? Math.round(snapped) : Math.round(snapped * 10) / 10;
}

/**
 * Free-Search Multi-Point Parameter Optimizer (Page 1: Spec -> Optimal Components)
 *
 * Does NOT require pre-constraining Dmax or Lr/Lm!
 * Automatically optimizes:
 *  - Turns ratio N, Lm, Lr, Cr, Co, td21/td12 from SR voltage rating, Cds1/2, Cds_sr, mV ripple, and Peak Load spec
 *  - Verifies Peak Load (Vin_min) anti-saturation & CrM fs_min margin
 *  - Optional switched parallel capacitor Cr_aux for maximizing low-Vo efficiency
 */
export function optimizeDesignFromSpec(spec, objective = 'efficiency') {
  let voMax = spec.vo;
  let ioAtVoMax = spec.io;
  if (spec.outputMode === 'multi' && Array.isArray(spec.pdos) && spec.pdos.length > 0) {
    let best = spec.pdos[0];
    for (const p of spec.pdos) {
      if (p.vo > best.vo || (p.vo === best.vo && p.io > best.io)) best = p;
    }
    voMax = best.vo;
    ioAtVoMax = best.io;
  }

  const peakLoadPct = Math.max(100, Math.round(spec.peakLoadPct || 100));
  const ioPeak = ioAtVoMax * (peakLoadPct / 100);
  const pPeak = voMax * ioPeak;

  const rectVMaxRated = spec.rectVMaxRated || spec.rect.vMax || 100;
  const rectDeratingPct = spec.rectDeratingPct || 80;
  const vSrAllowed = rectVMaxRated * (rectDeratingPct / 100);

  const nMinFromSr = spec.vinMax / Math.max(voMax + 12, vSrAllowed * 0.96);
  const dMinFromSr = (nMinFromSr * (voMax + 0.5)) / spec.vinMin;

  const dLow = Math.min(0.56, Math.max(0.30, dMinFromSr * 0.94));
  const dHigh = Math.min(0.60, Math.max(dLow + 0.08, 0.54));
  const dCandidates = [];
  const nD = 5;
  for (let i = 0; i < nD; i++) {
    dCandidates.push(+(dLow + (i / (nD - 1)) * (dHigh - dLow)).toFixed(3));
  }

  const lrLmCandidates = [0.04, 0.065, 0.10];

  const baseZvs = Math.max(0.15, spec.zvsMarginI || 0.35);
  const zvsScales = objective === 'zvs_margin'
    ? [1.2, 1.6]
    : objective === 'compact'
      ? [0.9, 1.15]
      : [0.85, 1.15];

  const kResList = [0.88, 0.96];
  const baseFs = spec.fsNom;
  const fsScales = objective === 'compact' ? [1.0, 1.15] : [1.0];

  let bestScore = -Infinity;
  let bestCandidate = null;
  let evaluated = 0;

  for (const fsScale of fsScales) {
    const fsCand = Math.min(spec.fsMax || 300, Math.max(spec.fsMin || 40, Math.round(baseFs * fsScale)));
    for (const dCand of dCandidates) {
      for (const lrLmCand of lrLmCandidates) {
        for (const zScale of zvsScales) {
          const zCand = +(baseZvs * zScale).toFixed(2);
          for (const kRes of kResList) {
            evaluated++;
            const candSpec = {
              ...spec,
              fsNom: fsCand,
              dMaxTarget: dCand,
              lrLmRatio: lrLmCand,
              zvsMarginI: zCand,
              kRes,
              peakLoadPct,
              rectVMaxRated,
              rectDeratingPct
            };
            const synth = synthesizeDesign(candSpec);
            const fullParams = { ...candSpec, ...synth };

            const rNom = solveOperatingPoint(fullParams, { vin: spec.vinNom, vo: voMax, io: ioAtVoMax, includeWaveforms: false });
            const rMax = solveOperatingPoint(fullParams, { vin: spec.vinMax, vo: voMax, io: ioAtVoMax, includeWaveforms: false });

            let score = rNom.losses.efficiency * 2.0 + rMax.losses.efficiency * 1.0;

            if (rMax.srCheck.passed) {
              score += 22;
            } else {
              const overV = rMax.srCheck.vPeak - rMax.srCheck.vAllowed;
              score -= (35 + overV * 2.5);
            }

            if (rNom.zvs.s1.zvsStatus === 'full' && rNom.zvs.s2.zvsStatus === 'full') score += 12;
            else if (rNom.zvs.s1.zvsStatus === 'partial') score -= 8;
            else score -= 24;

            if (rMax.zvs.s1.zvsStatus === 'full' && rMax.zvs.s2.zvsStatus === 'full') score += 14;
            else if (rMax.zvs.s1.zvsStatus === 'partial') score -= 6;
            else score -= 20;

            if (rNom.timing.secReachedZcs) score += 5;
            else score -= 8;

            if (rNom.magnetics.saturated || rMax.magnetics.saturated) score -= 30;
            if (rNom.voltages.vCrRipplePP > spec.vinNom * 0.35) score -= 4;
            if (rMax.srCheck.overshootV > vSrAllowed * 0.18) score -= 4;

            // Peak Load anti-saturation & CrM frequency floor check (at worst-case Vin_min)
            if (peakLoadPct > 100) {
              const rPk = solveOperatingPoint(fullParams, { vin: spec.vinMin, vo: voMax, io: ioPeak, includeWaveforms: false });
              if (rPk.magnetics.saturated) score -= 28;
              if (rPk.timing.hitFsMinInCrm) score -= 6;
              if (!rPk.srCheck.passed) score -= 12;
            }

            if (objective === 'zvs_margin') {
              score += Math.min(9, rMax.zvs.s1EnergyMarginRatio * 1.6);
            } else if (objective === 'compact') {
              score += (rNom.timing.fs_kHz / Math.max(40, baseFs)) * 5.0;
              score -= (synth.Lm_uH / 1000) * 2.0;
            }

            if (score > bestScore) {
              bestScore = score;
              bestCandidate = {
                candSpec,
                synth,
                fullParams,
                rNom,
                rMax
              };
            }
          }
        }
      }
    }
  }

  const win = bestCandidate;

  // Optimize switched parallel capacitor Cr_aux across all low-voltage PDOs (Vo <= crAuxVThresh)
  let lowVoEval = null;
  if (spec.crAuxEnabled) {
    const vThresh = spec.crAuxVThresh ?? 12;
    const lowPdos = [];
    if (spec.outputMode === 'multi' && Array.isArray(spec.pdos)) {
      for (const p of spec.pdos) {
        if (p.vo <= vThresh) lowPdos.push(p);
      }
      lowPdos.sort((a, b) => a.vo - b.vo);
    }
    if (lowPdos.length === 0) {
      lowPdos.push({ vo: Math.min(voMax * 0.45, vThresh), io: ioAtVoMax });
    }

    const baseLowResults = lowPdos.map(lp =>
      solveOperatingPoint(
        { ...win.fullParams, crAuxEnabled: false, CrAux_nF: 0 },
        { vin: spec.vinNom, vo: lp.vo, io: lp.io, includeWaveforms: false }
      )
    );

    const mults = [0.4, 0.7, 1.0, 1.4, 2.0, 2.8, 3.6];
    let bestAuxScore = -Infinity;
    let bestAuxNf = win.synth.CrAux_nF;
    let bestLowResults = baseLowResults;

    for (const m of mults) {
      const candAux = Math.max(4.7, Math.round(win.synth.Cr_nF * m * 10) / 10);
      const resList = lowPdos.map(lp =>
        solveOperatingPoint(
          { ...win.fullParams, crAuxEnabled: true, CrAux_nF: candAux },
          { vin: spec.vinNom, vo: lp.vo, io: lp.io, includeWaveforms: false }
        )
      );
      // Score across all low-Vo PDOs, prioritizing efficiency improvement & ZCS
      let s = 0;
      resList.forEach((rAux, idx) => {
        const w = idx === 0 ? 1.5 : 1.0; // emphasize lowest Vo where pulse is narrowest
        s += w * (
          rAux.losses.efficiency * 2.5
          + (rAux.timing.secReachedZcs ? 3.0 : -6.0)
          + (rAux.zvs.s1.zvsStatus === 'full' ? 1.0 : 0)
        );
      });
      if (s > bestAuxScore) {
        bestAuxScore = s;
        bestAuxNf = candAux;
        bestLowResults = resList;
      }
    }

    win.synth = {
      ...win.synth,
      CrAux_nF: bestAuxNf,
      frLow_kHz: 1 / (2 * Math.PI * Math.sqrt(win.synth.Lr_uH * 1e-6 * (win.synth.Cr_nF + bestAuxNf) * 1e-9)) / 1e3
    };
    win.fullParams = { ...win.candSpec, ...win.synth };
    if (win.rNom?.crAux) win.rNom.crAux.crAux_nF = bestAuxNf;
    if (win.rMax?.crAux) win.rMax.crAux.crAux_nF = bestAuxNf;

    // Report the lowest-Vo PDO (where Cr_aux yields the clearest low-voltage gain)
    const primaryLow = lowPdos[0];
    const rNoAux = baseLowResults[0];
    const rBestAux = bestLowResults[0];
    lowVoEval = {
      voLow: primaryLow.vo,
      ioLow: primaryLow.io,
      vThresh,
      effWithoutAux: rNoAux.losses.efficiency,
      effWithAux: rBestAux.losses.efficiency,
      deltaEff: rBestAux.losses.efficiency - rNoAux.losses.efficiency,
      iSecRmsWithout: rNoAux.currents.iSecRms,
      iSecRmsWith: rBestAux.currents.iSecRms,
      frLow_kHz: win.synth.frLow_kHz
    };
  }

  const rMin = solveOperatingPoint(win.fullParams, { vin: spec.vinMin, vo: voMax, io: ioAtVoMax, includeWaveforms: false });
  const rPeak = solveOperatingPoint(win.fullParams, { vin: spec.vinMin, vo: voMax, io: ioPeak, includeWaveforms: false });
  const peakEval = {
    peakLoadPct,
    voMax,
    ioPeak,
    pPeak,
    rPeak
  };

  // Commercial snapped parts (realistic off-the-shelf E12 / standard values)
  const commLm_uH = Math.max(20, Math.round(win.synth.Lm_uH / 10) * 10);
  const commLr_uH = Math.max(1.0, Math.round(win.synth.Lr_uH * 2) / 2);
  const commCr_nF = snapToStandardValue(win.synth.Cr_nF, 'E12');
  const commCrAux_nF = win.synth.CrAux_nF > 0 ? snapToStandardValue(win.synth.CrAux_nF, 'E12') : 0;
  const STD_CAPS_UF = [100, 120, 150, 180, 220, 270, 330, 390, 470, 560, 680, 820, 1000, 1200, 1500, 2200, 3300, 4700];
  const commCo_uF = STD_CAPS_UF.find(v => v >= win.synth.Co_uF) || Math.ceil(win.synth.Co_uF / 500) * 500;
  const commTd21_ns = Math.round(win.synth.td21_ns / 10) * 10;
  const commTd12_ns = Math.round(win.synth.td12_ns / 10) * 10;

  const commercialSynth = {
    ...win.synth,
    Lm_uH: commLm_uH,
    Lr_uH: commLr_uH,
    Cr_nF: commCr_nF,
    CrAux_nF: commCrAux_nF,
    Co_uF: commCo_uF,
    td21_ns: commTd21_ns,
    td12_ns: commTd12_ns,
    fr_kHz: 1 / (2 * Math.PI * Math.sqrt(commLr_uH * 1e-6 * commCr_nF * 1e-9)) / 1e3,
    frLow_kHz: 1 / (2 * Math.PI * Math.sqrt(commLr_uH * 1e-6 * (commCr_nF + commCrAux_nF) * 1e-9)) / 1e3
  };
  const commercialParams = { ...win.candSpec, ...commercialSynth };
  const rCommNom = solveOperatingPoint(commercialParams, { vin: spec.vinNom, vo: voMax, io: ioAtVoMax, includeWaveforms: false });

  return {
    objective,
    evaluated,
    voMax,
    ioAtVoMax,
    lowVoEval,
    peakEval,
    srConstraint: {
      vRated: rectVMaxRated,
      deratingPct: rectDeratingPct,
      vAllowed: vSrAllowed,
      vPeakMax: Math.max(win.rMax.srCheck.vPeak, rPeak.srCheck.vPeak),
      met: win.rMax.srCheck.passed && rPeak.srCheck.passed,
      minRecommendedRatedV: Math.ceil((Math.max(win.rMax.srCheck.vPeak, rPeak.srCheck.vPeak) / (rectDeratingPct / 100)) / 10) * 10
    },
    tunedTargets: {
      fsNom: win.candSpec.fsNom,
      dMaxDerived: +(rMin.timing.D).toFixed(3),
      lrLmDerived: +(win.synth.Lr_uH / win.synth.Lm_uH).toFixed(3),
      zvsMarginI: win.candSpec.zvsMarginI,
      kRes: win.candSpec.kRes
    },
    optimal: {
      synth: win.synth,
      rMin,
      rNom: win.rNom,
      rMax: win.rMax,
      rPeak
    },
    commercial: {
      synth: commercialSynth,
      rNom: rCommNom
    }
  };
}
