/**
 * Publication-Grade Symmetrical SVG Schematic Renderer for AHB Flyback Topology
 *
 * Features:
 *  - Precision 3-rail symmetric grid: +Vin (y=64), Vsw / Secondary Top (y=184), GND / Secondary Return (y=304)
 *  - 100% mirror-symmetric IEEE Flyback Transformer (5-loop primary & secondary mirrored around dual core bars)
 *  - Unified Power Switch S1/S2 symbols with parallel Cds1, Cds2
 *  - Optional switched parallel resonant capacitor Cr_aux + S_cr below Cr for low-Vo efficiency boost
 *  - Secondary SR MOSFET (with Cds_sr) or Diode (with Cd) + live voltage rating badge
 *  - Interactive hover tooltips on every circuit part displaying real-time calculated values
 */

function renderVerticalMosfet(cx, cy) {
  return `
    <line x1="${cx - 26}" y1="${cy + 10}" x2="${cx - 14}" y2="${cy + 10}" stroke="#0F172A" stroke-width="1.8"/>
    <line x1="${cx - 14}" y1="${cy - 14}" x2="${cx - 14}" y2="${cy + 14}" stroke="#0F172A" stroke-width="2.2"/>
    <line x1="${cx - 9}" y1="${cy - 16}" x2="${cx - 9}" y2="${cy - 8}" stroke="#0F172A" stroke-width="2.2"/>
    <line x1="${cx - 9}" y1="${cy - 4}"  x2="${cx - 9}" y2="${cy + 4}" stroke="#0F172A" stroke-width="2.2"/>
    <line x1="${cx - 9}" y1="${cy + 8}"  x2="${cx - 9}" y2="${cy + 16}" stroke="#0F172A" stroke-width="2.2"/>
    <line x1="${cx}" y1="${cy - 30}" x2="${cx}" y2="${cy - 12}" stroke="#0F172A" stroke-width="2.0"/>
    <line x1="${cx - 9}" y1="${cy - 12}" x2="${cx}" y2="${cy - 12}" stroke="#0F172A" stroke-width="2.0"/>
    <line x1="${cx - 9}" y1="${cy}" x2="${cx}" y2="${cy}" stroke="#0F172A" stroke-width="1.8"/>
    <polygon points="${cx - 9},${cy} ${cx - 3},${cy - 3.5} ${cx - 3},${cy + 3.5}" fill="#0F172A"/>
    <line x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy + 30}" stroke="#0F172A" stroke-width="2.0"/>
    <line x1="${cx - 9}" y1="${cy + 12}" x2="${cx}" y2="${cy + 12}" stroke="#0F172A" stroke-width="2.0"/>
    <circle cx="${cx}" cy="${cy + 12}" r="2.0" fill="#0F172A"/>
  `;
}

function renderHorizontalSrMosfet(cx, cy) {
  return `
    <line x1="${cx - 32}" y1="${cy}" x2="${cx - 12}" y2="${cy}" stroke="#0F172A" stroke-width="2.2"/>
    <line x1="${cx + 12}" y1="${cy}" x2="${cx + 32}" y2="${cy}" stroke="#0F172A" stroke-width="2.2"/>
    <line x1="${cx - 12}" y1="${cy}" x2="${cx - 12}" y2="${cy + 11}" stroke="#0F172A" stroke-width="2.0"/>
    <line x1="${cx}"      y1="${cy}" x2="${cx}"      y2="${cy + 11}" stroke="#0F172A" stroke-width="1.8"/>
    <line x1="${cx - 12}" y1="${cy}" x2="${cx}"      y2="${cy}"      stroke="#0F172A" stroke-width="2.0"/>
    <circle cx="${cx - 12}" cy="${cy}" r="2.1" fill="#0F172A"/>
    <line x1="${cx + 12}" y1="${cy}" x2="${cx + 12}" y2="${cy + 11}" stroke="#0F172A" stroke-width="2.0"/>
    <polygon points="${cx},${cy + 11} ${cx - 3.5},${cy + 5} ${cx + 3.5},${cy + 5}" fill="#0F172A"/>
    <line x1="${cx - 16}" y1="${cy + 11}" x2="${cx - 8}"  y2="${cy + 11}" stroke="#1D4ED8" stroke-width="2.2"/>
    <line x1="${cx - 4}"  y1="${cy + 11}" x2="${cx + 4}"  y2="${cy + 11}" stroke="#1D4ED8" stroke-width="2.2"/>
    <line x1="${cx + 8}"  y1="${cy + 11}" x2="${cx + 16}" y2="${cy + 11}" stroke="#1D4ED8" stroke-width="2.2"/>
    <line x1="${cx - 14}" y1="${cy + 16}" x2="${cx + 14}" y2="${cy + 16}" stroke="#1D4ED8" stroke-width="2.2"/>
    <line x1="${cx - 10}" y1="${cy + 16}" x2="${cx - 10}" y2="${cy + 27}" stroke="#1D4ED8" stroke-width="1.8"/>
    <circle cx="${cx - 10}" cy="${cy + 27}" r="2.2" fill="#1D4ED8"/>
    <text x="${cx - 4}" y="${cy + 30}" class="svg-micro-blue">G_sr</text>
    <line x1="${cx - 22}" y1="${cy}" x2="${cx - 22}" y2="${cy - 14}" stroke="#475569" stroke-width="1.3"/>
    <line x1="${cx + 22}" y1="${cy}" x2="${cx + 22}" y2="${cy - 14}" stroke="#475569" stroke-width="1.3"/>
    <line x1="${cx - 22}" y1="${cy - 14}" x2="${cx + 22}" y2="${cy - 14}" stroke="#475569" stroke-width="1.3"/>
    <polygon points="${cx - 4},${cy - 19} ${cx - 4},${cy - 9} ${cx + 5},${cy - 14}" fill="#475569"/>
    <line x1="${cx + 5}" y1="${cy - 19}" x2="${cx + 5}" y2="${cy - 9}" stroke="#475569" stroke-width="1.7"/>
    <circle cx="${cx - 22}" cy="${cy}" r="2.0" fill="#475569"/>
    <circle cx="${cx + 22}" cy="${cy}" r="2.0" fill="#475569"/>
  `;
}

function buildTooltipData(params, result, showFormulas = false, inlineVault = null) {
  const reflExpr = inlineVault?.reflLabel ? inlineVault.reflLabel.replace("{secCap}", params.rect.type === "sr" ? "Cds_sr" : "Cd") : "";
  const ceqExpr = inlineVault?.ceqExpr ? inlineVault.ceqExpr.replace("{secCap}", params.rect.type === "sr" ? "Cds_sr" : "Cd") : "";
  const isSr = params.rect.type === 'sr';
  const secCapName = isSr ? 'Cds_sr' : 'Cd';
  const secDevName = isSr ? 'SR MOSFET' : '二次側二極體 D';
  const v = result.voltages;
  const c = result.currents;
  const t = result.timing;
  const z = result.zvs;
  const l = result.losses;
  const m = result.magnetics;
  const sr = result.srCheck;
  const aux = result.crAux || { enabled: false, active: false, crMain_nF: params.Cr_nF, crAux_nF: 0, crEff_nF: params.Cr_nF, iCrMainRms: c.iPriRms, iCrAuxRms: 0 };

  const s1Loss = l.pS1On + l.pS1Off + l.pS1Cond + l.pDt1;
  const s2Loss = l.pS2On + l.pS2Off + l.pS2Cond + l.pDt2;
  const zvsTxt = (st) => st === 'full' ? '● FULL ZVS' : st === 'partial' ? '◐ PARTIAL ZVS' : '▲ HARD SW';
  const fmtWin = (sim) => `${sim.tdMin !== null ? Math.round(sim.tdMin * 1e9) : '--'} ~ ${sim.tdMax !== null ? Math.round(sim.tdMax * 1e9) : '∞'} ns`;

  const crRows = [
    ['主電容 Cr / 等效 Cr_eff', `${aux.crMain_nF.toFixed(1)} nF ｜ 等效 ${aux.crEff_nF.toFixed(1)} nF`],
    ['諧振頻率 fr', `${t.fr_kHz.toFixed(1)} kHz`],
    ['平均電壓 VCr_avg', `${v.vCrAvg.toFixed(1)} V`],
    ['峰／谷電壓 (漣波)', `${v.vCrMax.toFixed(1)} / ${v.vCrMin.toFixed(1)} V (Δ${v.vCrRipplePP.toFixed(1)} Vpp)`],
    ['有效電流 Icr_rms', aux.active ? `主 ${aux.iCrMainRms.toFixed(2)}A / 並聯 ${aux.iCrAuxRms.toFixed(2)}A` : `${c.iPriRms.toFixed(2)} A`],
    ['ESR / 並聯開關損耗', `${l.pCrEsr.toFixed(3)} W`]
  ];
  if (aux.enabled && aux.crAux_nF > 0) {
    crRows.splice(1, 0, [
      `低壓並聯 Cr_aux (Vo≤${aux.vThresh}V)`,
      `${aux.crAux_nF.toFixed(1)} nF · ${aux.active ? '● 已投入並聯' : '○ 高壓旁路 OFF'}`
    ]);
  }

  return {
    vin: {
      title: '輸入母線 Vin',
      badge: `${result.opPoint.vin.toFixed(0)} V · ${t.opMode || 'CrM'}`,
      rows: [
        ['操作模式', `${t.modeReason || t.opMode || 'CrM'}${t.tDcm_us > 0.05 ? ` (DCM 閒置 ${t.tDcm_us.toFixed(2)} µs)` : ''}`],
        ['輸入功率 Pin', `${l.pIn.toFixed(2)} W`],
        ['輸出功率 Po', `${result.opPoint.pOut.toFixed(2)} W`],
        ['預估效率 η', `${l.efficiency.toFixed(2)} %`],
        ['切換頻率 fs / 週期', `${t.fs_kHz.toFixed(1)} kHz (${t.Ts_us.toFixed(2)} µs)`],
        ['責任週期 D', `${(t.D * 100).toFixed(1)} % (ton1=${t.ton1_us.toFixed(2)}µs)`]
      ]
    },
    s1: {
      title: '高側功率開關 S₁',
      badge: zvsTxt(z.s1.zvsStatus),
      rows: [
        ['Rds(on)25° / 係數', `${(params.sw1.rdsOn25 * 1000).toFixed(0)} mΩ · ${(params.sw1.tempCoeff * 100).toFixed(2)}%/°C (@${params.tjSwitch}°C)`],
        ['Cds1 / Qg / Vgs', `${params.sw1.coTr} pF ｜ ${params.sw1.qg} nC @ ${params.sw1.vgs} V`],
        ['峰值耐壓 / 導通殘壓', `${v.vDsMax.toFixed(1)} V ｜ Vds1_on = ${z.s1.vDs1On.toFixed(1)} V`],
        ['有效值 / 關斷電流', `Irms ${c.iS1Rms.toFixed(2)} A ｜ Ioff1 ${c.iS1Off.toFixed(2)} A`],
        ['死區 td21 / 安全窗', `${params.td21_ns} ns ｜ [${fmtWin(z.s1)}]`],
        ['S₁ 預估總損耗', `${s1Loss.toFixed(3)} W (導通 ${l.pS1Cond.toFixed(2)}W · 切換 ${(l.pS1On + l.pS1Off).toFixed(2)}W)`]
      ]
    },
    s2: {
      title: '低側功率開關 S₂',
      badge: zvsTxt(z.s2.zvsStatus),
      rows: [
        ['Rds(on)25° / 係數', `${(params.sw2.rdsOn25 * 1000).toFixed(0)} mΩ · ${(params.sw2.tempCoeff * 100).toFixed(2)}%/°C (@${params.tjSwitch}°C)`],
        ['Cds2 / Vsd / Qrr', `${params.sw2.coTr} pF ｜ Vsd ${params.sw2.vsd}V ｜ Qrr ${params.sw2.qrr}nC`],
        ['峰值耐壓 / 導通殘壓', `${v.vDsMax.toFixed(1)} V ｜ Vds2_on = ${z.s2.vDs2On.toFixed(1)} V`],
        ['有效值 / 關斷電流', `Irms ${c.iS2Rms.toFixed(2)} A ｜ Ioff2 ${c.iS2Off.toFixed(2)} A`],
        ['死區 td12 / 安全窗', `${params.td12_ns} ns ｜ [${fmtWin(z.s2)}]`],
        ['S₂ 預估總損耗', `${s2Loss.toFixed(3)} W (導通 ${l.pS2Cond.toFixed(2)}W · 切換 ${(l.pS2On + l.pS2Off).toFixed(2)}W)`]
      ]
    },
    lr: {
      title: '串聯諧振／漏感 Lr',
      badge: `${params.Lr_uH.toFixed(1)} µH`,
      rows: [
        ['漏感比 Lr / Lm', `${(params.Lr_uH / params.Lm_uH * 100).toFixed(1)} %`],
        ['諧振頻率 fr', `${t.fr_kHz.toFixed(1)} kHz`],
        ['一次側電流 Ipri_rms', `${c.iPriRms.toFixed(2)} A`],
        ['峰值 / 谷值 iLr', `+${c.iPriPk.toFixed(2)} A / ${c.iPriMin.toFixed(2)} A`],
        ['S1 關斷瞬降 ΔiLr', `-${c.iLrDropAfterS1Off.toFixed(2)} A (→ ${c.iLrAfterS1Off.toFixed(2)} A)`],
        [`Lr–${secCapName} 振鈴頻率`, `${sr.fRing_MHz.toFixed(2)} MHz`]
      ]
    },
    lm: {
      title: '變壓器激磁電感 Lm',
      badge: `${params.Lm_uH.toFixed(0)} µH`,
      rows: [
        ['激磁峰值 / 谷值', `+${c.iLmMax.toFixed(2)} A / ${c.iLmMin.toFixed(2)} A`],
        ['激磁平均 / 擺幅 ΔIm', `${c.iLmAvg.toFixed(2)} A ｜ ΔIm ${(c.iLmMax - c.iLmMin).toFixed(2)} A`],
        ['S1 ZVS 儲能裕度', `${z.s1EnergyMarginRatio.toFixed(2)}× (${z.s1EnergyAvail_uJ.toFixed(1)} / ${z.s1EnergyReq_uJ.toFixed(1)} µJ)`],
        ['估算氣隙 lg', `${m.airGap_mm.toFixed(2)} mm`]
      ]
    },
    xfrm: {
      title: `主變壓器 T₁ (${m.coreName})`,
      badge: `N = ${params.N.toFixed(2)}:1`,
      rows: [
        ['繞組匝數 Np : Ns', `${params.Np} T : ${params.Ns} T`],
        ['磁芯幾何 Ae / Ve / le', `${m.ae_mm2} mm² / ${m.ve_mm3} mm³ / ${m.le_mm} mm`],
        ['峰值磁密 Bpeak / Bsat', `${m.bPeak_T.toFixed(3)} T / ${m.bSat_T} T (${m.saturated ? '▲ 警戒' : '● 安全'})`],
        ['磁通擺幅 ΔB / 氣隙', `${m.deltaB_T.toFixed(3)} T ｜ lg ≈ ${m.airGap_mm.toFixed(2)} mm`],
        ['變壓器銅損 / 鐵損', `${l.pXfrmCu.toFixed(2)} W / ${l.pXfrmCore.toFixed(2)} W (合計 ${l.pXfrmTotal.toFixed(2)} W)`]
      ]
    },
    cr: {
      title: aux.enabled && aux.crAux_nF > 0 ? '諧振電容 Cr ∥ 低壓並聯 Cr_aux' : '諧振／隔直電容 Cr',
      badge: aux.active ? `ON (${aux.crEff_nF.toFixed(1)} nF)` : `${aux.crMain_nF.toFixed(1)} nF`,
      rows: crRows
    },
    rect: {
      title: `${secDevName} (${secCapName} = ${params.rect.cd} pF)`,
      badge: sr.passed ? `● 耐壓合規 ≤${sr.vAllowed.toFixed(0)}V` : `▲ 超限 >${sr.vAllowed.toFixed(0)}V`,
      rows: [
        ['平台反壓 / 實際峰值', `${v.vDiodeMax.toFixed(1)} V / ${v.vDiodePeakWithRing.toFixed(1)} V (+${sr.overshootV.toFixed(1)}V 振鈴)`],
        ['耐壓規格 / 降額上限', `${sr.vRated} V (${sr.deratingPct}% → ${sr.vAllowed.toFixed(0)} V)`],
        ['反射電容 / 振鈴頻率', `${result.capacitances.cdReflected_pF.toFixed(1)} pF (${result.capacitances.cdSharePct.toFixed(1)}%) ｜ ${sr.fRing_MHz.toFixed(1)} MHz`],
        ['電流 Irms / Ipk / 步階', `${c.iSecRms.toFixed(2)} A / ${c.iSecPk.toFixed(2)} A / 步階 ${c.iSecStepAtSrOn.toFixed(2)} A`],
        ['SR 導通延遲 / ZCS', `${sr.tSrOn_ns !== null ? sr.tSrOn_ns.toFixed(0) : '--'} ns ｜ ${t.secReachedZcs ? '● 達成 ZCS' : '▲ 非 ZCS'}`],
        ['整流總損耗 (含振鈴)', `${l.pRectTotal.toFixed(3)} W (振鈴 ${l.pCdsSrRing.toFixed(4)} W)`]
      ]
    },
    co: {
      title: '輸出濾波電容 Co',
      badge: `${params.Co_uF.toFixed(0)} µF`,
      rows: [
        ['漣波電流 Ico_rms', `${c.iCoRms.toFixed(2)} A`],
        ['預估輸出漣波 ΔVo', `${v.vOutRipplePP_mV.toFixed(1)} mVpp`],
        ['ESR / ESR 損耗', `${params.esrCo} Ω ｜ ${l.pCoEsr.toFixed(3)} W`]
      ]
    },
    load: {
      title: '輸出負載 R / Vo',
      badge: `${result.opPoint.vo.toFixed(2)} V / ${result.opPoint.io.toFixed(2)} A`,
      rows: [
        ['輸出功率 Po', `${result.opPoint.pOut.toFixed(2)} W`],
        ['等效負載阻值 Rload', `${(result.opPoint.vo / Math.max(0.01, result.opPoint.io)).toFixed(2)} Ω`],
        ['二次平均電流 Isec_avg', `${c.iSecAvg.toFixed(3)} A`],
        ['系統總損耗 / 效率', `${l.pLossTotal.toFixed(2)} W ｜ η = ${l.efficiency.toFixed(2)} %`]
      ]
    },
    deadtime: {
      title: '死區時間與等效 ZVS 電容',
      badge: `Ceq = ${result.capacitances.cTotal_pF.toFixed(1)} pF`,
      rows: [
        ['td21 (S2→S1) / 安全窗', `${params.td21_ns} ns ｜ [${fmtWin(z.s1)}]`],
        ['td12 (S1→S2) / 安全窗', `${params.td12_ns} ns ｜ [${fmtWin(z.s2)}]`],
        [(showFormulas && ceqExpr) ? `電容組成 ${ceqExpr}` : '等效節點電容各項 (一次/反射)', `${params.sw1.coTr} / ${params.sw2.coTr} / ${result.capacitances.cdReflected_pF.toFixed(1)} pF`],
        ['死區體二極體／3Q 損耗', `${l.pDtTotal.toFixed(3)} W`]
      ]
    }
  };
}

export function renderAhbSchematic(container, params, result, onSectionFocus, options = {}) {
  const showFormulas = !!options.showFormulas;
  const inlineVault = options.inlineVault || null;
  const s1Status = result.zvs.s1.zvsStatus;
  const s2Status = result.zvs.s2.zvsStatus;
  const isSr = params.rect.type === 'sr';

  const statusColor = (st) => {
    if (st === 'full') return '#059669';
    if (st === 'partial') return '#D97706';
    return '#DC2626';
  };
  const statusBg = (st) => {
    if (st === 'full') return '#ECFDF5';
    if (st === 'partial') return '#FFFBEB';
    return '#FEF2F2';
  };
  const statusLabel = (st) => {
    if (st === 'full') return 'ZVS OK';
    if (st === 'partial') return 'PARTIAL';
    return 'HARD SW';
  };

  const s1Col = statusColor(s1Status);
  const s2Col = statusColor(s2Status);

  const swSubLabel = `${(params.sw1.rdsOn25 * 1000).toFixed(0)}mΩ`;
  const vinStr = `${result.opPoint.vin.toFixed(0)} V`;
  const voStr = `${result.opPoint.vo.toFixed(1)} V`;
  const ioStr = `${result.opPoint.io.toFixed(2)} A`;
  const lmStr = `${params.Lm_uH.toFixed(0)} µH`;
  const lrStr = `${params.Lr_uH.toFixed(1)} µH`;
  const crStr = `${params.Cr_nF.toFixed(1)} nF`;
  const coStr = `${params.Co_uF.toFixed(0)} µF`;
  const nStr = `${params.N.toFixed(2)} : 1`;
  const cds1Str = `${params.sw1.coTr} pF`;
  const cds2Str = `${params.sw2.coTr} pF`;
  const secCapName = isSr ? 'Cds_sr' : 'Cd';
  const secCapStr = `${params.rect.cd} pF`;
  const reflLbl = (showFormulas && inlineVault?.reflLabel) ? inlineVault.reflLabel.replace('{secCap}', secCapName) : '';
  const cdReflStr = reflLbl ? `${reflLbl} = ${result.capacitances.cdReflected_pF.toFixed(1)} pF` : `反射電容 ${result.capacitances.cdReflected_pF.toFixed(1)} pF`;
  const vCrStr = `Avg ${result.voltages.vCrAvg.toFixed(0)}V`;

  const aux = result.crAux || { enabled: false, active: false, vThresh: 12, crAux_nF: 0 };
  const hasCrAux = !!(aux.enabled && aux.crAux_nF > 0);
  const auxColor = aux.active ? '#059669' : '#64748B';

  const srOk = result.srCheck?.passed ?? true;
  const srVStr = `Vpk ${result.voltages.vDiodePeakWithRing.toFixed(0)}V / ${result.srCheck?.vRated || params.rect.vMax}V`;

  const svgHeight = hasCrAux ? 396 : 374;

  container.innerHTML = `
  <svg viewBox="0 0 1000 ${svgHeight}" class="ahb-svg" role="img" aria-label="AHB Flyback 對稱電路架構圖">
    <!-- Subtle Isolation Boundary centered at x = 540 -->
    <line x1="540" y1="20" x2="540" y2="${svgHeight - 14}" stroke="#CBD5E1" stroke-width="1.4" stroke-dasharray="5 5"/>
    <text x="526" y="34" text-anchor="end" class="svg-zone-label">PRIMARY (一次側)</text>
    <text x="554" y="34" text-anchor="start" class="svg-zone-label">SECONDARY (二次側)</text>

    <!-- ================= INPUT BUS (Symmetric y=64..304, midline y=184) ================= -->
    <g class="svg-part svg-clickable" data-part="vin" data-focus="sec-spec">
      <rect x="14" y="48" width="76" height="270" rx="8" fill="transparent" class="svg-hit"/>
      <line x1="24" y1="64"  x2="188" y2="64"  stroke="#0F172A" stroke-width="2.2"/>
      <line x1="24" y1="304" x2="188" y2="304" stroke="#0F172A" stroke-width="2.2"/>
      <circle cx="36" cy="64"  r="3.4" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>
      <circle cx="36" cy="304" r="3.4" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>
      <text x="36" y="100" text-anchor="middle" class="svg-polarity">+</text>
      <text x="36" y="280" text-anchor="middle" class="svg-polarity">−</text>
      <text x="48" y="160" text-anchor="middle" class="svg-title">Vin</text>
      <text x="48" y="180" text-anchor="middle" class="svg-val-blue">${vinStr}</text>
      <text x="48" y="198" text-anchor="middle" class="svg-micro">${result.timing.fs_kHz.toFixed(1)} kHz</text>
      <text x="48" y="212" text-anchor="middle" class="svg-micro">D ${(result.timing.D * 100).toFixed(1)}%</text>
      <rect x="26" y="220" width="44" height="16" rx="4" fill="${result.timing.opMode === 'DCM' ? '#FEF3C7' : '#DBEAFE'}" stroke="${result.timing.opMode === 'DCM' ? '#D97706' : '#2563EB'}" stroke-width="0.9"/>
      <text x="48" y="231.5" text-anchor="middle" font-size="9.5" font-weight="700" font-family="ui-monospace, monospace" fill="${result.timing.opMode === 'DCM' ? '#B45309' : '#1D4ED8'}">${result.timing.opMode || 'CrM'}</text>
    </g>

    <!-- ================= HIGH-SIDE SWITCH S1 (Centered at y = 124) ================= -->
    <g class="svg-part svg-clickable" data-part="s1" data-focus="sec-switches">
      <rect x="96" y="72" width="212" height="104" rx="8" fill="${statusBg(s1Status)}" stroke="${s1Col}" stroke-width="1.2" stroke-opacity="0.68" class="svg-card-bg"/>
      <line x1="188" y1="64"  x2="188" y2="94"  stroke="#0F172A" stroke-width="2.2"/>
      <line x1="188" y1="154" x2="188" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      ${renderVerticalMosfet(188, 124)}

      <!-- Parallel Body Diode S1 -->
      <circle cx="188" cy="87"  r="2.4" fill="#0F172A"/>
      <circle cx="188" cy="161" r="2.4" fill="#0F172A"/>
      <line x1="188" y1="87"  x2="254" y2="87"  stroke="#475569" stroke-width="1.5"/>
      <line x1="188" y1="161" x2="254" y2="161" stroke="#475569" stroke-width="1.5"/>
      <line x1="220" y1="87"  x2="220" y2="161" stroke="#475569" stroke-width="1.5"/>
      <circle cx="220" cy="87"  r="2.1" fill="#475569"/>
      <circle cx="220" cy="161" r="2.1" fill="#475569"/>
      <polygon points="220,116 212,132 228,132" fill="#475569"/>
      <line x1="212" y1="116" x2="228" y2="116" stroke="#475569" stroke-width="2"/>

      <!-- Parallel Cds1 -->
      <line x1="254" y1="87"  x2="254" y2="119" stroke="#475569" stroke-width="1.5"/>
      <line x1="244" y1="119" x2="264" y2="119" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="244" y1="128" x2="264" y2="128" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="254" y1="128" x2="254" y2="161" stroke="#475569" stroke-width="1.5"/>

      <text x="150" y="117" text-anchor="end" class="svg-sym">S₁</text>
      <text x="150" y="132" text-anchor="end" class="svg-micro">${swSubLabel}</text>
      <text x="268" y="119" class="svg-sub">Cds1</text>
      <text x="268" y="134" class="svg-val-sm">${cds1Str}</text>
      <rect x="242" y="77" width="58" height="17" rx="4" fill="${s1Col}"/>
      <text x="271" y="89" text-anchor="middle" class="svg-badge">${statusLabel(s1Status)}</text>
    </g>

    <!-- Switch Node Junction (Exact vertical midpoint y = 184) -->
    <circle cx="188" cy="184" r="4" fill="#1D4ED8"/>
    <text x="200" y="180" class="svg-micro-blue">Vsw</text>

    <!-- ================= LOW-SIDE SWITCH S2 (Mirrored at y = 244) ================= -->
    <g class="svg-part svg-clickable" data-part="s2" data-focus="sec-switches">
      <rect x="96" y="192" width="212" height="104" rx="8" fill="${statusBg(s2Status)}" stroke="${s2Col}" stroke-width="1.2" stroke-opacity="0.68" class="svg-card-bg"/>
      <line x1="188" y1="184" x2="188" y2="214" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="188" y1="274" x2="188" y2="304" stroke="#0F172A" stroke-width="2.2"/>
      ${renderVerticalMosfet(188, 244)}

      <!-- Parallel Body Diode S2 -->
      <circle cx="188" cy="207" r="2.4" fill="#0F172A"/>
      <circle cx="188" cy="281" r="2.4" fill="#0F172A"/>
      <line x1="188" y1="207" x2="254" y2="207" stroke="#475569" stroke-width="1.5"/>
      <line x1="188" y1="281" x2="254" y2="281" stroke="#475569" stroke-width="1.5"/>
      <line x1="220" y1="207" x2="220" y2="281" stroke="#475569" stroke-width="1.5"/>
      <circle cx="220" cy="207" r="2.1" fill="#475569"/>
      <circle cx="220" cy="281" r="2.1" fill="#475569"/>
      <polygon points="220,236 212,252 228,252" fill="#475569"/>
      <line x1="212" y1="236" x2="228" y2="236" stroke="#475569" stroke-width="2"/>

      <!-- Parallel Cds2 -->
      <line x1="254" y1="207" x2="254" y2="239" stroke="#475569" stroke-width="1.5"/>
      <line x1="244" y1="239" x2="264" y2="239" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="244" y1="248" x2="264" y2="248" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="254" y1="248" x2="254" y2="281" stroke="#475569" stroke-width="1.5"/>

      <text x="150" y="237" text-anchor="end" class="svg-sym">S₂</text>
      <text x="150" y="252" text-anchor="end" class="svg-micro">${swSubLabel}</text>
      <text x="268" y="239" class="svg-sub">Cds2</text>
      <text x="268" y="254" class="svg-val-sm">${cds2Str}</text>
      <rect x="242" y="197" width="58" height="17" rx="4" fill="${s2Col}"/>
      <text x="271" y="209" text-anchor="middle" class="svg-badge">${statusLabel(s2Status)}</text>
    </g>

    <!-- ================= SERIES RESONANT / LEAKAGE INDUCTOR Lr ================= -->
    <g class="svg-part svg-clickable" data-part="lr" data-focus="sec-tank">
      <rect x="316" y="144" width="90" height="72" rx="8" fill="transparent" class="svg-hit"/>
      <line x1="188" y1="184" x2="324" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      <path d="M 324 184 A 9 9 0 0 1 342 184 A 9 9 0 0 1 360 184 A 9 9 0 0 1 378 184 A 9 9 0 0 1 396 184"
            fill="none" stroke="#1D4ED8" stroke-width="2.4"/>
      <line x1="396" y1="184" x2="518" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      <text x="360" y="160" text-anchor="middle" class="svg-sym">Lr</text>
      <text x="360" y="206" text-anchor="middle" class="svg-val-blue">${lrStr}</text>
    </g>

    <!-- ================= MAGNETIZING INDUCTOR Lm ================= -->
    <g class="svg-part svg-clickable" data-part="lm" data-focus="sec-tank">
      <rect x="394" y="188" width="76" height="112" rx="8" fill="transparent" class="svg-hit"/>
      <circle cx="454" cy="184" r="3.2" fill="#0F172A"/>
      <circle cx="454" cy="304" r="3.2" fill="#0F172A"/>
      <line x1="454" y1="184" x2="454" y2="212" stroke="#0F172A" stroke-width="1.9"/>
      <path d="M 454 212 A 8 8 0 0 0 454 228 A 8 8 0 0 0 454 244 A 8 8 0 0 0 454 260 A 8 8 0 0 0 454 276"
            fill="none" stroke="#0F766E" stroke-width="2.3"/>
      <line x1="454" y1="276" x2="454" y2="304" stroke="#0F172A" stroke-width="1.9"/>
      <text x="438" y="241" text-anchor="end" class="svg-sym">Lm</text>
      <text x="438" y="257" text-anchor="end" class="svg-val-teal">${lmStr}</text>
    </g>

    <!-- ================= RESONANT CAPACITOR Cr (+ Optional Low-Vo Parallel Cr_aux) ================= -->
    <g class="svg-part svg-clickable" data-part="cr" data-focus="sec-tank">
      <rect x="292" y="${hasCrAux ? 266 : 282}" width="144" height="${hasCrAux ? 124 : 74}" rx="8" fill="transparent" class="svg-hit"/>
      <circle cx="188" cy="304" r="3.2" fill="#0F172A"/>
      <line x1="188" y1="304" x2="354" y2="304" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="354" y1="289" x2="354" y2="319" stroke="#D97706" stroke-width="2.8"/>
      <line x1="366" y1="289" x2="366" y2="319" stroke="#D97706" stroke-width="2.8"/>
      <line x1="366" y1="304" x2="518" y2="304" stroke="#0F172A" stroke-width="2.2"/>

      ${hasCrAux ? `
        <text x="360" y="280" text-anchor="middle" class="svg-sym">Cr = <tspan class="svg-val-amber">${crStr}</tspan> <tspan class="svg-sub">(${vCrStr})</tspan></text>
        <!-- Parallel Low-Vo Branch: Cr_aux + Series Switch S_cr -->
        <circle cx="312" cy="304" r="2.6" fill="${auxColor}"/>
        <circle cx="412" cy="304" r="2.6" fill="${auxColor}"/>
        <line x1="312" y1="304" x2="312" y2="346" stroke="${auxColor}" stroke-width="1.7"/>
        <line x1="412" y1="304" x2="412" y2="346" stroke="${auxColor}" stroke-width="1.7"/>
        <line x1="312" y1="346" x2="338" y2="346" stroke="${auxColor}" stroke-width="1.7"/>
        <!-- Cr_aux Plates -->
        <line x1="338" y1="335" x2="338" y2="357" stroke="${auxColor}" stroke-width="2.4"/>
        <line x1="348" y1="335" x2="348" y2="357" stroke="${auxColor}" stroke-width="2.4"/>
        <line x1="348" y1="346" x2="372" y2="346" stroke="${auxColor}" stroke-width="1.7"/>
        <!-- Series Switch S_cr -->
        <circle cx="372" cy="346" r="2.3" fill="${auxColor}"/>
        <circle cx="394" cy="346" r="2.3" fill="${auxColor}"/>
        ${aux.active
          ? `<line x1="372" y1="346" x2="394" y2="346" stroke="#059669" stroke-width="2.4"/>`
          : `<line x1="372" y1="346" x2="391" y2="335" stroke="#64748B" stroke-width="2.0"/>`}
        <line x1="394" y1="346" x2="412" y2="346" stroke="${auxColor}" stroke-width="1.7"/>
        <text x="383" y="331" text-anchor="middle" class="svg-micro" fill="${auxColor}">S_cr</text>
        <text x="360" y="376" text-anchor="middle" class="svg-micro" fill="${auxColor}" font-weight="700">
          Cr_aux = ${aux.crAux_nF.toFixed(1)} nF (${aux.active ? 'ON' : 'OFF'} · Vo≤${aux.vThresh}V)
        </text>
      ` : `
        <text x="360" y="344" text-anchor="middle" class="svg-sym">Cr = <tspan class="svg-val-amber">${crStr}</tspan> <tspan class="svg-sub">(${vCrStr})</tspan></text>
      `}
    </g>

    <!-- ================= 100% MIRROR-SYMMETRIC TRANSFORMER N:1 (Center x = 540, y = 184..304) ================= -->
    <g class="svg-part svg-clickable" data-part="xfrm" data-focus="sec-tank">
      <rect x="492" y="174" width="96" height="140" rx="10" fill="#F8FAFC" fill-opacity="0.65" stroke="#CBD5E1" stroke-width="1.2" stroke-dasharray="4 3" class="svg-card-bg"/>
      <!-- Primary Winding (x = 518, 5 symmetric loops r=10 bulging right to x=528) -->
      <line x1="518" y1="184" x2="518" y2="194" stroke="#0F172A" stroke-width="2.2"/>
      <path d="M 518 194 A 10 10 0 0 1 518 214 A 10 10 0 0 1 518 234 A 10 10 0 0 1 518 254 A 10 10 0 0 1 518 274 A 10 10 0 0 1 518 294"
            fill="none" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="518" y1="294" x2="518" y2="304" stroke="#0F172A" stroke-width="2.2"/>
      <circle cx="505" cy="200" r="3.6" fill="#0F172A"/>

      <!-- Dual Magnetic Core Bars (Symmetric x = 536 & 544) -->
      <line x1="536" y1="190" x2="536" y2="298" stroke="#0F172A" stroke-width="2.5"/>
      <line x1="544" y1="190" x2="544" y2="298" stroke="#0F172A" stroke-width="2.5"/>

      <!-- Secondary Winding (x = 562, 5 symmetric loops r=10 bulging left to x=552) -->
      <line x1="562" y1="184" x2="562" y2="194" stroke="#0F172A" stroke-width="2.2"/>
      <path d="M 562 194 A 10 10 0 0 0 562 214 A 10 10 0 0 0 562 234 A 10 10 0 0 0 562 254 A 10 10 0 0 0 562 274 A 10 10 0 0 0 562 294"
            fill="none" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="562" y1="294" x2="562" y2="304" stroke="#0F172A" stroke-width="2.2"/>
      <circle cx="575" cy="288" r="3.6" fill="#0F172A"/>

      <text x="540" y="146" text-anchor="middle" class="svg-sub">Np:${params.Np} / Ns:${params.Ns}</text>
      <text x="540" y="164" text-anchor="middle" class="svg-title">${nStr}</text>
    </g>

    <!-- ================= SECONDARY RECTIFIER (SR MOSFET + Cds_sr OR Diode + Cd) ================= -->
    <g class="svg-part svg-clickable" data-part="rect" data-focus="sec-rect">
      <rect x="618" y="62" width="152" height="222" rx="10" fill="transparent" class="svg-hit"/>
      <line x1="562" y1="184" x2="662" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="726" y1="184" x2="814" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="562" y1="304" x2="890" y2="304" stroke="#0F172A" stroke-width="2.2"/>

      <circle cx="644" cy="184" r="2.6" fill="#0F172A"/>
      <circle cx="744" cy="184" r="2.6" fill="#0F172A"/>
      <line x1="644" y1="184" x2="644" y2="122" stroke="#64748B" stroke-width="1.6"/>
      <line x1="744" y1="184" x2="744" y2="122" stroke="#64748B" stroke-width="1.6"/>
      <line x1="644" y1="122" x2="688" y2="122" stroke="#64748B" stroke-width="1.6"/>
      <line x1="688" y1="109" x2="688" y2="135" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="700" y1="109" x2="700" y2="135" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="700" y1="122" x2="744" y2="122" stroke="#64748B" stroke-width="1.6"/>

      <text x="694" y="76" text-anchor="middle" class="svg-sym">${secCapName} = <tspan class="svg-val-blue">${secCapStr}</tspan></text>
      <text x="694" y="92" text-anchor="middle" class="svg-micro">(${cdReflStr})</text>

      ${isSr ? `
        ${renderHorizontalSrMosfet(694, 184)}
        <text x="694" y="232" text-anchor="middle" class="svg-sym">SR MOSFET</text>
        <text x="694" y="246" text-anchor="middle" class="svg-micro">${(params.rect.rdsOn25 * 1000).toFixed(1)} mΩ · ${result.timing.secReachedZcs ? 'ZCS' : '非 ZCS'}</text>
      ` : `
        <line x1="662" y1="184" x2="678" y2="184" stroke="#0F172A" stroke-width="2.2"/>
        <line x1="710" y1="184" x2="726" y2="184" stroke="#0F172A" stroke-width="2.2"/>
        <polygon points="678,171 678,197 708,184" fill="#0F172A"/>
        <line x1="708" y1="171" x2="708" y2="197" stroke="#0F172A" stroke-width="2.6"/>
        <text x="694" y="220" text-anchor="middle" class="svg-sym">Diode D</text>
        <text x="694" y="235" text-anchor="middle" class="svg-micro">Vf = ${params.rect.vf.toFixed(2)}V · ${result.timing.secReachedZcs ? 'ZCS' : '非 ZCS'}</text>
      `}

      <rect x="632" y="256" width="124" height="18" rx="4" fill="${srOk ? '#ECFDF5' : '#FEF2F2'}" stroke="${srOk ? '#059669' : '#DC2626'}" stroke-width="1"/>
      <text x="694" y="268.5" text-anchor="middle" class="svg-micro" fill="${srOk ? '#065F46' : '#991B1B'}" font-weight="700">${srVStr}</text>
    </g>

    <!-- ================= OUTPUT CAPACITOR Co ================= -->
    <g class="svg-part svg-clickable" data-part="co" data-focus="sec-tank">
      <rect x="762" y="188" width="76" height="112" rx="8" fill="transparent" class="svg-hit"/>
      <circle cx="814" cy="184" r="3.2" fill="#0F172A"/>
      <circle cx="814" cy="304" r="3.2" fill="#0F172A"/>
      <line x1="814" y1="184" x2="814" y2="238" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="798" y1="238" x2="830" y2="238" stroke="#0F172A" stroke-width="2.6"/>
      <line x1="798" y1="248" x2="830" y2="248" stroke="#0F172A" stroke-width="2.6"/>
      <line x1="814" y1="248" x2="814" y2="304" stroke="#0F172A" stroke-width="2.2"/>
      <text x="794" y="241" text-anchor="end" class="svg-sym">Co</text>
      <text x="794" y="256" text-anchor="end" class="svg-val-sm">${coStr}</text>
    </g>

    <!-- ================= LOAD RESISTOR R & OUTPUT Vo ================= -->
    <g class="svg-part svg-clickable" data-part="load" data-focus="sec-spec">
      <rect x="852" y="176" width="136" height="136" rx="8" fill="transparent" class="svg-hit"/>
      <line x1="814" y1="184" x2="890" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="890" y1="184" x2="890" y2="216" stroke="#0F172A" stroke-width="2.2"/>
      <polyline points="890,216 881,222 899,230 881,238 899,246 881,254 899,262 890,268"
                fill="none" stroke="#0F172A" stroke-width="2.2" stroke-linejoin="round"/>
      <line x1="890" y1="268" x2="890" y2="304" stroke="#0F172A" stroke-width="2.2"/>
      <text x="870" y="248" text-anchor="end" class="svg-sym">R</text>

      <line x1="890" y1="184" x2="916" y2="184" stroke="#0F172A" stroke-width="2.0"/>
      <line x1="890" y1="304" x2="916" y2="304" stroke="#0F172A" stroke-width="2.0"/>
      <circle cx="918" cy="184" r="3.2" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>
      <circle cx="918" cy="304" r="3.2" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>

      <text x="954" y="200" text-anchor="middle" class="svg-polarity">+</text>
      <text x="954" y="232" text-anchor="middle" class="svg-title">Vo</text>
      <text x="954" y="250" text-anchor="middle" class="svg-val-teal">${voStr}</text>
      <text x="954" y="265" text-anchor="middle" class="svg-val-sm">${ioStr}</text>
      <text x="954" y="298" text-anchor="middle" class="svg-polarity">−</text>
    </g>

    <!-- ================= BOTTOM DEAD-TIME & CAPACITANCE BAR ================= -->
    <g class="svg-part svg-clickable" data-part="deadtime" data-focus="sec-deadtime">
      <rect x="558" y="${hasCrAux ? 334 : 324}" width="420" height="36" rx="8" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1" class="svg-card-bg"/>
      <text x="768" y="${hasCrAux ? 356 : 346}" text-anchor="middle" class="svg-micro">
        Dead Time: <tspan font-weight="700" fill="#0F172A">td21 = ${params.td21_ns} ns</tspan>
        | <tspan font-weight="700" fill="#0F172A">td12 = ${params.td12_ns} ns</tspan>
        | <tspan font-weight="700" fill="#1D4ED8">Ceq = ${result.capacitances.cTotal_pF.toFixed(1)} pF</tspan>
      </text>
    </g>
  </svg>
  <div class="schematic-tooltip" aria-hidden="true"></div>`;

  // Wire up interactive hover tooltips (pointer near any component -> show calculated values)
  const tooltip = container.querySelector('.schematic-tooltip');
  const tipData = buildTooltipData(params, result, showFormulas, inlineVault);

  const positionTooltip = (evt) => {
    const rect = container.getBoundingClientRect();
    const relX = evt.clientX - rect.left;
    const relY = evt.clientY - rect.top;
    const tipW = tooltip.offsetWidth || 260;
    const tipH = tooltip.offsetHeight || 120;

    let left = relX + 16;
    if (left + tipW > rect.width - 10) {
      left = Math.max(10, relX - tipW - 16);
    }
    let top = relY + 14;
    if (top + tipH > rect.height - 8) {
      top = Math.max(8, relY - tipH - 14);
    }
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  };

  container.querySelectorAll('.svg-part').forEach(el => {
    const partKey = el.getAttribute('data-part');
    el.addEventListener('mouseenter', (evt) => {
      const info = tipData[partKey];
      if (!info || !tooltip) return;
      tooltip.innerHTML = `
        <div class="sch-tip-head">
          <span class="sch-tip-title">${info.title}</span>
          <span class="sch-tip-badge">${info.badge}</span>
        </div>
        <div class="sch-tip-body">
          ${info.rows.map(([k, val]) => `<div class="sch-tip-row"><span>${k}</span><strong>${val}</strong></div>`).join('')}
        </div>
      `;
      tooltip.classList.add('visible');
      tooltip.setAttribute('aria-hidden', 'false');
      positionTooltip(evt);
    });
    el.addEventListener('mousemove', (evt) => {
      if (tooltip && tooltip.classList.contains('visible')) {
        positionTooltip(evt);
      }
    });
    el.addEventListener('mouseleave', () => {
      if (tooltip) {
        tooltip.classList.remove('visible');
        tooltip.setAttribute('aria-hidden', 'true');
      }
    });

    if (typeof onSectionFocus === 'function') {
      el.addEventListener('click', () => {
        const target = el.getAttribute('data-focus');
        if (target) onSectionFocus(target);
      });
    }
  });
}
