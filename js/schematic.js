/**
 * Interactive SVG Schematic Renderer for AHB Flyback Topology
 * Faithfully matches the Asymmetrical Half-Bridge Flyback architecture:
 *  - Vin, S1 (+ body diode + Cds1), S2 (+ body diode + Cds2)
 *  - Lr, Lm, Cr (bottom rail), Transformer N:1 (top-primary dot, bottom-secondary dot)
 *  - Secondary Rectifier D (+ Cd) or SR MOSFET (+ Cd), Co, R / Vo
 */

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
  const cdStr = `${params.rect.cd} pF`;
  const cdReflStr = `(${result.capacitances.cdReflected_pF.toFixed(1)} pF 反射)`;
  const vCrStr = `Avg ${result.voltages.vCrAvg.toFixed(0)}V`;

  container.innerHTML = `
  <svg viewBox="0 0 980 352" class="ahb-svg" role="img" aria-label="AHB Flyback 電路架構圖">
    <!-- Primary / Secondary Isolation Boundary -->
    <line x1="530" y1="28" x2="530" y2="306" stroke="#CBD5E1" stroke-width="1.5" stroke-dasharray="5 5"/>
    <text x="516" y="42" text-anchor="end" class="svg-zone-label">PRIMARY (一次側)</text>
    <text x="544" y="42" text-anchor="start" class="svg-zone-label">SECONDARY (二次側)</text>

    <!-- Input Bus Rails -->
    <g class="svg-clickable" data-focus="sec-spec">
      <line x1="22" y1="54" x2="168" y2="54" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="22" y1="294" x2="168" y2="294" stroke="#0F172A" stroke-width="2.2"/>
      <circle cx="34" cy="54" r="3.2" fill="#0F172A"/>
      <circle cx="34" cy="294" r="3.2" fill="#0F172A"/>
      <text x="34" y="96" text-anchor="middle" class="svg-polarity">+</text>
      <text x="34" y="272" text-anchor="middle" class="svg-polarity">−</text>
      <text x="20" y="160" class="svg-title">Vin</text>
      <text x="20" y="180" class="svg-val-blue">${vinStr}</text>
      <text x="20" y="198" class="svg-micro">fs = ${result.timing.fs_kHz.toFixed(1)}</text>
      <text x="20" y="211" class="svg-micro">kHz</text>
    </g>

    <!-- High-Side Switch S1 + Body Diode + Cds1 -->
    <g class="svg-clickable" data-focus="sec-switches">
      <rect x="104" y="60" width="192" height="98" rx="8" fill="${statusBg(s1Status)}" stroke="${s1Col}" stroke-width="1.2" stroke-opacity="0.65"/>
      <!-- Switch vertical stem -->
      <line x1="168" y1="54" x2="168" y2="87" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="168" y1="87" x2="156" y2="125" stroke="#0F172A" stroke-width="2.4" stroke-linecap="round"/>
      <line x1="168" y1="127" x2="168" y2="170" stroke="#0F172A" stroke-width="2.2"/>
      <circle cx="168" cy="87" r="2.6" fill="#0F172A"/>
      <circle cx="168" cy="127" r="2.6" fill="#0F172A"/>

      <!-- Parallel Body Diode S1 -->
      <line x1="168" y1="75" x2="202" y2="75" stroke="#334155" stroke-width="1.6"/>
      <line x1="168" y1="140" x2="202" y2="140" stroke="#334155" stroke-width="1.6"/>
      <line x1="202" y1="75" x2="202" y2="140" stroke="#334155" stroke-width="1.6"/>
      <polygon points="202,98 193,115 211,115" fill="#334155"/>
      <line x1="193" y1="98" x2="211" y2="98" stroke="#334155" stroke-width="2"/>

      <!-- Parallel Cds1 -->
      <line x1="202" y1="75" x2="234" y2="75" stroke="#334155" stroke-width="1.6"/>
      <line x1="202" y1="140" x2="234" y2="140" stroke="#334155" stroke-width="1.6"/>
      <line x1="234" y1="75" x2="234" y2="103" stroke="#334155" stroke-width="1.6"/>
      <line x1="224" y1="103" x2="244" y2="103" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="224" y1="111" x2="244" y2="111" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="234" y1="111" x2="234" y2="140" stroke="#334155" stroke-width="1.6"/>

      <circle cx="168" cy="75" r="2.5" fill="#0F172A"/>
      <circle cx="168" cy="140" r="2.5" fill="#0F172A"/>
      <circle cx="202" cy="75" r="2.2" fill="#334155"/>
      <circle cx="202" cy="140" r="2.2" fill="#334155"/>

      <text x="148" y="104" text-anchor="end" class="svg-sym">S₁</text>
      <text x="148" y="120" text-anchor="end" class="svg-micro">${swTechBadge}</text>
      <text x="249" y="106" class="svg-sub">Cds1</text>
      <text x="249" y="121" class="svg-val-sm">${cds1Str}</text>
      <rect x="222" y="65" width="58" height="17" rx="4" fill="${s1Col}"/>
      <text x="251" y="77" text-anchor="middle" class="svg-badge">${statusLabel(s1Status)}</text>
    </g>

    <!-- Switch Node Junction -->
    <circle cx="168" cy="170" r="4" fill="#1D4ED8"/>
    <text x="178" y="164" class="svg-micro-blue">Vsw</text>

    <!-- Low-Side Switch S2 + Body Diode + Cds2 -->
    <g class="svg-clickable" data-focus="sec-switches">
      <rect x="104" y="184" width="192" height="98" rx="8" fill="${statusBg(s2Status)}" stroke="${s2Col}" stroke-width="1.2" stroke-opacity="0.65"/>
      <line x1="168" y1="170" x2="168" y2="211" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="168" y1="211" x2="156" y2="249" stroke="#0F172A" stroke-width="2.4" stroke-linecap="round"/>
      <line x1="168" y1="251" x2="168" y2="294" stroke="#0F172A" stroke-width="2.2"/>
      <circle cx="168" cy="211" r="2.6" fill="#0F172A"/>
      <circle cx="168" cy="251" r="2.6" fill="#0F172A"/>

      <!-- Parallel Body Diode S2 -->
      <line x1="168" y1="199" x2="202" y2="199" stroke="#334155" stroke-width="1.6"/>
      <line x1="168" y1="264" x2="202" y2="264" stroke="#334155" stroke-width="1.6"/>
      <line x1="202" y1="199" x2="202" y2="264" stroke="#334155" stroke-width="1.6"/>
      <polygon points="202,222 193,239 211,239" fill="#334155"/>
      <line x1="193" y1="222" x2="211" y2="222" stroke="#334155" stroke-width="2"/>

      <!-- Parallel Cds2 -->
      <line x1="202" y1="199" x2="234" y2="199" stroke="#334155" stroke-width="1.6"/>
      <line x1="202" y1="264" x2="234" y2="264" stroke="#334155" stroke-width="1.6"/>
      <line x1="234" y1="199" x2="234" y2="227" stroke="#334155" stroke-width="1.6"/>
      <line x1="224" y1="227" x2="244" y2="227" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="224" y1="235" x2="244" y2="235" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="234" y1="235" x2="234" y2="264" stroke="#334155" stroke-width="1.6"/>

      <circle cx="168" cy="199" r="2.5" fill="#0F172A"/>
      <circle cx="168" cy="264" r="2.5" fill="#0F172A"/>
      <circle cx="202" cy="199" r="2.2" fill="#334155"/>
      <circle cx="202" cy="264" r="2.2" fill="#334155"/>

      <text x="148" y="228" text-anchor="end" class="svg-sym">S₂</text>
      <text x="148" y="244" text-anchor="end" class="svg-micro">${swTechBadge}</text>
      <text x="249" y="230" class="svg-sub">Cds2</text>
      <text x="249" y="245" class="svg-val-sm">${cds2Str}</text>
      <rect x="222" y="189" width="58" height="17" rx="4" fill="${s2Col}"/>
      <text x="251" y="201" text-anchor="middle" class="svg-badge">${statusLabel(s2Status)}</text>
    </g>

    <!-- Resonant / Leakage Inductor Lr -->
    <g class="svg-clickable" data-focus="sec-tank">
      <line x1="168" y1="170" x2="306" y2="170" stroke="#0F172A" stroke-width="2.2"/>
      <path d="M 306 170 A 9 9 0 0 1 324 170 A 9 9 0 0 1 342 170 A 9 9 0 0 1 360 170 A 9 9 0 0 1 378 170"
            fill="none" stroke="#1D4ED8" stroke-width="2.4"/>
      <line x1="378" y1="170" x2="490" y2="170" stroke="#0F172A" stroke-width="2.2"/>
      <text x="342" y="148" text-anchor="middle" class="svg-sym">Lr</text>
      <text x="342" y="193" text-anchor="middle" class="svg-val-blue">${lrStr}</text>
    </g>

    <!-- Magnetizing Inductor Lm (in parallel with Primary Winding) -->
    <g class="svg-clickable" data-focus="sec-tank">
      <circle cx="490" cy="170" r="3.2" fill="#0F172A"/>
      <circle cx="490" cy="266" r="3.2" fill="#0F172A"/>
      <line x1="490" y1="170" x2="428" y2="170" stroke="#0F172A" stroke-width="1.8"/>
      <line x1="428" y1="170" x2="428" y2="186" stroke="#0F172A" stroke-width="1.8"/>
      <path d="M 428 186 A 8 8 0 0 0 428 202 A 8 8 0 0 0 428 218 A 8 8 0 0 0 428 234 A 8 8 0 0 0 428 250"
            fill="none" stroke="#0F766E" stroke-width="2.2"/>
      <line x1="428" y1="250" x2="428" y2="266" stroke="#0F172A" stroke-width="1.8"/>
      <line x1="428" y1="266" x2="490" y2="266" stroke="#0F172A" stroke-width="1.8"/>
      <text x="410" y="216" text-anchor="end" class="svg-sym">Lm</text>
      <text x="410" y="232" text-anchor="end" class="svg-val-teal">${lmStr}</text>
    </g>

    <!-- Resonant / Blocking Capacitor Cr (Bottom Rail) -->
    <g class="svg-clickable" data-focus="sec-tank">
      <line x1="168" y1="294" x2="342" y2="294" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="342" y1="278" x2="342" y2="310" stroke="#D97706" stroke-width="2.8"/>
      <line x1="353" y1="278" x2="353" y2="310" stroke="#D97706" stroke-width="2.8"/>
      <line x1="353" y1="294" x2="490" y2="294" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="490" y1="266" x2="490" y2="294" stroke="#0F172A" stroke-width="2.2"/>
      <circle cx="168" cy="294" r="3.2" fill="#0F172A"/>
      <text x="348" y="330" text-anchor="middle" class="svg-sym">Cr = <tspan class="svg-val-amber">${crStr}</tspan> <tspan class="svg-sub">(${vCrStr})</tspan></text>
    </g>

    <!-- Transformer N:1 (Opposite Dot Polarity: Primary Top Dot, Secondary Bottom Dot) -->
    <g class="svg-clickable" data-focus="sec-tank">
      <!-- Primary Winding -->
      <line x1="490" y1="170" x2="490" y2="182" stroke="#0F172A" stroke-width="2.2"/>
      <path d="M 490 182 A 9 9 0 0 1 490 200 A 9 9 0 0 1 490 218 A 9 9 0 0 1 490 236 A 9 9 0 0 1 490 254"
            fill="none" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="490" y1="254" x2="490" y2="266" stroke="#0F172A" stroke-width="2.2"/>
      <!-- Primary TOP DOT -->
      <circle cx="473" cy="186" r="3.6" fill="#0F172A"/>

      <!-- Magnetic Core Bars -->
      <line x1="523" y1="174" x2="523" y2="264" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="537" y1="174" x2="537" y2="264" stroke="#0F172A" stroke-width="2.4"/>

      <!-- Secondary Winding -->
      <line x1="570" y1="170" x2="570" y2="182" stroke="#0F172A" stroke-width="2.2"/>
      <path d="M 570 182 A 9 9 0 0 0 570 200 A 9 9 0 0 0 570 218 A 9 9 0 0 0 570 236 A 9 9 0 0 0 570 254"
            fill="none" stroke="#0F172A" stroke-width="2.4"/>
      <line x1="570" y1="254" x2="570" y2="266" stroke="#0F172A" stroke-width="2.2"/>
      <!-- Secondary BOTTOM DOT (Flyback opposite polarity!) -->
      <circle cx="587" cy="250" r="3.6" fill="#0F172A"/>

      <text x="530" y="152" text-anchor="middle" class="svg-title">${nStr}</text>
      <text x="530" y="134" text-anchor="middle" class="svg-sub">Np:${params.Np} / Ns:${params.Ns}</text>
    </g>

    <!-- Secondary Rectifier (Diode + Cd OR SR MOSFET + Cd) -->
    <g class="svg-clickable" data-focus="sec-rect">
      <line x1="570" y1="170" x2="634" y2="170" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="680" y1="170" x2="764" y2="170" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="570" y1="266" x2="862" y2="266" stroke="#0F172A" stroke-width="2.2"/>

      <!-- Parallel Cd across secondary rectifier -->
      <circle cx="614" cy="170" r="2.6" fill="#0F172A"/>
      <circle cx="700" cy="170" r="2.6" fill="#0F172A"/>
      <line x1="614" y1="170" x2="614" y2="124" stroke="#64748B" stroke-width="1.6"/>
      <line x1="700" y1="170" x2="700" y2="124" stroke="#64748B" stroke-width="1.6"/>
      <line x1="614" y1="124" x2="652" y2="124" stroke="#64748B" stroke-width="1.6"/>
      <line x1="652" y1="112" x2="652" y2="136" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="662" y1="112" x2="662" y2="136" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="662" y1="124" x2="700" y2="124" stroke="#64748B" stroke-width="1.6"/>
      <text x="657" y="82" text-anchor="middle" class="svg-sym">Cd = <tspan class="svg-val-blue">${cdStr}</tspan></text>
      <text x="657" y="98" text-anchor="middle" class="svg-micro">${cdReflStr}</text>

      ${isSr ? `
        <!-- SR MOSFET Symbol -->
        <rect x="632" y="152" width="50" height="36" rx="5" fill="#EFF6FF" stroke="#1D4ED8" stroke-width="1.6"/>
        <polygon points="648,160 648,180 666,170" fill="#1D4ED8"/>
        <line x1="666" y1="160" x2="666" y2="180" stroke="#1D4ED8" stroke-width="2.2"/>
        <text x="657" y="206" text-anchor="middle" class="svg-sym">SR MOSFET</text>
        <text x="657" y="220" text-anchor="middle" class="svg-micro">${(params.rect.rdsOn25 * 1000).toFixed(1)} mΩ</text>
      ` : `
        <!-- Diode D Symbol -->
        <polygon points="640,157 640,183 670,170" fill="#0F172A"/>
        <line x1="670" y1="157" x2="670" y2="183" stroke="#0F172A" stroke-width="2.6"/>
        <text x="657" y="203" text-anchor="middle" class="svg-sym">D</text>
        <text x="657" y="218" text-anchor="middle" class="svg-micro">Vf = ${params.rect.vf.toFixed(2)}V</text>
      `}
      <text x="657" y="236" text-anchor="middle" class="svg-micro" fill="${result.timing.secReachedZcs ? '#059669' : '#D97706'}">
        ${result.timing.secReachedZcs ? '● ZCS 關斷' : '▲ 非 ZCS'}
      </text>
    </g>

    <!-- Output Capacitor Co -->
    <g class="svg-clickable" data-focus="sec-tank">
      <circle cx="764" cy="170" r="3.2" fill="#0F172A"/>
      <circle cx="764" cy="266" r="3.2" fill="#0F172A"/>
      <line x1="764" y1="170" x2="764" y2="213" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="748" y1="213" x2="780" y2="213" stroke="#0F172A" stroke-width="2.6"/>
      <line x1="748" y1="223" x2="780" y2="223" stroke="#0F172A" stroke-width="2.6"/>
      <line x1="764" y1="223" x2="764" y2="266" stroke="#0F172A" stroke-width="2.2"/>
      <text x="740" y="218" text-anchor="end" class="svg-sym">Co</text>
      <text x="740" y="234" text-anchor="end" class="svg-val-sm">${coStr}</text>
    </g>

    <!-- Load Resistor R & Output Vo -->
    <g class="svg-clickable" data-focus="sec-spec">
      <line x1="764" y1="170" x2="862" y2="170" stroke="#0F172A" stroke-width="2.2"/>
      <line x1="862" y1="170" x2="862" y2="190" stroke="#0F172A" stroke-width="2.2"/>
      <polyline points="862,190 853,196 871,204 853,212 871,220 853,228 871,236 862,242"
                fill="none" stroke="#0F172A" stroke-width="2.2" stroke-linejoin="round"/>
      <line x1="862" y1="242" x2="862" y2="266" stroke="#0F172A" stroke-width="2.2"/>
      <text x="842" y="221" text-anchor="end" class="svg-sym">R</text>
      <text x="922" y="182" text-anchor="middle" class="svg-polarity">+</text>
      <text x="922" y="206" text-anchor="middle" class="svg-title">Vo</text>
      <text x="922" y="224" text-anchor="middle" class="svg-val-teal">${voStr}</text>
      <text x="922" y="240" text-anchor="middle" class="svg-val-sm">${ioStr}</text>
      <text x="922" y="264" text-anchor="middle" class="svg-polarity">−</text>
    </g>

    <!-- Bottom Dead-Time Quick Annotation Pill -->
    <g class="svg-clickable" data-focus="sec-deadtime">
      <rect x="518" y="292" width="442" height="36" rx="8" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="1"/>
      <text x="739" y="314" text-anchor="middle" class="svg-micro">
        Dead Time: <tspan font-weight="700" fill="#0F172A">td(S2→S1) = ${params.td21_ns} ns</tspan>
        | <tspan font-weight="700" fill="#0F172A">td(S1→S2) = ${params.td12_ns} ns</tspan>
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
