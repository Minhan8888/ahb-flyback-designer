/**
 * Publication-Grade Symmetrical SVG Schematic Renderer for AHB Flyback Topology
 *
 * Features:
 *  - Precision symmetric grid layout around primary half-bridge midline (y = 184)
 *  - Proper IEEE N-Channel MOSFET symbols for S1, S2, and Secondary SR MOSFET
 *  - Parallel Cds1, Cds2, and Cds_sr (or Cd in Diode mode) cleanly labeled with live values
 *  - Transformer N:1 centered on isolation boundary with opposite Flyback polarity dots
 *  - Click-to-focus interactivity on every circuit block
 */

function renderVerticalMosfet(cx, cy) {
  // Vertical N-MOSFET centered at (cx, cy), top lead at cy-30, bottom lead at cy+30
  // Gate on left, channel bar at cx-8, drain top, source bottom
  return `
    <!-- Gate lead & insulated gate bar -->
    <line x1="${cx - 26}" y1="${cy + 10}" x2="${cx - 14}" y2="${cy + 10}" stroke="#0F172A" stroke-width="1.8"/>
    <line x1="${cx - 14}" y1="${cy - 14}" x2="${cx - 14}" y2="${cy + 14}" stroke="#0F172A" stroke-width="2.2"/>
    <!-- 3-segment enhancement channel bar -->
    <line x1="${cx - 9}" y1="${cy - 16}" x2="${cx - 9}" y2="${cy - 8}" stroke="#0F172A" stroke-width="2.2"/>
    <line x1="${cx - 9}" y1="${cy - 4}"  x2="${cx - 9}" y2="${cy + 4}" stroke="#0F172A" stroke-width="2.2"/>
    <line x1="${cx - 9}" y1="${cy + 8}"  x2="${cx - 9}" y2="${cy + 16}" stroke="#0F172A" stroke-width="2.2"/>
    <!-- Drain lead (top) -->
    <line x1="${cx}" y1="${cy - 30}" x2="${cx}" y2="${cy - 12}" stroke="#0F172A" stroke-width="2.0"/>
    <line x1="${cx - 9}" y1="${cy - 12}" x2="${cx}" y2="${cy - 12}" stroke="#0F172A" stroke-width="2.0"/>
    <!-- Body/substrate arrow & source tie -->
    <line x1="${cx - 9}" y1="${cy}" x2="${cx}" y2="${cy}" stroke="#0F172A" stroke-width="1.8"/>
    <polygon points="${cx - 9},${cy} ${cx - 3},${cy - 3.5} ${cx - 3},${cy + 3.5}" fill="#0F172A"/>
    <line x1="${cx}" y1="${cy}" x2="${cx}" y2="${cy + 30}" stroke="#0F172A" stroke-width="2.0"/>
    <!-- Source lead -->
    <line x1="${cx - 9}" y1="${cy + 12}" x2="${cx}" y2="${cy + 12}" stroke="#0F172A" stroke-width="2.0"/>
    <circle cx="${cx}" cy="${cy + 12}" r="2.0" fill="#0F172A"/>
  `;
}

function renderHorizontalSrMosfet(cx, cy) {
  // Horizontal N-MOSFET on upper secondary rail (y = cy), left lead at cx-30, right lead at cx+30
  // Source on LEFT, Drain on RIGHT so intrinsic body diode conducts left -> right into +Vo!
  // Gate lead cleanly below at cy + 24
  return `
    <!-- Left (Source) & Right (Drain) rail leads -->
    <line x1="${cx - 32}" y1="${cy}" x2="${cx - 12}" y2="${cy}" stroke="#0F172A" stroke-width="2.2"/>
    <line x1="${cx + 12}" y1="${cy}" x2="${cx + 32}" y2="${cy}" stroke="#0F172A" stroke-width="2.2"/>
    <!-- Vertical risers down to MOSFET channel -->
    <line x1="${cx - 12}" y1="${cy}" x2="${cx - 12}" y2="${cy + 11}" stroke="#0F172A" stroke-width="2.0"/>
    <line x1="${cx}"      y1="${cy}" x2="${cx}"      y2="${cy + 11}" stroke="#0F172A" stroke-width="1.8"/>
    <line x1="${cx - 12}" y1="${cy}" x2="${cx}"      y2="${cy}"      stroke="#0F172A" stroke-width="2.0"/>
    <circle cx="${cx - 12}" cy="${cy}" r="2.1" fill="#0F172A"/>
    <line x1="${cx + 12}" y1="${cy}" x2="${cx + 12}" y2="${cy + 11}" stroke="#0F172A" stroke-width="2.0"/>
    <!-- Body arrow pointing down into N-channel -->
    <polygon points="${cx},${cy + 11} ${cx - 3.5},${cy + 5} ${cx + 3.5},${cy + 5}" fill="#0F172A"/>
    <!-- 3-segment horizontal channel bar -->
    <line x1="${cx - 16}" y1="${cy + 11}" x2="${cx - 8}"  y2="${cy + 11}" stroke="#1D4ED8" stroke-width="2.2"/>
    <line x1="${cx - 4}"  y1="${cy + 11}" x2="${cx + 4}"  y2="${cy + 11}" stroke="#1D4ED8" stroke-width="2.2"/>
    <line x1="${cx + 8}"  y1="${cy + 11}" x2="${cx + 16}" y2="${cy + 11}" stroke="#1D4ED8" stroke-width="2.2"/>
    <!-- Insulated Gate bar & Gate drive pin -->
    <line x1="${cx - 14}" y1="${cy + 16}" x2="${cx + 14}" y2="${cy + 16}" stroke="#1D4ED8" stroke-width="2.2"/>
    <line x1="${cx - 10}" y1="${cy + 16}" x2="${cx - 10}" y2="${cy + 27}" stroke="#1D4ED8" stroke-width="1.8"/>
    <circle cx="${cx - 10}" cy="${cy + 27}" r="2.2" fill="#1D4ED8"/>
    <text x="${cx - 4}" y="${cy + 30}" class="svg-micro-blue">G_sr</text>
    <!-- Small internal body diode above channel (left -> right) -->
    <line x1="${cx - 22}" y1="${cy}" x2="${cx - 22}" y2="${cy - 14}" stroke="#475569" stroke-width="1.3"/>
    <line x1="${cx + 22}" y1="${cy}" x2="${cx + 22}" y2="${cy - 14}" stroke="#475569" stroke-width="1.3"/>
    <line x1="${cx - 22}" y1="${cy - 14}" x2="${cx + 22}" y2="${cy - 14}" stroke="#475569" stroke-width="1.3"/>
    <polygon points="${cx - 4},${cy - 19} ${cx - 4},${cy - 9} ${cx + 5},${cy - 14}" fill="#475569"/>
    <line x1="${cx + 5}" y1="${cy - 19}" x2="${cx + 5}" y2="${cy - 9}" stroke="#475569" stroke-width="1.7"/>
    <circle cx="${cx - 22}" cy="${cy}" r="2.0" fill="#475569"/>
    <circle cx="${cx + 22}" cy="${cy}" r="2.0" fill="#475569"/>
  `;
}

export function renderAhbSchematic(container, params, result, onSectionFocus) {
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

  const swTechBadge = params.sw1.tech === 'gan' ? 'GaN' : 'Si MOS';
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
  const cdReflStr = `${secCapName}/N² = ${result.capacitances.cdReflected_pF.toFixed(1)} pF`;
  const vCrStr = `Avg ${result.voltages.vCrAvg.toFixed(0)}V`;

  const srOk = result.srCheck?.passed ?? true;
  const srVStr = `Vpk ${result.voltages.vDiodePeakWithRing.toFixed(0)}V / ${result.srCheck?.vRated || params.rect.vMax}V`;

  container.innerHTML = `
  <svg viewBox="0 0 1000 368" class="ahb-svg" role="img" aria-label="AHB Flyback 對稱電路架構圖">
    <!-- Subtle Isolation Boundary centered at x = 540 -->
    <line x1="540" y1="22" x2="540" y2="352" stroke="#CBD5E1" stroke-width="1.4" stroke-dasharray="5 5"/>
    <text x="526" y="36" text-anchor="end" class="svg-zone-label">PRIMARY (一次側)</text>
    <text x="554" y="36" text-anchor="start" class="svg-zone-label">SECONDARY (二次側)</text>

    <!-- ================= INPUT BUS (Symmetric y=58..310, midline y=184) ================= -->
    <g class="svg-clickable" data-focus="sec-spec">
      <line x1="24" y1="58"  x2="188" y2="58"  stroke="#0F172A" stroke-width="2.2"/>
      <line x1="24" y1="310" x2="188" y2="310" stroke="#0F172A" stroke-width="2.2"/>
      <circle cx="36" cy="58"  r="3.4" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>
      <circle cx="36" cy="310" r="3.4" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>
      <text x="36" y="96"  text-anchor="middle" class="svg-polarity">+</text>
      <text x="36" y="286" text-anchor="middle" class="svg-polarity">−</text>
      <text x="48" y="166" text-anchor="middle" class="svg-title">Vin</text>
      <text x="48" y="186" text-anchor="middle" class="svg-val-blue">${vinStr}</text>
      <text x="48" y="204" text-anchor="middle" class="svg-micro">${result.timing.fs_kHz.toFixed(1)} kHz</text>
      <text x="48" y="218" text-anchor="middle" class="svg-micro">D ${(result.timing.D * 100).toFixed(1)}%</text>
    </g>

    <!-- ================= HIGH-SIDE MOSFET S1 (Centered at y = 121) ================= -->
    <g class="svg-clickable" data-focus="sec-switches">
      <rect x="96" y="68" width="212" height="106" rx="8" fill="${statusBg(s1Status)}" stroke="${s1Col}" stroke-width="1.2" stroke-opacity="0.68"/>
      <!-- Vertical connections to bus & switch node -->
      <line x1="188" y1="58"  x2="188" y2="91"  stroke="#0F172A" stroke-width="2.2"/>
      <line x1="188" y1="151" x2="188" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      ${renderVerticalMosfet(188, 121)}

      <!-- Parallel Body Diode S1 -->
      <circle cx="188" cy="84"  r="2.4" fill="#0F172A"/>
      <circle cx="188" cy="158" r="2.4" fill="#0F172A"/>
      <line x1="188" y1="84"  x2="254" y2="84"  stroke="#475569" stroke-width="1.5"/>
      <line x1="188" y1="158" x2="254" y2="158" stroke="#475569" stroke-width="1.5"/>
      <line x1="220" y1="84"  x2="220" y2="158" stroke="#475569" stroke-width="1.5"/>
      <circle cx="220" cy="84"  r="2.1" fill="#475569"/>
      <circle cx="220" cy="158" r="2.1" fill="#475569"/>
      <polygon points="220,113 212,129 228,129" fill="#475569"/>
      <line x1="212" y1="113" x2="228" y2="113" stroke="#475569" stroke-width="2"/>

      <!-- Parallel Cds1 -->
      <line x1="254" y1="84"  x2="254" y2="116" stroke="#475569" stroke-width="1.5"/>
      <line x1="244" y1="116" x2="264" y2="116" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="244" y1="125" x2="264" y2="125" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="254" y1="125" x2="254" y2="158" stroke="#475569" stroke-width="1.5"/>

      <!-- Labels S1 -->
      <text x="150" y="114" text-anchor="end" class="svg-sym">S₁</text>
      <text x="150" y="129" text-anchor="end" class="svg-micro">${swTechBadge}</text>
      <text x="268" y="116" class="svg-sub">Cds1</text>
      <text x="268" y="131" class="svg-val-sm">${cds1Str}</text>
      <rect x="242" y="73" width="58" height="17" rx="4" fill="${s1Col}"/>
      <text x="271" y="85" text-anchor="middle" class="svg-badge">${statusLabel(s1Status)}</text>
    </g>

    <!-- Switch Node Junction (Exact vertical midpoint y = 184) -->
    <circle cx="188" cy="184" r="4" fill="#1D4ED8"/>
    <text x="200" y="180" class="svg-micro-blue">Vsw</text>

    <!-- ================= LOW-SIDE MOSFET S2 (Mirrored at y = 247) ================= -->
    <g class="svg-clickable" data-focus="sec-switches">
      <rect x="96" y="194" width="212" height="106" rx="8" fill="${statusBg(s2Status)}" stroke="${s2Col}" stroke-width="1.2" stroke-opacity="0.68"/>
      <line x1="188" y1="184" x2="188" y2="217" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="188" y1="277" x2="188" y2="310" stroke="#0F172A" stroke-width="2.2"/>
      ${renderVerticalMosfet(188, 247)}

      <!-- Parallel Body Diode S2 -->
      <circle cx="188" cy="210" r="2.4" fill="#0F172A"/>
      <circle cx="188" cy="284" r="2.4" fill="#0F172A"/>
      <line x1="188" y1="210" x2="254" y2="210" stroke="#475569" stroke-width="1.5"/>
      <line x1="188" y1="284" x2="254" y2="284" stroke="#475569" stroke-width="1.5"/>
      <line x1="220" y1="210" x2="220" y2="284" stroke="#475569" stroke-width="1.5"/>
      <circle cx="220" cy="210" r="2.1" fill="#475569"/>
      <circle cx="220" cy="284" r="2.1" fill="#475569"/>
      <polygon points="220,239 212,255 228,255" fill="#475569"/>
      <line x1="212" y1="239" x2="228" y2="239" stroke="#475569" stroke-width="2"/>

      <!-- Parallel Cds2 -->
      <line x1="254" y1="210" x2="254" y2="242" stroke="#475569" stroke-width="1.5"/>
      <line x1="244" y1="242" x2="264" y2="242" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="244" y1="251" x2="264" y2="251" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="254" y1="251" x2="254" y2="284" stroke="#475569" stroke-width="1.5"/>

      <!-- Labels S2 -->
      <text x="150" y="240" text-anchor="end" class="svg-sym">S₂</text>
      <text x="150" y="255" text-anchor="end" class="svg-micro">${swTechBadge}</text>
      <text x="268" y="242" class="svg-sub">Cds2</text>
      <text x="268" y="257" class="svg-val-sm">${cds2Str}</text>
      <rect x="242" y="199" width="58" height="17" rx="4" fill="${s2Col}"/>
      <text x="271" y="211" text-anchor="middle" class="svg-badge">${statusLabel(s2Status)}</text>
    </g>

    <!-- ================= SERIES RESONANT / LEAKAGE INDUCTOR Lr ================= -->
    <g class="svg-clickable" data-focus="sec-tank">
      <line x1="188" y1="184" x2="324" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      <path d="M 324 184 A 9 9 0 0 1 342 184 A 9 9 0 0 1 360 184 A 9 9 0 0 1 378 184 A 9 9 0 0 1 396 184"
            fill="none" stroke="#1D4ED8" stroke-width="2.4"/>
      <line x1="396" y1="184" x2="500" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      <text x="360" y="160" text-anchor="middle" class="svg-sym">Lr</text>
      <text x="360" y="206" text-anchor="middle" class="svg-val-blue">${lrStr}</text>
    </g>

    <!-- ================= MAGNETIZING INDUCTOR Lm (Parallel with Primary) ================= -->
    <g class="svg-clickable" data-focus="sec-tank">
      <circle cx="500" cy="184" r="3.2" fill="#0F172A"/>
      <circle cx="500" cy="284" r="3.2" fill="#0F172A"/>
      <line x1="500" y1="184" x2="438" y2="184" stroke="#0F172A" stroke-width="1.8"/>
      <line x1="438" y1="184" x2="438" y2="202" stroke="#0F172A" stroke-width="1.8"/>
      <path d="M 438 202 A 8 8 0 0 0 438 218 A 8 8 0 0 0 438 234 A 8 8 0 0 0 438 250 A 8 8 0 0 0 438 266"
            fill="none" stroke="#0F766E" stroke-width="2.2"/>
      <line x1="438" y1="266" x2="438" y2="284" stroke="#0F172A" stroke-width="1.8"/>
      <line x1="438" y1="284" x2="500" y2="284" stroke="#0F172A" stroke-width="1.8"/>
      <text x="418" y="232" text-anchor="end" class="svg-sym">Lm</text>
      <text x="418" y="248" text-anchor="end" class="svg-val-teal">${lmStr}</text>
    </g>

    <!-- ================= RESONANT / BLOCKING CAPACITOR Cr (Centered under Lr) ================= -->
    <g class="svg-clickable" data-focus="sec-tank">
      <circle cx="188" cy="310" r="3.2" fill="#0F172A"/>
      <line x1="188" y1="310" x2="354" y2="310" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="354" y1="294" x2="354" y2="326" stroke="#D97706" stroke-width="2.8"/>
      <line x1="366" y1="294" x2="366" y2="326" stroke="#D97706" stroke-width="2.8"/>
      <line x1="366" y1="310" x2="500" y2="310" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="500" y1="284" x2="500" y2="310" stroke="#0F172A" stroke-width="2.2"/>
      <text x="360" y="348" text-anchor="middle" class="svg-sym">Cr = <tspan class="svg-val-amber">${crStr}</tspan> <tspan class="svg-sub">(${vCrStr})</tspan></text>
    </g>

    <!-- ================= SYMMETRIC TRANSFORMER N:1 (Centered at x = 540, y = 184..284) ================= -->
    <g class="svg-clickable" data-focus="sec-tank">
      <!-- Primary Winding (x = 500) -->
      <line x1="500" y1="184" x2="500" y2="198" stroke="#0F172A" stroke-width="2.2"/>
      <path d="M 500 198 A 9 9 0 0 1 500 216 A 9 9 0 0 1 500 234 A 9 9 0 0 1 500 252 A 9 9 0 0 1 500 270"
            fill="none" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="500" y1="270" x2="500" y2="284" stroke="#0F172A" stroke-width="2.2"/>
      <!-- Primary TOP Polarity Dot -->
      <circle cx="484" cy="200" r="3.6" fill="#0F172A"/>

      <!-- Magnetic Core Bars (Symmetric around x = 540) -->
      <line x1="533" y1="188" x2="533" y2="280" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="547" y1="188" x2="547" y2="280" stroke="#0F172A" stroke-width="2.4"/>

      <!-- Secondary Winding (x = 580) -->
      <line x1="580" y1="184" x2="580" y2="198" stroke="#0F172A" stroke-width="2.2"/>
      <path d="M 580 198 A 9 9 0 0 0 580 216 A 9 9 0 0 0 580 234 A 9 9 0 0 0 580 252 A 9 9 0 0 0 580 270"
            fill="none" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="580" y1="270" x2="580" y2="284" stroke="#0F172A" stroke-width="2.2"/>
      <!-- Secondary BOTTOM Polarity Dot (Flyback) -->
      <circle cx="596" cy="268" r="3.6" fill="#0F172A"/>

      <text x="540" y="164" text-anchor="middle" class="svg-title">${nStr}</text>
      <text x="540" y="146" text-anchor="middle" class="svg-sub">Np:${params.Np} / Ns:${params.Ns}</text>
    </g>

    <!-- ================= SECONDARY RECTIFIER (SR MOSFET + Cds_sr OR Diode + Cd) ================= -->
    <g class="svg-clickable" data-focus="sec-rect">
      <line x1="580" y1="184" x2="658" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="722" y1="184" x2="808" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="580" y1="284" x2="886" y2="284" stroke="#0F172A" stroke-width="2.2"/>

      <!-- Parallel Cds_sr (or Cd) cleanly centered above rectifier -->
      <circle cx="640" cy="184" r="2.6" fill="#0F172A"/>
      <circle cx="740" cy="184" r="2.6" fill="#0F172A"/>
      <line x1="640" y1="184" x2="640" y2="122" stroke="#64748B" stroke-width="1.6"/>
      <line x1="740" y1="184" x2="740" y2="122" stroke="#64748B" stroke-width="1.6"/>
      <line x1="640" y1="122" x2="684" y2="122" stroke="#64748B" stroke-width="1.6"/>
      <line x1="684" y1="109" x2="684" y2="135" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="696" y1="109" x2="696" y2="135" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="696" y1="122" x2="740" y2="122" stroke="#64748B" stroke-width="1.6"/>

      <text x="690" y="76" text-anchor="middle" class="svg-sym">${secCapName} = <tspan class="svg-val-blue">${secCapStr}</tspan></text>
      <text x="690" y="92" text-anchor="middle" class="svg-micro">(${cdReflStr})</text>

      ${isSr ? `
        ${renderHorizontalSrMosfet(690, 184)}
        <text x="690" y="232" text-anchor="middle" class="svg-sym">SR MOSFET</text>
        <text x="690" y="246" text-anchor="middle" class="svg-micro">${(params.rect.rdsOn25 * 1000).toFixed(1)} mΩ · ${result.timing.secReachedZcs ? 'ZCS' : '非 ZCS'}</text>
      ` : `
        <line x1="658" y1="184" x2="674" y2="184" stroke="#0F172A" stroke-width="2.2"/>
        <line x1="706" y1="184" x2="722" y2="184" stroke="#0F172A" stroke-width="2.2"/>
        <polygon points="674,171 674,197 704,184" fill="#0F172A"/>
        <line x1="704" y1="171" x2="704" y2="197" stroke="#0F172A" stroke-width="2.6"/>
        <text x="690" y="220" text-anchor="middle" class="svg-sym">Diode D</text>
        <text x="690" y="235" text-anchor="middle" class="svg-micro">Vf = ${params.rect.vf.toFixed(2)}V · ${result.timing.secReachedZcs ? 'ZCS' : '非 ZCS'}</text>
      `}

      <!-- Live SR Voltage Rating Check Pill -->
      <rect x="628" y="253" width="124" height="18" rx="4" fill="${srOk ? '#ECFDF5' : '#FEF2F2'}" stroke="${srOk ? '#059669' : '#DC2626'}" stroke-width="1"/>
      <text x="690" y="265.5" text-anchor="middle" class="svg-micro" fill="${srOk ? '#065F46' : '#991B1B'}" font-weight="700">${srVStr}</text>
    </g>

    <!-- ================= OUTPUT CAPACITOR Co (x = 808) ================= -->
    <g class="svg-clickable" data-focus="sec-tank">
      <circle cx="808" cy="184" r="3.2" fill="#0F172A"/>
      <circle cx="808" cy="284" r="3.2" fill="#0F172A"/>
      <line x1="808" y1="184" x2="808" y2="228" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="792" y1="228" x2="824" y2="228" stroke="#0F172A" stroke-width="2.6"/>
      <line x1="792" y1="238" x2="824" y2="238" stroke="#0F172A" stroke-width="2.6"/>
      <line x1="808" y1="238" x2="808" y2="284" stroke="#0F172A" stroke-width="2.2"/>
      <text x="786" y="232" text-anchor="end" class="svg-sym">Co</text>
      <text x="786" y="247" text-anchor="end" class="svg-val-sm">${coStr}</text>
    </g>

    <!-- ================= LOAD RESISTOR R & OUTPUT Vo (x = 886) ================= -->
    <g class="svg-clickable" data-focus="sec-spec">
      <line x1="808" y1="184" x2="886" y2="184" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="886" y1="184" x2="886" y2="206" stroke="#0F172A" stroke-width="2.2"/>
      <polyline points="886,206 877,212 895,220 877,228 895,236 877,244 895,252 886,258"
                fill="none" stroke="#0F172A" stroke-width="2.2" stroke-linejoin="round"/>
      <line x1="886" y1="258" x2="886" y2="284" stroke="#0F172A" stroke-width="2.2"/>
      <text x="866" y="238" text-anchor="end" class="svg-sym">R</text>

      <!-- Output terminals + Vo - -->
      <line x1="886" y1="184" x2="914" y2="184" stroke="#0F172A" stroke-width="2.0"/>
      <line x1="886" y1="284" x2="914" y2="284" stroke="#0F172A" stroke-width="2.0"/>
      <circle cx="916" cy="184" r="3.2" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>
      <circle cx="916" cy="284" r="3.2" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>

      <text x="954" y="196" text-anchor="middle" class="svg-polarity">+</text>
      <text x="954" y="224" text-anchor="middle" class="svg-title">Vo</text>
      <text x="954" y="242" text-anchor="middle" class="svg-val-teal">${voStr}</text>
      <text x="954" y="257" text-anchor="middle" class="svg-val-sm">${ioStr}</text>
      <text x="954" y="284" text-anchor="middle" class="svg-polarity">−</text>
    </g>

    <!-- ================= BOTTOM DEAD-TIME & CAPACITANCE BAR ================= -->
    <g class="svg-clickable" data-focus="sec-deadtime">
      <rect x="558" y="316" width="420" height="36" rx="8" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1"/>
      <text x="768" y="338" text-anchor="middle" class="svg-micro">
        Dead Time: <tspan font-weight="700" fill="#0F172A">td21 = ${params.td21_ns} ns</tspan>
        | <tspan font-weight="700" fill="#0F172A">td12 = ${params.td12_ns} ns</tspan>
        | <tspan font-weight="700" fill="#1D4ED8">Ceq = ${result.capacitances.cTotal_pF.toFixed(1)} pF</tspan>
      </text>
    </g>
  </svg>`;

  if (typeof onSectionFocus === 'function') {
    container.querySelectorAll('.svg-clickable').forEach(el => {
      el.addEventListener('click', () => {
        const target = el.getAttribute('data-focus');
        if (target) onSectionFocus(target);
      });
    });
  }
}
