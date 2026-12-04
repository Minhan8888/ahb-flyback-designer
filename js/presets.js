/**
 * AHB Flyback Engineering Presets, Device Libraries & Core Database
 * Generic industry-standard reference parameters (no proprietary data).
 */

export const SWITCH_LIBRARY = {
  gan: [
    {
      id: 'gan_650v_150m',
      name: '650V / 150mΩ GaN HEMT (典型 65W–100W)',
      tech: 'gan',
      vdsMax: 650,
      rdsOn25: 0.150,     // Ohm @ 25°C
      tempCoeff: 0.0065,  // Rds(on) temp coeff /°C (~1.65x @ 125°C)
      coTr: 48,           // pF (time-related effective Coss)
      coEr: 38,           // pF (energy-related effective Coss)
      qg: 3.5,            // nC
      vgs: 6,             // V
      tf: 6,              // ns (current fall time)
      tonSw: 8,           // ns (hard turn-on overlap time)
      vsd: 2.6,           // V (3rd-quadrant reverse conduction drop)
      qrr: 0              // nC (GaN has zero Qrr)
    },
    {
      id: 'gan_650v_95m',
      name: '650V / 95mΩ GaN HEMT (典型 140W–240W)',
      tech: 'gan',
      vdsMax: 650,
      rdsOn25: 0.095,
      tempCoeff: 0.0065,
      coTr: 72,
      coEr: 56,
      qg: 5.2,
      vgs: 6,
      tf: 7,
      tonSw: 9,
      vsd: 2.5,
      qrr: 0
    },
    {
      id: 'gan_650v_50m',
      name: '650V / 50mΩ GaN HEMT (大功率 240W–300W)',
      tech: 'gan',
      vdsMax: 650,
      rdsOn25: 0.050,
      tempCoeff: 0.0065,
      coTr: 125,
      coEr: 96,
      qg: 9.0,
      vgs: 6,
      tf: 8,
      tonSw: 10,
      vsd: 2.4,
      qrr: 0
    }
  ],
  si: [
    {
      id: 'si_650v_190m',
      name: '650V / 190mΩ Si SuperJunction MOSFET',
      tech: 'si',
      vdsMax: 650,
      rdsOn25: 0.190,
      tempCoeff: 0.0085,  // ~1.85x @ 125°C
      coTr: 165,          // pF
      coEr: 75,           // pF
      qg: 32,             // nC
      vgs: 10,            // V
      tf: 18,             // ns
      tonSw: 24,          // ns
      vsd: 0.9,           // V (Si body diode)
      qrr: 280            // nC (fast-recovery SJ)
    },
    {
      id: 'si_600v_125m',
      name: '600V / 125mΩ Si SuperJunction MOSFET',
      tech: 'si',
      vdsMax: 600,
      rdsOn25: 0.125,
      tempCoeff: 0.0085,
      coTr: 240,
      coEr: 108,
      qg: 45,
      vgs: 10,
      tf: 20,
      tonSw: 26,
      vsd: 0.85,
      qrr: 350
    },
    {
      id: 'si_650v_380m',
      name: '650V / 380mΩ Si SuperJunction MOSFET',
      tech: 'si',
      vdsMax: 650,
      rdsOn25: 0.380,
      tempCoeff: 0.0085,
      coTr: 88,
      coEr: 42,
      qg: 18,
      vgs: 10,
      tf: 15,
      tonSw: 20,
      vsd: 0.95,
      qrr: 180
    }
  ]
};

export const ALL_SWITCH_PRESETS = [
  ...SWITCH_LIBRARY.gan,
  ...SWITCH_LIBRARY.si
];

export const RECTIFIER_LIBRARY = {
  diode: [
    {
      id: 'diode_100v_sbr',
      name: '100V / 20A 低壓降肖特基二極體 (Schottky)',
      type: 'diode',
      vMax: 100,
      vf: 0.58,           // V
      rd: 0.015,          // Ohm dynamic resistance
      cd: 420,            // pF effective junction capacitance
      qrr: 0              // nC (Schottky ~0)
    },
    {
      id: 'diode_150v_sbr',
      name: '150V / 20A 肖特基二極體 (20V–28V 輸出)',
      type: 'diode',
      vMax: 150,
      vf: 0.68,
      rd: 0.018,
      cd: 340,
      qrr: 0
    },
    {
      id: 'diode_200v_uf',
      name: '200V / 15A 超快恢復二極體 (48V 輸出)',
      type: 'diode',
      vMax: 200,
      vf: 0.88,
      rd: 0.022,
      cd: 190,
      qrr: 35
    }
  ],
  sr: [
    {
      id: 'sr_100v_4m',
      name: '100V / 4.2mΩ 同步整流 MOSFET (20V 輸出)',
      type: 'sr',
      vMax: 100,
      rdsOn25: 0.0042,
      tempCoeff: 0.006,
      cd: 680,            // pF effective Coss
      qg: 32,
      vgs: 10,
      vf: 0.75,           // body diode during brief SR turn-off margin
      srDeadTime: 25      // ns (early turn-off margin before ZCS)
    },
    {
      id: 'sr_150v_7m',
      name: '150V / 7.2mΩ 同步整流 MOSFET (28V 輸出)',
      type: 'sr',
      vMax: 150,
      rdsOn25: 0.0072,
      tempCoeff: 0.0065,
      cd: 520,
      qg: 28,
      vgs: 10,
      vf: 0.8,
      srDeadTime: 25
    },
    {
      id: 'sr_200v_12m',
      name: '200V / 12.5mΩ 同步整流 MOSFET (48V 輸出)',
      type: 'sr',
      vMax: 200,
      rdsOn25: 0.0125,
      tempCoeff: 0.007,
      cd: 380,
      qg: 24,
      vgs: 10,
      vf: 0.85,
      srDeadTime: 25
    }
  ]
};

export const CORE_LIBRARY = [
  { id: 'rm8',    name: 'RM8 (PC95, ~45–65W)',     ae: 63.0,  ve: 2440, le: 38.0,  bSat: 0.38 },
  { id: 'eq25',   name: 'EQ25 (PC95, ~65–100W)',   ae: 93.7,  ve: 3860, le: 41.2,  bSat: 0.38 },
  { id: 'pq2620', name: 'PQ26/20 (PC95, ~100–140W)', ae: 119.0, ve: 5490, le: 46.3, bSat: 0.38 },
  { id: 'pq3220', name: 'PQ32/20 (PC95, ~140–240W)', ae: 170.0, ve: 9440, le: 55.5, bSat: 0.38 },
  { id: 'pq3230', name: 'PQ32/30 (PC95, ~240–300W)', ae: 161.0, ve: 11900, le: 74.6, bSat: 0.38 }
];

// Steinmetz parameters for PC95 ferrite @ ~100°C: Pv [W/m^3] = kc * f[Hz]^alpha * Bpk[T]^beta
export const FERRITE_STEINMETZ = {
  pc95: { name: 'TDK PC95 (100°C)', kc: 3.2, alpha: 1.46, beta: 2.75 }
};

export const DESIGN_PRESETS = {
  pd65_gan: {
    name: '65W USB-PD 3.0 GaN 適配器 (PFC Bus)',
    description: '高效率 65W USB-PD 多組輸出，採用 650V GaN HEMT、100V SR MOSFET 與低壓並聯電容 Cr_aux',
    outputMode: 'multi',
    controlMode: 'variable_freq',
    vinMin: 370,
    vinNom: 390,
    vinMax: 420,
    vo: 20,
    io: 3.25,
    pdos: [
      { label: '5V / 3A',     vo: 5,  io: 3.00 },
      { label: '9V / 3A',     vo: 9,  io: 3.00 },
      { label: '15V / 3A',    vo: 15, io: 3.00 },
      { label: '20V / 3.25A', vo: 20, io: 3.25 }
    ],
    activePdoIndex: 3,
    fsNom: 130,      // kHz
    fsMin: 65,       // kHz (CrM lower bound)
    fsMax: 240,      // kHz (CrM upper bound -> enters DCM above this)
    peakLoadPct: 120, // % peak load condition
    zvsMarginI: 0.35,
    voRipple_mV: 200, // mVpp target output ripple
    crAuxEnabled: true,
    crAuxVThresh: 12, // V (engage parallel Cr_aux when Vo <= 12V)
    rAuxSwOn: 0.045,  // Ohm (series switch Rds(on) for Cr_aux branch)
    switchPresetId: 'gan_650v_150m',
    rectifierType: 'sr',
    rectifierPresetId: 'sr_100v_4m',
    rectVMaxRated: 100,
    rectDeratingPct: 80,
    coreId: 'eq25',
    tjSwitch: 85,
    tjRect: 85,
    td21: 130,
    td12: 60,
    rAcPri: 0.28,
    rAcSec: 0.012,
    esrCr: 0.025,
    esrCo: 0.018
  },
  pd140_gan: {
    name: '140W USB-PD 3.1 EPR GaN 適配器 (28V/5A)',
    description: '140W EPR 寬範圍多組輸出，650V 95mΩ GaN + 150V 同步整流，低壓並聯電容 Cr_aux',
    outputMode: 'multi',
    controlMode: 'variable_freq',
    vinMin: 375,
    vinNom: 400,
    vinMax: 425,
    vo: 28,
    io: 5.0,
    pdos: [
      { label: '5V / 3A',  vo: 5,  io: 3.0 },
      { label: '9V / 3A',  vo: 9,  io: 3.0 },
      { label: '15V / 3A', vo: 15, io: 3.0 },
      { label: '20V / 5A', vo: 20, io: 5.0 },
      { label: '28V / 5A', vo: 28, io: 5.0 }
    ],
    activePdoIndex: 4,
    fsNom: 120,
    fsMin: 60,
    fsMax: 240,
    peakLoadPct: 125,
    zvsMarginI: 0.45,
    voRipple_mV: 250,
    crAuxEnabled: true,
    crAuxVThresh: 15,
    rAuxSwOn: 0.035,
    switchPresetId: 'gan_650v_95m',
    rectifierType: 'sr',
    rectifierPresetId: 'sr_150v_7m',
    rectVMaxRated: 150,
    rectDeratingPct: 80,
    coreId: 'pq2620',
    tjSwitch: 90,
    tjRect: 90,
    td21: 140,
    td12: 65,
    rAcPri: 0.16,
    rAcSec: 0.008,
    esrCr: 0.018,
    esrCo: 0.014
  },
  pd240_gan: {
    name: '240W USB-PD 3.1 EPR GaN 電源 (48V/5A)',
    description: '高功率 240W 48V 輸出，採用 50mΩ GaN + 200V SR，PQ32/20 磁芯與低壓並聯電容 Cr_aux',
    outputMode: 'multi',
    controlMode: 'variable_freq',
    vinMin: 380,
    vinNom: 400,
    vinMax: 420,
    vo: 48,
    io: 5.0,
    pdos: [
      { label: '15V / 3A', vo: 15, io: 3.0 },
      { label: '20V / 5A', vo: 20, io: 5.0 },
      { label: '28V / 5A', vo: 28, io: 5.0 },
      { label: '36V / 5A', vo: 36, io: 5.0 },
      { label: '48V / 5A', vo: 48, io: 5.0 }
    ],
    activePdoIndex: 4,
    fsNom: 110,
    fsMin: 55,
    fsMax: 220,
    peakLoadPct: 130,
    zvsMarginI: 0.55,
    voRipple_mV: 350,
    crAuxEnabled: true,
    crAuxVThresh: 22,
    rAuxSwOn: 0.030,
    switchPresetId: 'gan_650v_50m',
    rectifierType: 'sr',
    rectifierPresetId: 'sr_200v_12m',
    rectVMaxRated: 200,
    rectDeratingPct: 80,
    coreId: 'pq3220',
    tjSwitch: 95,
    tjRect: 95,
    td21: 160,
    td12: 75,
    rAcPri: 0.11,
    rAcSec: 0.010,
    esrCr: 0.012,
    esrCo: 0.012
  },
  fixed100_si: {
    name: '100W 單輸出 20V Si MOSFET + 二極體 (定頻)',
    description: '傳統 650V Si SuperJunction MOSFET + 100V 肖特基二極體，固定頻率 PWM 控制',
    outputMode: 'single',
    controlMode: 'fixed_freq',
    vinMin: 370,
    vinNom: 390,
    vinMax: 415,
    vo: 20,
    io: 5.0,
    pdos: [
      { label: '20V / 5A', vo: 20, io: 5.0 }
    ],
    activePdoIndex: 0,
    fsNom: 100,
    fsMin: 100,
    fsMax: 100,
    peakLoadPct: 120,
    zvsMarginI: 0.55,
    voRipple_mV: 200,
    crAuxEnabled: false,
    crAuxVThresh: 12,
    rAuxSwOn: 0.045,
    switchPresetId: 'si_650v_190m',
    rectifierType: 'diode',
    rectifierPresetId: 'diode_100v_sbr',
    rectVMaxRated: 100,
    rectDeratingPct: 80,
    coreId: 'pq2620',
    tjSwitch: 95,
    tjRect: 100,
    td21: 190,
    td12: 90,
    rAcPri: 0.20,
    rAcSec: 0.010,
    esrCr: 0.020,
    esrCo: 0.015
  }
};
