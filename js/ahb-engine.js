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
  const cStray = (params.cStray || 0) * 1e-12;
  const cdSec = params.rect.cd * 1e-12;
  const cdReflected = cdSec / (N * N);

  return {
    cds1Tr,
    cds2Tr,
    cds1Er,
    cds2Er,
    cStray,
    cdSec,
    cdReflected,
    cHbTr: cds1Tr + cds2Tr + cStray,
    cHbEr: cds1Er + cds2Er + cStray,
    cTotalTr: cds1Tr + cds2Tr + cStray + cdReflected,
    cTotalEr: cds1Er + cds2Er + cStray + cdReflected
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

  // 2. Effective capacitances (explicitly incorporating Cds1, Cds2, Cstray, and Cds_sr/N^2!)
  const caps = computeEffectiveCapacitances({
    N,
    sw1: spec.sw1,
    sw2: spec.sw2,
    rect: spec.rect,
    cStray: spec.cStray
  });

  // Size Lm so negative magnetizing current overcomes Cds1 + Cds2 + Cstray + Cds_sr/N^2 at Vin_max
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

  // 4. Resonant capacitor Cr sized for clean AHB secondary ZCS
  const ton2Nom = (1 - dNom) / fsNom;
  const targetAngle = (1.45 * Math.PI) / kRes;
  const Cr_F = Math.pow(ton2Nom / targetAngle, 2) / Lr;
  const Cr_nF = Math.max(4.7, Math.round(Cr_F * 1e9 * 10) / 10);
  const Cr = Cr_nF * 1e-9;

  // 5. Output capacitor Co from ripple voltage target
  const dVoTarget = Math.max(0.05, voMax * ((spec.voRipplePct || 1.0) / 100));
  const coMin_F = (ioAtVoMax * dMax) / (fsNom * (dVoTarget * 0.65));
  const Co_uF = Math.max(100, Math.ceil((coMin_F * 1e6 * 1.5) / 100) * 100);

  // 6. Transformer core turns (Np, Ns)
  const core = CORE_LIBRARY.find(c => c.id === spec.coreId) || CORE_LIBRARY[1];
  const iLmPkEst = iLmAvgMax + (vroMax * (1 - dMinVinMax)) / (2 * Lm * fsNom);
  const bMaxDesign = Math.min(0.28, core.bSat * 0.72);
  const aeM2 = core.ae * 1e-6;
  const nsMin = Math.max(2, Math.ceil((Lm * iLmPkEst) / (bMaxDesign * aeM2 * N)));
  const Np = Math.max(8, Math.round(nsMin * N));
  const Ns = Math.max(2, Math.round(Np / N));
  const actualN = Math.round((Np / Ns) * 100) / 100;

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
    Co_uF,
    td21_ns,
    td12_ns,
    fr_kHz: 1 / (2 * Math.PI * Math.sqrt(Lr * Cr)) / 1e3,
    dNom,
    dMaxCalc: dMax,
    lrLmActual: +(Lr_uH / Lm_uH).toFixed(3),
    iLmPkEst
  };
}

/**
 * Simulate dead-time transition S2 -> S1 (td21) using fine-step RK2 integration.
 * Explicitly accounts for Cds1 + Cds2 + Cstray + Cds_sr/N^2 and tracks clamping current for ringing analysis.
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
 * Simulate dead-time transition S1 -> S2 (td12).
 * Positive Im_pk discharges Vsw from Vin down to 0 through Cds1 + Cds2 + Cstray + Cds_sr/N^2.
 */
export function simulateDeadTime12({
  td, vin, Lm, Lr, vCr, iLr0, cTotalTr, vsd2, recordTrace = false
}) {
  const Ltot = Lm + Lr;
  const maxSearch = Math.max(td * 1.5, 0.9e-6);
  const steps = Math.max(180, Math.min(600, Math.ceil(maxSearch / 2e-9)));
  const dt = maxSearch / steps;

  let vSw = vin;
  let iLr = iLr0;
  let tdMin = null;
  let tdMax = null;
  let bodyDiodeActive = false;
  let reachedZvsEver = false;
  let vSwMinEver = vin;

  let capturedAtTd = false;
  let vSwAtTd = vin;
  let iLrAtTd = iLr0;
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

    if (recordTrace && t <= Math.max(td * 1.4, (tdMin || td) * 1.35) + dt) {
      trace.push({ t, vSw, iLr, bodyDiodeActive });
    }

    if (!capturedAtTd && t >= td) {
      capturedAtTd = true;
      vSwAtTd = vSw;
      iLrAtTd = iLr;
      dtCondEnergyAtTd = condEnergy;
      dtCondTimeAtTd = condTime;
      iBodyDiodePeakAtTd = bodyPeak;

      if (vSwAtTd <= 1.5 && bodyDiodeActive) {
        zvsStatusAtTd = 'full';
      } else if (reachedZvsEver && tdMax !== null && td > tdMax) {
        zvsStatusAtTd = vSwAtTd < vin * 0.45 ? 'partial' : 'hard';
        lostZvsByOvershoot = true;
      } else if (vSwAtTd < vin * 0.45) {
        zvsStatusAtTd = 'partial';
      } else {
        zvsStatusAtTd = 'hard';
      }
    }

    if (k === steps) break;

    if (bodyDiodeActive) {
      vSw = 0;
      const di = (-vCr / Ltot) * dt;
      const iNext = iLr + di;
      const iAvg = Math.abs(0.5 * (iLr + Math.max(0, iNext)));
      condEnergy += vsd2 * iAvg * dt;
      condTime += dt;
      if (Math.abs(iLr) > bodyPeak) bodyPeak = Math.abs(iLr);

      if (iNext <= 0) {
        const frac = Math.abs(iLr) / Math.max(1e-12, Math.abs(di));
        if (tdMax === null) tdMax = t + frac * dt;
        bodyDiodeActive = false;
        iLr = Math.min(0, iNext);
      } else {
        iLr = iNext;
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

      if (vSw <= 0) {
        vSw = 0;
        if (tdMin === null) tdMin = t + dt;
        reachedZvsEver = true;
        if (iLr > 0) bodyDiodeActive = true;
      } else if (vSw > vin) {
        vSw = vin;
      }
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
 * Exact piecewise-analytical evaluation of one AHB Flyback switching cycle
 * for given (I0, Vc0, D) at fixed Ts.
 */
function evaluateCycle(I0, Vc0, D, { vin, vro, Lm, Lr, Cr, N, Ts, td12, td21 }) {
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

  // Interval 2: td12
  const I2 = I1;
  const Vc2 = Vc1 + (I1 * td12 * 0.5) / Cr;

  // Interval 3: S2 ON
  const vThresh = vro * (1 + Lr / Lm);
  let tauStart = 0;
  let I2s = I2;
  let Vc2s = Vc2;
  let secConducted = true;

  if (Vc2 <= vThresh) {
    const vAt = (t) => Vc2 * Math.cos(w1 * t) + I2 * Z1 * Math.sin(w1 * t);
    secConducted = false;
    const nPre = 36;
    for (let j = 1; j <= nPre; j++) {
      const t = (j / nPre) * ton2;
      if (vAt(t) > vThresh) {
        let a = ((j - 1) / nPre) * ton2;
        let b = t;
        for (let k = 0; k < 16; k++) {
          const m = 0.5 * (a + b);
          if (vAt(m) <= vThresh) a = m;
          else b = m;
        }
        tauStart = 0.5 * (a + b);
        I2s = I2 * Math.cos(w1 * tauStart) - (Vc2 / Z1) * Math.sin(w1 * tauStart);
        Vc2s = vAt(tauStart);
        secConducted = true;
        break;
      }
    }
  }

  let I3_m, I3_r, Vc3;
  let qSecPri = 0;
  let secReachedZcs = true;
  let tc = 0;
  let vCrAtZcs = Vc2s;
  const remTon2 = ton2 - tauStart;

  if (secConducted && remTon2 > 1e-10) {
    const iSecAt = (t) => (I2s - (vro / Lm) * t) - (I2s * Math.cos(wr * t) + ((vro - Vc2s) / Zr) * Math.sin(wr * t));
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
    const iLmTc = I2s - (vro / Lm) * tc;
    const iLrTc = I2s * cw + ((vro - Vc2s) / Zr) * sw;
    const vCrTc = vro - (vro - Vc2s) * cw + I2s * Zr * sw;
    vCrAtZcs = vCrTc;

    const intILm = I2s * tc - 0.5 * (vro / Lm) * tc * tc;
    const intILr = Cr * (vCrTc - Vc2s);
    qSecPri = Math.max(0, intILm - intILr);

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
    I3_m = I2 * Math.cos(w1 * ton2) - (Vc2 / Z1) * Math.sin(w1 * ton2);
    I3_r = I3_m;
    Vc3 = Vc2 * Math.cos(w1 * ton2) + I2 * Z1 * Math.sin(w1 * ton2);
  }

  // Interval 4: td21
  const Iend = I3_m + ((0.5 * vin - Vc3) / Ltot) * td21;
  const VcEnd = Vc3 + (0.5 * (I3_r + Iend) * td21) / Cr;
  const ioCalc = (N * qSecPri) / Ts;

  return {
    I1, Vc1, I2, Vc2, I2s, Vc2s, I3_m, I3_r, Vc3, vCrAtZcs,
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

function computeVariableFreqFs(params, vin, vo, io, vfEff, caps) {
  const { N, Lm, Lr, Cr, fsMin, fsMax, kRes, zvsMarginI } = params;
  const vro = N * (vo + vfEff);
  const dEst = Math.min(0.72, Math.max(0.03, (vro * (1 + Lr / Lm)) / vin));

  const targetAngle = (1.45 * Math.PI) / (kRes || 0.92);
  const ton2Res = targetAngle * Math.sqrt(Lr * Cr);
  const fsResTarget = (1 - dEst) / Math.max(250e-9, ton2Res);

  const Ltot = Lm + Lr;
  const zZvs = Math.sqrt(Ltot / Math.max(1e-12, caps.cTotalTr));
  const vCrEst = Math.min(vin * 0.78, vro * 0.85);
  const vTerm = Math.max(0, vin * (vin - 2 * vCrEst));
  const iZvsReq = Math.sqrt(vTerm) / zZvs;
  const iNegTarget = iZvsReq + Math.max(0.15, (zvsMarginI || 0.35) * 0.85);
  const deltaIReq = 2 * (io / N + iNegTarget);
  const fsZvsTrack = (vro * (1 - dEst)) / Math.max(1e-9, Lm * deltaIReq);

  const fsDesired = Math.min(fsZvsTrack, fsResTarget * 1.45);
  return Math.min(fsMax * 1e3, Math.max(fsMin * 1e3, fsDesired));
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
 * Full Operating Point Solver including exact Lr - (Cds_sr / N^2) parasitic resonance
 * on Vds_sr(t), iLr(t), peak SR voltage overshoot, and ringing losses.
 */
export function solveOperatingPoint(params, opPoint = {}) {
  const vin = opPoint.vin ?? params.vinNom;
  const vo = opPoint.vo ?? params.vo;
  const io = Math.max(0.05, opPoint.io ?? params.io);

  const N = params.N;
  const Lm = params.Lm_uH * 1e-6;
  const Lr = params.Lr_uH * 1e-6;
  const Cr = params.Cr_nF * 1e-9;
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

  let fs;
  if (params.controlMode === 'variable_freq') {
    fs = computeVariableFreqFs({ ...params, Lm, Lr, Cr }, vin, vo, io, vfEff, caps);
  } else {
    fs = params.fsNom * 1e3;
  }
  const Ts = 1 / fs;

  const baseCycleParams = { vin, vro, Lm, Lr, Cr, N, Ts, td12, td21 };
  const solved = solveSteadyState3D(baseCycleParams, io);
  const { I0, Vc0, D, res } = solved;
  const { ton1, ton2, tauStart, tc } = res;

  // --- Detailed Dead-Time Simulations (including Cds_sr/N^2!) ---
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
    Lm,
    Lr,
    vCr: res.Vc1,
    iLr0: res.I1,
    cTotalTr: caps.cTotalTr,
    vsd2: params.sw2.vsd,
    recordTrace: !!opPoint.includeWaveforms
  });

  // --- Exact Lr - (Cds_sr / N^2) Parasitic Resonance Model ---
  const Ltot = Lm + Lr;
  const kM = Lm / Ltot;
  const Lring = (Lr * Lm) / Ltot; // parallel combination seen by Cds_sr'
  const cSecPri = Math.max(1e-13, caps.cdReflected);
  const wRing = 1 / Math.sqrt(Lring * cSecPri);
  const fRing_MHz = (wRing / (2 * Math.PI)) / 1e6;
  const zRing = Math.sqrt(Lring / cSecPri);
  const rDamp = (params.rAcPri || 0.2) + rds1Hot + N * N * (params.rAcSec || 0.01) + 4.5;
  // Realistic damping ratio (includes core high-freq loss + winding AC skin/proximity damping)
  const zetaRing = Math.min(0.42, Math.max(0.11, rDamp / (2 * zRing) + 0.09));
  const wdRing = wRing * Math.sqrt(Math.max(0.05, 1 - zetaRing * zetaRing));

  // Excitation 1: Start of S1 ON (after td21)
  //  - Hard/partial ZVS residual voltage step across Lr-Cds_sr': dvp1 = vDs1On * (Lm/(Lm+Lr))
  //  - Even under full ZVS, when Vsw clamps to Vin, Cds_sr' was carrying capacitive current
  //    iCap1 = (Cds_sr' / Ctotal) * iAtClamp, causing real Lr-Cds_sr' ringing!
  const dvp1 = dt21Sim.vDs1On * kM;
  const iCap1 = (caps.cdReflected / Math.max(1e-13, caps.cTotalTr)) * (dt21Sim.iAtClamp || Math.abs(dt21Sim.iLrAtTd));
  // Effective ringing energy dissipated at S1 turn-on due to Cds_sr
  const eRing1 = 0.5 * cSecPri * dvp1 * dvp1 + 0.5 * Lring * iCap1 * iCap1;

  // Excitation 2: Post-ZCS turn-off during S2 ON (tau > tauStart + tc)
  //  - Primary voltage un-clamps from -Vro toward -vCrAtZcs * (Lm/(Lm+Lr))
  const hasPostZcs = res.secConducted && res.secReachedZcs && (tauStart + tc < ton2 - 5e-9);
  const dvpZcs = hasPostZcs ? Math.max(0, vro - res.vCrAtZcs * kM) : 0;
  const eRingZcs = hasPostZcs ? 0.5 * cSecPri * dvpZcs * dvpZcs : 0;
  const pCdsSrRing = (eRing1 + eRingZcs) * fs;

  // --- Sample Full 1-Cycle Waveforms (Higher resolution to capture Lr-Cds_sr ringing cleanly!) ---
  const w1 = 1 / Math.sqrt(Ltot * Cr);
  const Z1 = Math.sqrt(Ltot / Cr);
  const wr = 1 / Math.sqrt(Lr * Cr);
  const Zr = Math.sqrt(Lr / Cr);

  const nS1 = 160;
  const nD12 = 28;
  const nS2 = 180;
  const nD21 = 28;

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

  // Segment 1: S1 ON (with exact Lr - Cds_sr' damped resonance!)
  const dt1 = ton1 / nS1;
  for (let i = 0; i < nS1; i++) {
    const tau = (i + 0.5) * dt1;
    const c = Math.cos(w1 * tau);
    const s = Math.sin(w1 * tau);
    const iLm = I0 * c + ((vin - Vc0) / Z1) * s;
    const vCr = vin - (vin - Vc0) * c + I0 * Z1 * s;

    // Damped Lr-Cds_sr' oscillation at start of S1 ON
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

  // Segment 2: td12 (Cds_sr discharges along with Cds1 & Cds2!)
  const dt2 = td12 / nD12;
  for (let i = 0; i < nD12; i++) {
    const frac = i / nD12;
    const tLocal = frac * td12;
    let vSw = vin * (1 - frac);
    let iLr = res.I1;
    if (dt12Sim.trace && dt12Sim.trace.length > 1) {
      const tEnd = dt12Sim.trace[dt12Sim.trace.length - 1].t;
      const idx = Math.min(dt12Sim.trace.length - 1, Math.floor((tLocal / Math.max(1e-12, tEnd)) * (dt12Sim.trace.length - 1)));
      vSw = dt12Sim.trace[idx].vSw;
      iLr = dt12Sim.trace[idx].iLr;
    } else if (dt12Sim.tdMin !== null && tLocal >= dt12Sim.tdMin) {
      vSw = 0;
    }
    const vDsSr = Math.max(0, vo + ((vSw - res.Vc1) * kM) / N);
    sumPriSq += iLr * iLr * dt2;
    pushPt(ton1 + tLocal, vSw, iLr, iLr, 0, res.Vc1, vDsSr, 0, 0);
  }

  // Segment 3: S2 ON (with post-ZCS Lr - Cds_sr' ringing!)
  const dt3 = ton2 / nS2;
  const cwTc = Math.cos(wr * tc);
  const swTc = Math.sin(wr * tc);
  const iLmTc = res.I2s - (vro / Lm) * tc;
  const vCrTc = vro - (vro - res.Vc2s) * cwTc + res.I2s * Zr * swTc;

  for (let i = 0; i < nS2; i++) {
    const tau = (i + 0.5) * dt3;
    let iLr, iLm, vCr, iSec, vDsSr;
    if (!res.secConducted || tau < tauStart) {
      const cu = Math.cos(w1 * tau);
      const su = Math.sin(w1 * tau);
      iLm = res.I2 * cu - (res.Vc2 / Z1) * su;
      iLr = iLm;
      vCr = res.Vc2 * cu + res.I2 * Z1 * su;
      iSec = 0;
      vDsSr = Math.max(0, vo - (vCr * kM) / N);
    } else if (tau <= tauStart + tc) {
      const u = tau - tauStart;
      const cw = Math.cos(wr * u);
      const sw = Math.sin(wr * u);
      iLm = res.I2s - (vro / Lm) * u;
      iLr = res.I2s * cw + ((vro - res.Vc2s) / Zr) * sw;
      vCr = vro - (vro - res.Vc2s) * cw + res.I2s * Zr * sw;
      iSec = Math.max(0, N * (iLm - iLr));
      vDsSr = 0; // SR / Diode conducting
    } else {
      // Post-ZCS: SR / Diode turns off; Lr resonates with Cds_sr'
      const u = tau - (tauStart + tc);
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

    pushPt(ton1 + td12 + i * dt3, 0, iLr, iLm, iSec, vCr, vDsSr, 0, 1);
  }

  // Segment 4: td21 (Cds_sr charges up toward Vds_sr_max along with Cds1/Cds2)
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

  const iS1Rms = Math.sqrt(sumS1Sq / Ts);
  const iS2Rms = Math.sqrt(sumS2Sq / Ts);
  const iPriRms = Math.sqrt(sumPriSq / Ts);
  const iSecRms = Math.sqrt(sumSecSq / Ts);
  const iSecAvg = sumSec / Ts;
  const iCoRms = Math.sqrt(Math.max(0, iSecRms * iSecRms - iSecAvg * iSecAvg));

  // --- Complete Loss Model ---
  let pS1On = 0;
  if (dt21Sim.vDs1On > 1.5) {
    const eCoss1 = 0.5 * caps.cTotalEr * dt21Sim.vDs1On * dt21Sim.vDs1On;
    const eOverlap1 = 0.5 * dt21Sim.vDs1On * Math.abs(dt21Sim.iLrAtTd) * (params.sw1.tonSw * 1e-9);
    const eQrr1 = (params.sw2.tech === 'si' && dt21Sim.vDs1On > vin * 0.25 && dt21Sim.iLrAtTd > 0)
      ? (params.sw2.qrr * 1e-9) * vin
      : 0;
    pS1On = (eCoss1 + eOverlap1 + eQrr1) * fs;
  }

  let pS2On = 0;
  if (dt12Sim.vDs2On > 1.5) {
    const eCoss2 = 0.5 * caps.cTotalEr * dt12Sim.vDs2On * dt12Sim.vDs2On;
    const eOverlap2 = 0.5 * dt12Sim.vDs2On * Math.abs(dt12Sim.iLrAtTd) * (params.sw2.tonSw * 1e-9);
    const eQrr2 = (params.sw1.tech === 'si' && dt12Sim.vDs2On > vin * 0.25 && dt12Sim.iLrAtTd < 0)
      ? (params.sw1.qrr * 1e-9) * vin
      : 0;
    pS2On = (eCoss2 + eOverlap2 + eQrr2) * fs;
  }

  const pS1Off = computeSnubbedTurnOffEnergy(res.I1, vin, params.sw1.tf * 1e-9, caps.cHbTr) * fs;
  const pS2Off = computeSnubbedTurnOffEnergy(res.I3_r, vin, params.sw2.tf * 1e-9, caps.cHbTr) * fs;

  const pS1Cond = iS1Rms * iS1Rms * rds1Hot;
  const pS2Cond = iS2Rms * iS2Rms * rds2Hot;

  const pDt1 = dt21Sim.dtCondEnergy * fs;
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
    pRectGate = (params.rect.qg * 1e-9) * params.rect.vgs * fs;
    const tSrDt = (params.rect.srDeadTime || 25) * 1e-9;
    pRectSw += params.rect.vf * (iSecPk * 0.20) * tSrDt * fs;
    if (!res.secReachedZcs) {
      const iSecEnd = Math.max(0, N * (res.I3_m - res.I3_r));
      pRectSw += 0.5 * vDiodePeak * iSecEnd * 15e-9 * fs;
    }
  } else {
    pRectCond = params.rect.vf * io + iSecRms * iSecRms * (params.rect.rd || 0);
    if (!res.secReachedZcs) {
      pRectSw += (params.rect.qrr * 1e-9) * vDiodePeak * fs;
    }
  }
  const pRectTotal = pRectCond + pRectSw + pRectGate;

  const pXfrmCu = iPriRms * iPriRms * params.rAcPri + iSecRms * iSecRms * params.rAcSec;
  const core = CORE_LIBRARY.find(c => c.id === params.coreId) || CORE_LIBRARY[1];
  const np = Math.max(4, params.Np || Math.round(N * 6));
  const aeM2 = core.ae * 1e-6;
  const veM3 = core.ve * 1e-9;
  const deltaB = (Lm * Math.max(0, iLmMax - iLmMin)) / (np * aeM2);
  const bPeak = (Lm * Math.max(Math.abs(iLmMax), Math.abs(iLmMin))) / (np * aeM2);
  const st = FERRITE_STEINMETZ.pc95;
  const pvCore = st.kc * Math.pow(fs, st.alpha) * Math.pow(Math.max(1e-4, deltaB / 2), st.beta);
  const pXfrmCore = pvCore * veM3;
  const airGap_mm = ((MU0 * np * np * aeM2) / Lm) * 1e3;

  const pCrEsr = iPriRms * iPriRms * params.esrCr;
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

  const vOutRippleCap = (io * D) / (fs * Co);
  const vOutRippleEsr = iSecPk * params.esrCo;
  const vOutRipplePP = Math.sqrt(vOutRippleCap * vOutRippleCap + vOutRippleEsr * vOutRippleEsr);

  // SR MOSFET / Diode Voltage Rating Check
  const rectVMaxRated = params.rectVMaxRated || params.rect.vMax || 100;
  const rectDeratingPct = params.rectDeratingPct || 80;
  const vSrAllowed = rectVMaxRated * (rectDeratingPct / 100);
  const srVoltagePassed = vDiodePeak <= vSrAllowed;

  return {
    opPoint: { vin, vo, io, pOut },
    timing: {
      fs_kHz: fs / 1e3,
      Ts_us: Ts * 1e6,
      fr_kHz: (1 / (2 * Math.PI * Math.sqrt(Lr * Cr))) / 1e3,
      fRing_MHz,
      D,
      ton1_us: ton1 * 1e6,
      ton2_us: ton2 * 1e6,
      tauStart_us: tauStart * 1e6,
      tauZcs_us: (tauStart + tc) * 1e6,
      secReachedZcs: res.secReachedZcs,
      td12_ns: params.td12_ns,
      td21_ns: params.td21_ns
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
      iS2Off: res.I3_r
    },
    voltages: {
      vCrMax,
      vCrMin,
      vCrAvg: 0.5 * (vCrMax + vCrMin),
      vCrRipplePP: vCrMax - vCrMin,
      vDiodeMax,               // Ideal steady-state flat-top reverse voltage
      vDiodePeakWithRing: vDiodePeak, // True peak including Lr-Cds_sr ringing overshoot!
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
      passed: srVoltagePassed
    },
    capacitances: {
      cds1_pF: params.sw1.coTr,
      cds2_pF: params.sw2.coTr,
      cStray_pF: params.cStray || 0,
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
      const eOv = 0.5 * sim.vDs1On * Math.abs(sim.iLrAtTd) * (params.sw1.tonSw * 1e-9);
      const eQrr = (params.sw2.tech === 'si' && sim.vDs1On > vin * 0.25 && sim.iLrAtTd > 0)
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
  const loadPcts = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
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
        s1Zvs: r.zvs.s1.zvsStatus,
        s2Zvs: r.zvs.s2.zvsStatus
      };
    });
    return { ...v, points: pts };
  });
}

export function computeZvsMatrix(params, vo, ioMax) {
  const loadPcts = [10, 25, 50, 75, 100];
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
      fs_kHz: r.timing.fs_kHz,
      D: r.timing.D,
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
 * Instead, automatically determines the feasible turns ratio window from the user's
 * SR MOSFET / Diode voltage rating & derating constraint (rectVMaxRated * rectDeratingPct%),
 * and searches across feasible (N / D, Lr/Lm, ZVS margin, kRes) accounting for
 * Cds1, Cds2, and Cds_sr (both ZVS capacitance AND Lr-Cds_sr ringing overshoot & loss!).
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

  const rectVMaxRated = spec.rectVMaxRated || spec.rect.vMax || 100;
  const rectDeratingPct = spec.rectDeratingPct || 80;
  const vSrAllowed = rectVMaxRated * (rectDeratingPct / 100);

  // Estimate minimum feasible N from SR voltage rating at Vin_max:
  // Vds_sr ≈ Vo_max + (Vin_max - N*Vo_max)/N = Vin_max / N  =>  N_min ≈ Vin_max / vSrAllowed
  const nMinFromSr = spec.vinMax / Math.max(voMax + 12, vSrAllowed * 0.96);
  const dMinFromSr = (nMinFromSr * (voMax + 0.5)) / spec.vinMin;

  // Build free-search Dmax candidates covering the entire physically feasible region [max(0.30, dMinFromSr), 0.60]
  const dLow = Math.min(0.56, Math.max(0.30, dMinFromSr * 0.94));
  const dHigh = Math.min(0.60, Math.max(dLow + 0.08, 0.54));
  const dCandidates = [];
  const nD = 5;
  for (let i = 0; i < nD; i++) {
    dCandidates.push(+(dLow + (i / (nD - 1)) * (dHigh - dLow)).toFixed(3));
  }

  // Free search over Lr/Lm ratios (integrated leakage ~3.5% to external resonant ~11%)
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
              rectVMaxRated,
              rectDeratingPct
            };
            const synth = synthesizeDesign(candSpec);
            const fullParams = { ...candSpec, ...synth };

            const rNom = solveOperatingPoint(fullParams, { vin: spec.vinNom, vo: voMax, io: ioAtVoMax, includeWaveforms: false });
            const rMax = solveOperatingPoint(fullParams, { vin: spec.vinMax, vo: voMax, io: ioAtVoMax, includeWaveforms: false });

            // Composite engineering objective score
            let score = rNom.losses.efficiency * 2.0 + rMax.losses.efficiency * 1.0;

            // 1. HARD CONSTRAINT: Secondary SR MOSFET / Diode Voltage Rating (incl. Lr-Cds_sr ringing peak!)
            if (rMax.srCheck.passed) {
              score += 22;
            } else {
              const overV = rMax.srCheck.vPeak - rMax.srCheck.vAllowed;
              score -= (35 + overV * 2.5);
            }

            // 2. Full ZVS across Vin_nom & Vin_max (accounting for Cds1 + Cds2 + Cds_sr/N^2)
            if (rNom.zvs.s1.zvsStatus === 'full' && rNom.zvs.s2.zvsStatus === 'full') score += 12;
            else if (rNom.zvs.s1.zvsStatus === 'partial') score -= 8;
            else score -= 24;

            if (rMax.zvs.s1.zvsStatus === 'full' && rMax.zvs.s2.zvsStatus === 'full') score += 14;
            else if (rMax.zvs.s1.zvsStatus === 'partial') score -= 6;
            else score -= 20;

            // 3. Secondary ZCS & Magnetic Saturation
            if (rNom.timing.secReachedZcs) score += 5;
            else score -= 8;

            if (rNom.magnetics.saturated || rMax.magnetics.saturated) score -= 30;

            // 4. Penalize excessive Cr ripple or excessive Cds_sr ringing overshoot
            if (rNom.voltages.vCrRipplePP > spec.vinNom * 0.35) score -= 4;
            if (rMax.srCheck.overshootV > vSrAllowed * 0.18) score -= 4;

            // 5. Objective-specific weighting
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
  const rMin = solveOperatingPoint(win.fullParams, { vin: spec.vinMin, vo: voMax, io: ioAtVoMax, includeWaveforms: false });

  // Commercial snapped parts (realistic off-the-shelf E12 / standard values)
  const commLm_uH = Math.max(20, Math.round(win.synth.Lm_uH / 10) * 10);
  const commLr_uH = Math.max(1.0, Math.round(win.synth.Lr_uH * 2) / 2);
  const commCr_nF = snapToStandardValue(win.synth.Cr_nF, 'E12');
  const STD_CAPS_UF = [100, 120, 150, 180, 220, 270, 330, 390, 470, 560, 680, 820, 1000, 1200, 1500, 2200, 3300, 4700];
  const commCo_uF = STD_CAPS_UF.find(v => v >= win.synth.Co_uF) || Math.ceil(win.synth.Co_uF / 500) * 500;
  const commTd21_ns = Math.round(win.synth.td21_ns / 10) * 10;
  const commTd12_ns = Math.round(win.synth.td12_ns / 10) * 10;

  const commercialSynth = {
    ...win.synth,
    Lm_uH: commLm_uH,
    Lr_uH: commLr_uH,
    Cr_nF: commCr_nF,
    Co_uF: commCo_uF,
    td21_ns: commTd21_ns,
    td12_ns: commTd12_ns,
    fr_kHz: 1 / (2 * Math.PI * Math.sqrt(commLr_uH * 1e-6 * commCr_nF * 1e-9)) / 1e3
  };
  const commercialParams = { ...win.candSpec, ...commercialSynth };
  const rCommNom = solveOperatingPoint(commercialParams, { vin: spec.vinNom, vo: voMax, io: ioAtVoMax, includeWaveforms: false });

  return {
    objective,
    evaluated,
    voMax,
    ioAtVoMax,
    srConstraint: {
      vRated: rectVMaxRated,
      deratingPct: rectDeratingPct,
      vAllowed: vSrAllowed,
      vPeakMax: win.rMax.srCheck.vPeak,
      met: win.rMax.srCheck.passed,
      minRecommendedRatedV: Math.ceil((win.rMax.srCheck.vPeak / (rectDeratingPct / 100)) / 10) * 10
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
      rMax: win.rMax
    },
    commercial: {
      synth: commercialSynth,
      rNom: rCommNom
    }
  };
}
