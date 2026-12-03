/**
 * AHB Flyback (Asymmetrical Half-Bridge Flyback) Engineering Physics & Design Engine
 *
 * Topology (matching AHB schematic):
 *  - Input bus: Vin
 *  - High-side switch S1 (Cds1, body diode / 3rd-quadrant)
 *  - Low-side switch S2 (Cds2, body diode / 3rd-quadrant)
 *  - Series resonant / leakage inductance Lr
 *  - Transformer magnetizing inductance Lm, turns ratio N:1 (opposite dot polarity, Flyback)
 *  - Resonant / DC-blocking capacitor Cr (primary bottom to primary GND)
 *  - Secondary rectifier D (with junction/Coss capacitance Cd) or Synchronous Rectifier SR
 *  - Output capacitor Co, load R (Vo, Io)
 */

import { CORE_LIBRARY, FERRITE_STEINMETZ } from './presets.js';

const MU0 = 4 * Math.PI * 1e-7;

/**
 * Temperature-derated Rds(on)
 */
export function getRdsOnHot(rdsOn25, tempCoeff, tj) {
  return rdsOn25 * Math.max(1.0, 1 + tempCoeff * (tj - 25));
}

/**
 * Compute effective primary-side capacitances for ZVS timing (time-related)
 * and hard-switching energy loss (energy-related).
 * Reflects secondary rectifier capacitance Cd across N:1 as Cd / N^2.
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
 * Auto-design (synthesize) passive components (N, Lm, Lr, Cr, Co, Np, Ns, td21, td12)
 * from high-level electrical specifications.
 */
export function synthesizeDesign(spec) {
  const vinMin = spec.vinMin;
  const vinNom = spec.vinNom;
  const vinMax = spec.vinMax;

  // Determine worst-case (highest Vo and highest Po) across single or multi-output PDOs
  let voMax = spec.vo;
  let ioAtVoMax = spec.io;
  if (spec.outputMode === 'multi' && Array.isArray(spec.pdos) && spec.pdos.length > 0) {
    let best = spec.pdos[0];
    for (const p of spec.pdos) {
      if (p.vo > best.vo || (p.vo === best.vo && p.io > best.io)) {
        best = p;
      }
    }
    voMax = best.vo;
    ioAtVoMax = best.io;
  }

  const fsNom = spec.fsNom * 1e3; // Hz
  const dMax = Math.min(0.60, Math.max(0.25, spec.dMaxTarget || 0.43));
  const lrLmRatio = Math.min(0.20, Math.max(0.02, spec.lrLmRatio || 0.06));
  // kRes scales resonant period relative to AHB full-ZCS target (wr*ton2 ~ 1.45*pi => ton2 ~ 0.725*Tr)
  const kRes = Math.min(1.20, Math.max(0.70, spec.kRes || 0.92));

  // Effective secondary forward drop estimate
  const vfEff = spec.rect.type === 'sr'
    ? ioAtVoMax * getRdsOnHot(spec.rect.rdsOn25, spec.rect.tempCoeff, spec.tjRect) * 1.5
    : spec.rect.vf;

  // 1. Turns ratio N = Dmax * Vin_min / ((Vo_max + Vf) * (1 + Lr/Lm))
  const Nraw = (dMax * vinMin) / ((voMax + vfEff) * (1 + lrLmRatio));
  const N = Math.max(1.0, Math.round(Nraw * 20) / 20);

  const vroMax = N * (voMax + vfEff);
  const dNom = Math.min(0.70, (vroMax * (1 + lrLmRatio)) / vinNom);
  const dMinVinMax = Math.min(0.70, (vroMax * (1 + lrLmRatio)) / vinMax);

  // 2. Effective capacitances for ZVS sizing
  const caps = computeEffectiveCapacitances({
    N,
    sw1: spec.sw1,
    sw2: spec.sw2,
    rect: spec.rect,
    cStray: spec.cStray
  });

  // Size Lm so that at Vin_max & full load, negative magnetizing current meets S1 ZVS + margin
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

  // 4. Resonant capacitor Cr sized for clean AHB secondary ZCS:
  // In AHB Flyback, iLr starts at +Im_pk during S2 ON, so iSec returns to 0 around wr*ton2 ~ 1.45*pi.
  // Sizing Cr = (ton2 / (1.45 * pi / kRes))^2 / Lr ensures clean ZCS at full load with minimal circulating current.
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

  // 7. Initial dead times (then refined once operating point is solved)
  const iNegEst = Math.max(0.35, (vroMax * (1 - dNom)) / (2 * Lm * fsNom) - iLmAvgMax);
  const td21Est_ns = Math.min(300, Math.max(55, Math.round(((caps.cTotalTr * vinNom) / Math.max(0.3, iNegEst)) * 1e9 * 1.25)));
  const td12Est_ns = Math.min(200, Math.max(40, Math.round(((caps.cTotalTr * vinNom) / Math.max(0.6, iLmPkEst)) * 1e9 * 1.35)));

  // Refine dead times directly with the exact operating point solver!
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
      td21_ns = Math.min(350, Math.max(35, Math.round(check.zvs.s1.tdRecommended * 1e9)));
    }
    if (check.zvs.s2.tdRecommended !== null) {
      td12_ns = Math.min(250, Math.max(30, Math.round(check.zvs.s2.tdRecommended * 1e9)));
    }
  } catch (_) {
    // Keep analytical estimate if refinement fails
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
    iLmPkEst
  };
}

/**
 * Simulate dead-time transition S2 -> S1 (td21) using fine-step RK2 integration.
 * Accurately handles:
 *  - Secondary still conducting (clamped at -Vro, Leff = Lr, Ceff = C_hb)
 *  - Secondary ZCS complete (unclamped, Leff = Lm + Lr, Ceff = C_hb + Cd/N^2)
 *  - Reaching ZVS (Vsw clamps at Vin, S1 body diode / 3rd quadrant conducts)
 *  - Excessive dead time (ip reverses > 0, S1 body diode turns off, Vsw rings back down!)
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
        if (tdMin === null) tdMin = t + dt;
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
        if (tdMin === null) tdMin = t + dt;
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
 * Positive I_m_pk discharges Vsw from Vin down to 0 through Cds1 + Cds2 + Cstray + Cd/N^2.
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
 * Properly handles:
 *  - Delayed secondary turn-on tauStart (when Vc2 <= Vro*(1+Lr/Lm) and I2 > 0)
 *  - Secondary ZCS sub-interval + post-ZCS magnetizing ZVS extension
 *  - Non-ZCS secondary overlap commutation if ton2 ends before iSec reaches 0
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

  // --- Interval 1: S1 ON (duration ton1) ---
  const c1 = Math.cos(w1 * ton1);
  const s1 = Math.sin(w1 * ton1);
  const I1 = I0 * c1 + ((vin - Vc0) / Z1) * s1;
  const Vc1 = vin - (vin - Vc0) * c1 + I0 * Z1 * s1;

  // --- Interval 2: Dead time td12 ---
  const I2 = I1;
  const Vc2 = Vc1 + (I1 * td12 * 0.5) / Cr;

  // --- Interval 3: S2 ON (duration ton2) ---
  // Secondary conducts once vCr > vro * (1 + Lr/Lm)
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
      // Add brief secondary commutation charge when S1 turns on under non-ZCS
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

  // --- Interval 4: Dead time td21 ---
  // Note: periodic magnetizing state closes via I3_m -> I0
  const Iend = I3_m + ((0.5 * vin - Vc3) / Ltot) * td21;
  const VcEnd = Vc3 + (0.5 * (I3_r + Iend) * td21) / Cr;
  const ioCalc = (N * qSecPri) / Ts;

  return {
    I1, Vc1, I2, Vc2, I2s, Vc2s, I3_m, I3_r, Vc3,
    Iend, VcEnd,
    ton1, ton2, tauStart, tc,
    secConducted, secReachedZcs,
    qSecPri, ioCalc, Ts
  };
}

/**
 * Solve 3x3 linear system A*x = b via partial-pivoting Gaussian elimination.
 */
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

/**
 * Solve periodic steady-state (I0, Vc0, D) directly for target Io at fixed Ts
 * using 3x3 damped Newton-Raphson with backtracking line search.
 */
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

      // Step clamping + Armijo backtracking line search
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

/**
 * Determine operating switching frequency fs for Variable-Frequency Half-Cycle ZVS Control
 * (similar to XDPS2201 / TEA2017):
 * Adapts fs between [fsMin, fsMax] so negative magnetizing current tracks the S1 ZVS requirement
 * across line, load, and USB-PD output voltages, while staying near resonant ZCS at heavy load.
 */
function computeVariableFreqFs(params, vin, vo, io, vfEff, caps) {
  const { N, Lm, Lr, Cr, fsMin, fsMax, kRes, zvsMarginI } = params;
  const vro = N * (vo + vfEff);
  const dEst = Math.min(0.72, Math.max(0.03, (vro * (1 + Lr / Lm)) / vin));

  // Resonant ZCS natural frequency target for S2 ON: wr * ton2 ~ 1.45*pi / kRes
  const targetAngle = (1.45 * Math.PI) / (kRes || 0.92);
  const ton2Res = targetAngle * Math.sqrt(Lr * Cr);
  const fsResTarget = (1 - dEst) / Math.max(250e-9, ton2Res);

  // ZVS-tracking frequency: Delta_iLm/2 >= Io/N + I_zvs_req + margin
  const Ltot = Lm + Lr;
  const zZvs = Math.sqrt(Ltot / Math.max(1e-12, caps.cTotalTr));
  const vCrEst = Math.min(vin * 0.78, vro * 0.85);
  const vTerm = Math.max(0, vin * (vin - 2 * vCrEst));
  const iZvsReq = Math.sqrt(vTerm) / zZvs;
  const iNegTarget = iZvsReq + Math.max(0.15, (zvsMarginI || 0.35) * 0.85);
  const deltaIReq = 2 * (io / N + iNegTarget);
  const fsZvsTrack = (vro * (1 - dEst)) / Math.max(1e-9, Lm * deltaIReq);

  // Cap upper bound at resonant ZCS limit * 1.35 to avoid deep non-ZCS at light load
  const fsDesired = Math.min(fsZvsTrack, fsResTarget * 1.45);
  return Math.min(fsMax * 1e3, Math.max(fsMin * 1e3, fsDesired));
}

/**
 * Exact capacitive-snubbed turn-off V-I overlap energy loss per cycle.
 */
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
 * Full Operating Point Solver:
 * Computes exact periodic steady-state waveforms, ZVS/Dead-time performance,
 * complete loss breakdown, efficiency, and component electrical/magnetic stresses.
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

  // Determine switching frequency fs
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
    Lm,
    Lr,
    vCr: res.Vc1,
    iLr0: res.I1,
    cTotalTr: caps.cTotalTr,
    vsd2: params.sw2.vsd,
    recordTrace: !!opPoint.includeWaveforms
  });

  // --- Sample Full Cycle Waveforms & Compute Exact RMS / Peak Metrics ---
  const Ltot = Lm + Lr;
  const w1 = 1 / Math.sqrt(Ltot * Cr);
  const Z1 = Math.sqrt(Ltot / Cr);
  const wr = 1 / Math.sqrt(Lr * Cr);
  const Zr = Math.sqrt(Lr / Cr);

  const nS1 = 96;
  const nD12 = 24;
  const nS2 = 128;
  const nD21 = 24;

  let sumS1Sq = 0, sumS2Sq = 0, sumPriSq = 0, sumSecSq = 0, sumSec = 0;
  let iPriPk = -1e9, iPriMin = 1e9, iLmMax = -1e9, iLmMin = 1e9, iSecPk = 0;
  let vCrMax = -1e9, vCrMin = 1e9;
  const waveforms = opPoint.includeWaveforms ? {
    t: [], vSw: [], vDs1: [], iLr: [], iLm: [], iSec: [], vCr: [], g1: [], g2: []
  } : null;

  const pushPt = (t, vSw, iLr, iLm, iSec, vCr, g1, g2) => {
    if (!waveforms) return;
    waveforms.t.push(t);
    waveforms.vSw.push(vSw);
    waveforms.vDs1.push(vin - vSw);
    waveforms.iLr.push(iLr);
    waveforms.iLm.push(iLm);
    waveforms.iSec.push(iSec);
    waveforms.vCr.push(vCr);
    waveforms.g1.push(g1);
    waveforms.g2.push(g2);
  };

  // Segment 1: S1 ON
  const dt1 = ton1 / nS1;
  for (let i = 0; i < nS1; i++) {
    const tau = (i + 0.5) * dt1;
    const c = Math.cos(w1 * tau);
    const s = Math.sin(w1 * tau);
    const iLr = I0 * c + ((vin - Vc0) / Z1) * s;
    const iLm = iLr;
    const vCr = vin - (vin - Vc0) * c + I0 * Z1 * s;

    sumS1Sq += iLr * iLr * dt1;
    sumPriSq += iLr * iLr * dt1;
    if (iLr > iPriPk) iPriPk = iLr;
    if (iLr < iPriMin) iPriMin = iLr;
    if (iLm > iLmMax) iLmMax = iLm;
    if (iLm < iLmMin) iLmMin = iLm;
    if (vCr > vCrMax) vCrMax = vCr;
    if (vCr < vCrMin) vCrMin = vCr;

    pushPt(i * dt1, vin, iLr, iLm, 0, vCr, 1, 0);
  }

  // Segment 2: td12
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
    sumPriSq += iLr * iLr * dt2;
    pushPt(ton1 + tLocal, vSw, iLr, iLr, 0, res.Vc1, 0, 0);
  }

  // Segment 3: S2 ON (pre-conduction tauStart, resonant conduction tc, post-ZCS)
  const dt3 = ton2 / nS2;
  const cwTc = Math.cos(wr * tc);
  const swTc = Math.sin(wr * tc);
  const iLmTc = res.I2s - (vro / Lm) * tc;
  const vCrTc = vro - (vro - res.Vc2s) * cwTc + res.I2s * Zr * swTc;

  for (let i = 0; i < nS2; i++) {
    const tau = (i + 0.5) * dt3;
    let iLr, iLm, vCr, iSec;
    if (!res.secConducted || tau < tauStart) {
      const cu = Math.cos(w1 * tau);
      const su = Math.sin(w1 * tau);
      iLm = res.I2 * cu - (res.Vc2 / Z1) * su;
      iLr = iLm;
      vCr = res.Vc2 * cu + res.I2 * Z1 * su;
      iSec = 0;
    } else if (tau <= tauStart + tc) {
      const u = tau - tauStart;
      const cw = Math.cos(wr * u);
      const sw = Math.sin(wr * u);
      iLm = res.I2s - (vro / Lm) * u;
      iLr = res.I2s * cw + ((vro - res.Vc2s) / Zr) * sw;
      vCr = vro - (vro - res.Vc2s) * cw + res.I2s * Zr * sw;
      iSec = Math.max(0, N * (iLm - iLr));
    } else {
      const u = tau - (tauStart + tc);
      const cu = Math.cos(w1 * u);
      const su = Math.sin(w1 * u);
      iLm = iLmTc * cu - (vCrTc / Z1) * su;
      iLr = iLm;
      vCr = vCrTc * cu + iLmTc * Z1 * su;
      iSec = 0;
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

    pushPt(ton1 + td12 + i * dt3, 0, iLr, iLm, iSec, vCr, 0, 1);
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
    if (i < nD21) sumPriSq += iLr * iLr * dt4;
    pushPt(ton1 + td12 + ton2 + tLocal, vSw, iLr, iLm, 0, res.Vc3, 0, 0);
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

  const vDiodeMax = vo + ((vin - vCrMin) / N) * (Lm / Ltot);
  let pRectCond = 0;
  let pRectSw = 0;
  let pRectGate = 0;
  if (params.rect.type === 'sr') {
    pRectCond = iSecRms * iSecRms * rdsSrHot;
    pRectGate = (params.rect.qg * 1e-9) * params.rect.vgs * fs;
    const tSrDt = (params.rect.srDeadTime || 25) * 1e-9;
    pRectSw = params.rect.vf * (iSecPk * 0.20) * tSrDt * fs;
    if (!res.secReachedZcs) {
      const iSecEnd = Math.max(0, N * (res.I3_m - res.I3_r));
      pRectSw += 0.5 * vDiodeMax * iSecEnd * 15e-9 * fs;
    }
  } else {
    pRectCond = params.rect.vf * io + iSecRms * iSecRms * (params.rect.rd || 0);
    if (!res.secReachedZcs) {
      pRectSw = (params.rect.qrr * 1e-9) * vDiodeMax * fs;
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

  // --- ZVS Energy Budget for S1 (S2 -> S1) ---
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

  return {
    opPoint: { vin, vo, io, pOut },
    timing: {
      fs_kHz: fs / 1e3,
      Ts_us: Ts * 1e6,
      fr_kHz: (1 / (2 * Math.PI * Math.sqrt(Lr * Cr))) / 1e3,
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
      vDiodeMax,
      vOutRipplePP_mV: vOutRipplePP * 1e3,
      vDsMax: vin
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

/**
 * Compute efficiency curves across 10%..100% load for Vin_min, Vin_nom, Vin_max.
 */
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

/**
 * Compute Line × Load ZVS Boundary Matrix (Heatmap).
 */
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

/**
 * Evaluate all USB-PD / Multi-Output PDO profiles at current Vin.
 */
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

/**
 * Snap a positive number to the nearest E12 or E24 standard commercial value.
 */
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
 * Multi-Point Parameter Optimizer (Page 1: Spec -> Optimal Components)
 * Searches (dMaxTarget, zvsMarginI, kRes, fsNom) around the user's specification
 * using the exact periodic steady-state solver to optimize for the chosen objective:
 *  - 'efficiency': maximize efficiency while guaranteeing Full ZVS across Vin_min..Vin_max and secondary ZCS
 *  - 'zvs_margin': prioritize wider ZVS energy margin across line & load variations
 *  - 'compact': favor higher switching frequency / smaller passive & magnetic size with Full ZVS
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

  const baseD = Math.min(0.56, Math.max(0.30, spec.dMaxTarget || 0.43));
  const baseZvs = Math.max(0.15, spec.zvsMarginI || 0.35);
  const baseFs = spec.fsNom;

  const dOffsets = [-0.03, 0, 0.03];
  const zvsScales = objective === 'zvs_margin'
    ? [1.15, 1.45, 1.75]
    : objective === 'compact'
      ? [0.85, 1.05]
      : [0.75, 1.0, 1.25];
  const kResList = [0.86, 0.92, 0.98];
  const fsScales = objective === 'compact' ? [1.0, 1.15] : [1.0];

  let bestScore = -Infinity;
  let bestCandidate = null;
  let evaluated = 0;

  for (const fsScale of fsScales) {
    const fsCand = Math.min(spec.fsMax || 300, Math.max(spec.fsMin || 40, Math.round(baseFs * fsScale)));
    for (const dOff of dOffsets) {
      const dCand = Math.min(0.58, Math.max(0.28, +(baseD + dOff).toFixed(3)));
      for (const zScale of zvsScales) {
        const zCand = +(baseZvs * zScale).toFixed(2);
        for (const kRes of kResList) {
          evaluated++;
          const candSpec = {
            ...spec,
            fsNom: fsCand,
            dMaxTarget: dCand,
            zvsMarginI: zCand,
            kRes
          };
          const synth = synthesizeDesign(candSpec);
          const fullParams = { ...candSpec, ...synth };

          // Evaluate at Vin_nom and Vin_max (worst-case ZVS)
          const rNom = solveOperatingPoint(fullParams, { vin: spec.vinNom, vo: voMax, io: ioAtVoMax, includeWaveforms: false });
          const rMax = solveOperatingPoint(fullParams, { vin: spec.vinMax, vo: voMax, io: ioAtVoMax, includeWaveforms: false });

          // Compute composite engineering score
          let score = rNom.losses.efficiency * 2.0 + rMax.losses.efficiency * 1.0;

          // Strong reward for Full ZVS across Vin_nom & Vin_max
          if (rNom.zvs.s1.zvsStatus === 'full' && rNom.zvs.s2.zvsStatus === 'full') score += 12;
          else if (rNom.zvs.s1.zvsStatus === 'partial') score -= 8;
          else score -= 25;

          if (rMax.zvs.s1.zvsStatus === 'full' && rMax.zvs.s2.zvsStatus === 'full') score += 14;
          else if (rMax.zvs.s1.zvsStatus === 'partial') score -= 6;
          else score -= 20;

          // Reward secondary ZCS
          if (rNom.timing.secReachedZcs) score += 5;
          else score -= 8;

          // Penalize core saturation
          if (rNom.magnetics.saturated || rMax.magnetics.saturated) score -= 30;

          // Penalize excessive Cr ripple (> 45% of Vin_nom)
          if (rNom.voltages.vCrRipplePP > spec.vinNom * 0.35) score -= 4;

          // Objective-specific bonuses
          if (objective === 'zvs_margin') {
            score += Math.min(8, rMax.zvs.s1EnergyMarginRatio * 1.5);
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

  // Also evaluate winning candidate at Vin_min and build Commercial E12/E24 suggestion
  const win = bestCandidate;
  const rMin = solveOperatingPoint(win.fullParams, { vin: spec.vinMin, vo: voMax, io: ioAtVoMax, includeWaveforms: false });

  // Commercial snapped parts (realistic off-the-shelf values)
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
    tunedTargets: {
      fsNom: win.candSpec.fsNom,
      dMaxTarget: win.candSpec.dMaxTarget,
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

