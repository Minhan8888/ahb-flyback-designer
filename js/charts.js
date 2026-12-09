/**
 * High-DPI Engineering Canvas Charts for AHB Flyback Designer
 *  - Dead-Time Optimization Curve (td21 vs. Vds1_on & S1 Transition Loss)
 *  - Dead-Time Transition Zoom Waveforms (S2->S1 and S1->S2)
 *  - Steady-State Multi-Channel Oscilloscope Waveforms (with interactive cursor)
 *  - Loss Breakdown Horizontal Ranked Bar Chart
 *  - Multi-Line Efficiency vs. Load Curve (Vin_min, Vin_nom, Vin_max)
 */

const FONT_MONO = "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace";
const FONT_SANS = "'Inter', 'Noto Sans TC', system-ui, sans-serif";

function setupHiDPI(canvas, heightPx) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const rect = canvas.parentElement.getBoundingClientRect();
  const width = Math.max(280, Math.floor(rect.width));
  const height = heightPx;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height };
}

function drawGridLine(ctx, x1, y1, x2, y2, color = '#E2E8F0', dash = []) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

/**
 * 1. Dead-Time Optimization Chart (td21 sweep)
 * Left Y-axis: S1 Turn-on Residual Voltage Vds1_on [V]
 * Right Y-axis: S1 Transition Loss (Turn-on Sw + Dead-Time Body Diode/3Q) [W]
 */
export function drawDeadTimeSweepChart(canvas, sweep, currentTd21Ns, vin) {
  const { ctx, width, height } = setupHiDPI(canvas, 280);
  const pad = { top: 34, right: 62, bottom: 42, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  const items = sweep.items;
  if (!items || items.length < 2) return;

  const xMin = items[0].tdNs;
  const xMax = items[items.length - 1].tdNs;
  const xScale = (td) => pad.left + ((td - xMin) / Math.max(1, xMax - xMin)) * plotW;

  const maxV = Math.max(vin * 1.05, 50);
  const maxP = Math.max(0.25, ...items.map(d => d.pTotalS1Transition)) * 1.18;
  const yV = (v) => pad.top + plotH - (v / maxV) * plotH;
  const yP = (p) => pad.top + plotH - (p / maxP) * plotH;

  // Shaded ZVS Safe Window [tdMin, tdMax]
  if (sweep.tdMin_ns !== null) {
    const zStart = Math.max(xMin, sweep.tdMin_ns);
    const zEnd = sweep.tdMax_ns !== null ? Math.min(xMax, sweep.tdMax_ns) : xMax;
    if (zEnd > zStart) {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.10)';
      ctx.fillRect(xScale(zStart), pad.top, xScale(zEnd) - xScale(zStart), plotH);
      // Shaded red before tdMin (incomplete ZVS)
      ctx.fillStyle = 'rgba(220, 38, 38, 0.05)';
      ctx.fillRect(pad.left, pad.top, xScale(zStart) - pad.left, plotH);
      // Shaded amber after tdMax (ZVS overshoot/re-ringing)
      if (sweep.tdMax_ns !== null && sweep.tdMax_ns < xMax) {
        ctx.fillStyle = 'rgba(217, 119, 6, 0.08)';
        ctx.fillRect(xScale(zEnd), pad.top, pad.left + plotW - xScale(zEnd), plotH);
      }

      // Label inside green window
      const midX = 0.5 * (xScale(zStart) + xScale(zEnd));
      if (xScale(zEnd) - xScale(zStart) > 74) {
        ctx.fillStyle = '#047857';
        ctx.font = `600 11px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.fillText('Full ZVS 安全窗', midX, pad.top + 16);
      }
    }
  } else {
    ctx.fillStyle = 'rgba(220, 38, 38, 0.06)';
    ctx.fillRect(pad.left, pad.top, plotW, plotH);
    ctx.fillStyle = '#B91C1C';
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText('目前工況負向電流不足，無法達成完整 ZVS（建議降 Lm 或調頻）', pad.left + plotW / 2, pad.top + 16);
  }

  // Horizontal grid lines & Left/Right Y ticks
  const yTicks = 5;
  ctx.font = `500 10.5px ${FONT_MONO}`;
  for (let i = 0; i <= yTicks; i++) {
    const frac = i / yTicks;
    const y = pad.top + plotH - frac * plotH;
    drawGridLine(ctx, pad.left, y, pad.left + plotW, y, '#E2E8F0', i === 0 ? [] : [3, 3]);

    // Left axis (V)
    ctx.fillStyle = '#1D4ED8';
    ctx.textAlign = 'right';
    ctx.fillText(`${(frac * maxV).toFixed(0)}`, pad.left - 8, y + 3.5);

    // Right axis (W)
    ctx.fillStyle = '#DC2626';
    ctx.textAlign = 'left';
    ctx.fillText(`${(frac * maxP).toFixed(2)}`, pad.left + plotW + 8, y + 3.5);
  }

  // Vertical X ticks
  const xTickCount = 6;
  ctx.fillStyle = '#475569';
  ctx.textAlign = 'center';
  for (let i = 0; i <= xTickCount; i++) {
    const tdVal = xMin + (i / xTickCount) * (xMax - xMin);
    const x = xScale(tdVal);
    drawGridLine(ctx, x, pad.top, x, pad.top + plotH, '#F1F5F9');
    ctx.fillText(`${Math.round(tdVal)}`, x, pad.top + plotH + 17);
  }

  // Axis Titles
  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.fillStyle = '#334155';
  ctx.textAlign = 'center';
  ctx.fillText('Dead Time td(S2→S1) [ns]', pad.left + plotW / 2, height - 6);

  ctx.save();
  ctx.translate(14, pad.top + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = '#1D4ED8';
  ctx.fillText('殘留導通電壓 Vds1_on [V]', 0, 0);
  ctx.restore();

  ctx.save();
  ctx.translate(width - 12, pad.top + plotH / 2);
  ctx.rotate(Math.PI / 2);
  ctx.fillStyle = '#DC2626';
  ctx.fillText('S1 轉態損耗 (Sw + DT) [W]', 0, 0);
  ctx.restore();

  // Plot curve 1: Vds1_on [V]
  ctx.strokeStyle = '#1D4ED8';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  items.forEach((d, idx) => {
    const x = xScale(d.tdNs);
    const y = yV(d.vDs1On);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Plot curve 2: Total S1 Transition Loss (Sw On + Dead-Time Body Diode) [W]
  ctx.strokeStyle = '#DC2626';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  items.forEach((d, idx) => {
    const x = xScale(d.tdNs);
    const y = yP(d.pTotalS1Transition);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Plot curve 3 (dashed): Dead-time body diode / 3Q loss alone
  ctx.save();
  ctx.strokeStyle = '#D97706';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  items.forEach((d, idx) => {
    const x = xScale(d.tdNs);
    const y = yP(d.pDt1);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.restore();

  // Recommended td21 vertical marker
  if (sweep.tdRec_ns !== null && sweep.tdRec_ns >= xMin && sweep.tdRec_ns <= xMax) {
    const rx = xScale(sweep.tdRec_ns);
    drawGridLine(ctx, rx, pad.top, rx, pad.top + plotH, '#059669', [4, 4]);
    ctx.fillStyle = '#059669';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.fillText(`建議 ${Math.round(sweep.tdRec_ns)}ns`, Math.min(rx + 4, pad.left + plotW - 72), pad.top + plotH - 8);
  }

  // Current user td21 marker
  const cx = xScale(Math.max(xMin, Math.min(xMax, currentTd21Ns)));
  drawGridLine(ctx, cx, pad.top, cx, pad.top + plotH, '#0F172A', []);
  ctx.fillStyle = '#0F172A';
  ctx.beginPath();
  ctx.arc(cx, pad.top + 4, 4, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `700 10.5px ${FONT_MONO}`;
  ctx.textAlign = cx > pad.left + plotW - 85 ? 'right' : 'left';
  ctx.fillText(`目前 ${Math.round(currentTd21Ns)}ns`, cx + (cx > pad.left + plotW - 85 ? -6 : 6), pad.top + 16);

  // Legend top-left
  ctx.font = `600 10.5px ${FONT_SANS}`;
  const legendItems = [
    { color: '#1D4ED8', label: 'Vds1_on (V)' },
    { color: '#DC2626', label: 'S1 總轉態損耗 (W)' },
    { color: '#D97706', label: 'Dead-Time 導通損耗 (W)', dashed: true }
  ];
  let lx = pad.left;
  legendItems.forEach(item => {
    ctx.save();
    ctx.strokeStyle = item.color;
    ctx.lineWidth = 2;
    if (item.dashed) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(lx, 14);
    ctx.lineTo(lx + 16, 14);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = '#334155';
    ctx.textAlign = 'left';
    ctx.fillText(item.label, lx + 20, 17.5);
    lx += ctx.measureText(item.label).width + 36;
  });

  // Border frame
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.strokeRect(pad.left, pad.top, plotW, plotH);
}

/**
 * 2. Expanded-Context Dead-Time Transition Zoom Chart
 *    Left Panel:  td(S2 -> S1) from left of (iLr = iLm) ZCS point through td21 to past S1 turn-on
 *    Right Panel: td(S1 -> S2) with generous pre-S1-OFF and post-S2-ON margins showing Cds_sr current drop
 */
export function drawDeadTimeZoomChart(canvas, result, params, hoverInfo = null) {
  const { ctx, width, height } = setupHiDPI(canvas, 268);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  const vin = result.opPoint.vin;
  const gap = 26;
  const panelW = (width - gap) / 2;

  // Compact top legend strip
  const legendItems = [
    { label: 'Vsw(t)', color: '#1D4ED8', dash: null, fill: false },
    { label: 'iLr(t)', color: '#0D9488', dash: null, fill: false },
    { label: 'iLm(t)', color: '#059669', dash: [4, 3], fill: false },
    { label: '死區 td', color: 'rgba(217, 119, 6, 0.25)', dash: null, fill: true },
    { label: 'iLm − iLr (Cds_sr/二次側)', color: 'rgba(13, 148, 136, 0.18)', dash: null, fill: true }
  ];
  let lx = 14;
  ctx.font = `600 10px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  for (const item of legendItems) {
    if (item.fill) {
      ctx.fillStyle = item.color;
      ctx.fillRect(lx, 7, 14, 9);
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 0.6;
      ctx.strokeRect(lx, 7, 14, 9);
    } else {
      ctx.save();
      ctx.strokeStyle = item.color;
      ctx.lineWidth = 2;
      if (item.dash) ctx.setLineDash(item.dash);
      ctx.beginPath();
      ctx.moveTo(lx, 11.5);
      ctx.lineTo(lx + 15, 11.5);
      ctx.stroke();
      ctx.restore();
    }
    ctx.fillStyle = '#334155';
    ctx.fillText(item.label, lx + 19, 15);
    lx += ctx.measureText(item.label).width + 32;
  }

  const fmtTimeNs = (tNs, spanNs) => {
    if (Math.abs(tNs) < 0.5) return '0ns';
    if (spanNs >= 1400) {
      const us = tNs / 1000;
      return `${us > 0 ? '+' : ''}${us.toFixed(2)}µs`;
    }
    return `${tNs > 0 ? '+' : ''}${Math.round(tNs)}ns`;
  };

  const drawMarker = (x, y0, ph, color, label, level = 0, x0, pw, dash = [4, 3]) => {
    if (x < x0 - 1 || x > x0 + pw + 1) return;
    drawGridLine(ctx, x, y0, x, y0 + ph, color, dash);
    ctx.font = `600 9px ${FONT_MONO}`;
    const tw = ctx.measureText(label).width + 7;
    const tx = Math.min(x0 + pw - tw - 2, Math.max(x0 + 2, x - tw / 2));
    const ty = level === 0 ? y0 + 4 : level === 1 ? y0 + ph - 18 : y0 + 21;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.93)';
    ctx.fillRect(tx, ty, tw, 14);
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.8;
    ctx.strokeRect(tx, ty, tw, 14);
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(label, tx + tw / 2, ty + 10);
  };

  const drawSubPanel = (panelIdx, xOff, title, rightBadge, zoomData, tdNs, isTd21) => {
    const pad = { top: 44, right: 52, bottom: 34, left: 44 };
    const pw = panelW - pad.left - pad.right;
    const ph = height - pad.top - pad.bottom;
    const x0 = xOff + pad.left;
    const y0 = pad.top;

    // Title & right badge
    ctx.fillStyle = '#0F172A';
    ctx.font = `600 10.8px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(title, x0, 35);

    if (rightBadge) {
      ctx.font = `600 9.5px ${FONT_MONO}`;
      ctx.fillStyle = '#0F766E';
      ctx.textAlign = 'right';
      ctx.fillText(rightBadge, x0 + pw, 35);
    }

    const pts = zoomData?.points || [];
    if (pts.length < 2) return;

    const tMinNs = zoomData.tStart * 1e9;
    const tMaxNs = zoomData.tEnd * 1e9;
    const spanNs = Math.max(10, tMaxNs - tMinNs);
    const xScale = (tNs) => x0 + ((tNs - tMinNs) / spanNs) * pw;
    const yV = (v) => y0 + ph - (Math.max(0, Math.min(vin * 1.08, v)) / (vin * 1.08)) * ph;

    // Auto-scale current Y-axis strictly to the visible data range so waveforms fill the height!
    let iMinVal = Infinity;
    let iMaxVal = -Infinity;
    for (const p of pts) {
      if (p.iLr < iMinVal) iMinVal = p.iLr;
      if (p.iLm < iMinVal) iMinVal = p.iLm;
      if (p.iLr > iMaxVal) iMaxVal = p.iLr;
      if (p.iLm > iMaxVal) iMaxVal = p.iLm;
    }
    const iSpanRaw = Math.max(0.08, iMaxVal - iMinVal);
    const iPad = Math.max(0.03, iSpanRaw * 0.24);
    const iBot = iMinVal - iPad;
    const iTop = iMaxVal + iPad;
    const iSpan = Math.max(1e-6, iTop - iBot);
    const yI = (iVal) => y0 + ph - ((iVal - iBot) / iSpan) * ph;

    // Subtle horizontal gridlines (25%, 50%, 75%) & Vin ceiling & 0A line if in range
    for (let g = 1; g <= 3; g++) {
      const gy = y0 + (g / 4) * ph;
      drawGridLine(ctx, x0, gy, x0 + pw, gy, '#F1F5F9', [3, 3]);
    }
    drawGridLine(ctx, x0, yV(vin), x0 + pw, yV(vin), '#DBEAFE', [3, 3]);
    if (iBot < 0 && iTop > 0) {
      drawGridLine(ctx, x0, yI(0), x0 + pw, yI(0), '#CBD5E1', [4, 3]);
    }

    // Shaded active dead-time region [0, tdNs]
    const xTd0 = Math.max(x0, xScale(0));
    const xTd1 = Math.min(x0 + pw, xScale(tdNs));
    if (xTd1 > xTd0) {
      ctx.fillStyle = 'rgba(217, 119, 6, 0.15)';
      ctx.fillRect(xTd0, y0, xTd1 - xTd0, ph);
    }

    // Soft shaded gap where iLm > iLr (shows secondary conduction before ZCS / Cds_sr discharge after S1 OFF)
    ctx.fillStyle = 'rgba(13, 148, 136, 0.16)';
    ctx.beginPath();
    pts.forEach((pt, idx) => {
      const x = xScale(pt.t * 1e9);
      const y = yI(pt.iLm);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    for (let idx = pts.length - 1; idx >= 0; idx--) {
      const pt = pts[idx];
      ctx.lineTo(xScale(pt.t * 1e9), yI(Math.min(pt.iLm, pt.iLr)));
    }
    ctx.closePath();
    ctx.fill();

    // Vsw trace
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    pts.forEach((pt, idx) => {
      const x = xScale(pt.t * 1e9);
      const y = yV(pt.vSw);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // iLm trace (dashed emerald)
    ctx.save();
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.7;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    pts.forEach((pt, idx) => {
      const x = xScale(pt.t * 1e9);
      const y = yI(pt.iLm);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();

    // iLr trace (solid teal)
    ctx.strokeStyle = '#0D9488';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    pts.forEach((pt, idx) => {
      const x = xScale(pt.t * 1e9);
      const y = yI(pt.iLr);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Event markers
    if (isTd21) {
      const xS1On = xScale(tdNs);
      if (zoomData.tZcsRel !== null && zoomData.tZcsRel !== undefined) {
        const xZcs = xScale(zoomData.tZcsRel * 1e9);
        const zcsLevel = Math.abs(xS1On - xZcs) < 105 ? 2 : 0;
        drawMarker(xZcs, y0, ph, '#7C3AED', 'iLr=iLm (ZCS)', zcsLevel, x0, pw, [3, 3]);
      }
      drawMarker(xScale(0), y0, ph, '#475569', 'S2 OFF', 1, x0, pw, [3, 3]);
      drawMarker(xS1On, y0, ph, '#DC2626', `S1 ON (${tdNs}ns)`, 0, x0, pw, [4, 3]);
    } else {
      const xS2On = xScale(tdNs);
      drawMarker(xScale(0), y0, ph, '#475569', 'S1 OFF', 1, x0, pw, [3, 3]);
      if (zoomData.tSrOn !== null && zoomData.tSrOn !== undefined) {
        const srNs = zoomData.tSrOn * 1e9;
        const xSrOn = xScale(srNs);
        drawMarker(xSrOn, y0, ph, '#0F766E', `SR ON (${Math.round(srNs)}ns)`, Math.abs(xSrOn - xS2On) < 95 ? 2 : 0, x0, pw, [2, 2]);
      }
      drawMarker(xS2On, y0, ph, '#DC2626', `S2 ON (${tdNs}ns)`, 0, x0, pw, [4, 3]);
    }

    // Hover crosshair readout (when hovering this subpanel)
    if (hoverInfo && hoverInfo.panel === panelIdx) {
      const frac = Math.max(0, Math.min(1, hoverInfo.frac));
      const tHoverNs = tMinNs + frac * spanNs;
      const hx = xScale(tHoverNs);
      let best = pts[0];
      let bestD = Infinity;
      for (const p of pts) {
        const d = Math.abs(p.t * 1e9 - tHoverNs);
        if (d < bestD) { bestD = d; best = p; }
      }
      drawGridLine(ctx, hx, y0, hx, y0 + ph, '#0F172A', [2, 2]);
      ctx.fillStyle = '#1D4ED8';
      ctx.beginPath(); ctx.arc(hx, yV(best.vSw), 3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#0D9488';
      ctx.beginPath(); ctx.arc(hx, yI(best.iLr), 3, 0, Math.PI * 2); ctx.fill();

      const tipTxt = `t=${fmtTimeNs(best.t * 1e9, spanNs)} | Vsw=${best.vSw.toFixed(0)}V | iLr=${best.iLr.toFixed(2)}A | iLm=${best.iLm.toFixed(2)}A | iSec=${best.iSec.toFixed(2)}A`;
      ctx.font = `600 9.5px ${FONT_MONO}`;
      const tw = ctx.measureText(tipTxt).width + 10;
      const tx = Math.min(x0 + pw - tw - 2, Math.max(x0 + 2, hx - tw / 2));
      const ty = y0 + ph - 36;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fillRect(tx, ty, tw, 17);
      ctx.fillStyle = '#F8FAFC';
      ctx.textAlign = 'left';
      ctx.fillText(tipTxt, tx + 5, ty + 11.5);
    }

    // Left Y ticks (Voltage)
    ctx.font = `500 9.5px ${FONT_MONO}`;
    ctx.fillStyle = '#1D4ED8';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(vin)}V`, x0 - 5, yV(vin) + 3);
    ctx.fillText('0V', x0 - 5, y0 + ph + 3);

    // Right Y ticks (Auto-scaled Current matching exact visible range!)
    const fmtAmp = (val) => `${val > 0.004 ? '+' : ''}${val.toFixed(2)}A`;
    ctx.fillStyle = '#0D9488';
    ctx.textAlign = 'left';
    for (let j = 0; j <= 3; j++) {
      const f = j / 3;
      const val = iTop - f * iSpan;
      const ty = y0 + f * ph + (j === 0 ? 9 : j === 3 ? -1 : 3);
      ctx.fillText(fmtAmp(val), x0 + pw + 4, ty);
    }

    // X ticks
    ctx.fillStyle = '#475569';
    ctx.textAlign = 'center';
    for (let j = 0; j <= 4; j++) {
      const tTick = tMinNs + (j / 4) * spanNs;
      ctx.fillText(fmtTimeNs(tTick, spanNs), xScale(tTick), y0 + ph + 15);
    }

    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0, y0, pw, ph);
  };

  const z21 = result.waveforms?.zoomTd21;
  const z12 = result.waveforms?.zoomTd12;
  const badge21 = z21 ? `Vds1_on=${z21.vDs1On.toFixed(0)}V` : '';
  const badge12 = z12 ? `ΔiLr=-${z12.iLrDrop.toFixed(2)}A` : '';

  drawSubPanel(0, 0, 'td(S2→S1) 放大（左右各延伸 td/2）', badge21, z21, params.td21_ns, true);
  drawSubPanel(1, panelW + gap, 'td(S1→S2) 放大（左右各延伸 td/2）', badge12, z12, params.td12_ns, false);
}

/**
 * 3. Synchronized 5-Channel 2-Cycle Steady-State Oscilloscope Waveforms (0 -> 2*Ts)
 *    CH1: Vsw (Vds2) & Vds1 with S1/S2 & Dead-Time bands
 *    CH2: Primary Current iLr (incl. post-S1-off Cds_sr drop & ringing) & Magnetizing Current iLm
 *    CH3: Secondary Rectifier Current iSec (showing leading-edge step from Cds_sr & ZCS)
 *    CH4: Secondary Rectifier Voltage Vds_sr (showing Lr-Cds_sr' ringing overshoot & SR derated limit)
 *    CH5: Resonant Capacitor Voltage VCr
 */
export function drawSteadyStateWaveforms(canvas, result, hoverFrac = null) {
  const { ctx, width, height } = setupHiDPI(canvas, 680);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  const wf = result.waveforms;
  if (!wf || !wf.t || wf.t.length < 2) return;

  const Ts_s = result.timing.Ts_us * 1e-6;
  const Ts_us = result.timing.Ts_us;
  const totalUs = Ts_us * 2; // 2 complete switching cycles!
  const padL = 64;
  const padR = 54;
  const plotW = width - padL - padR;

  // Build 2-cycle periodic arrays cleanly
  const n1 = wf.t.length;
  const t2c = [];
  const vSw2c = [];
  const vDs12c = [];
  const iLr2c = [];
  const iLm2c = [];
  const iSec2c = [];
  const vDsSr2c = [];
  const vCr2c = [];
  for (let cyc = 0; cyc < 2; cyc++) {
    const startIdx = cyc === 0 ? 0 : 1; // avoid duplicate sample at t = Ts
    const tOff = cyc * Ts_s;
    for (let i = startIdx; i < n1; i++) {
      t2c.push(wf.t[i] + tOff);
      vSw2c.push(wf.vSw[i]);
      vDs12c.push(wf.vDs1[i]);
      iLr2c.push(wf.iLr[i]);
      iLm2c.push(wf.iLm[i]);
      iSec2c.push(wf.iSec[i]);
      vDsSr2c.push(wf.vDsSr ? wf.vDsSr[i] : 0);
      vCr2c.push(wf.vCr[i]);
    }
  }

  const panels = [
    { top: 30,  h: 98,  title: 'CH1: 切換節點電壓 Vsw (Vds2，實線) 與高側 Vds1 (虛線) — 雙週期' },
    { top: 156, h: 106, title: 'CH2: 一次側諧振電流 iLr (實線，含 S1 關斷後 Cds_sr 瞬降與振鈴) 與激磁電流 iLm (虛線)' },
    { top: 290, h: 96,  title: 'CH3: 二次側整流電流 iSec (含 Cds_sr 放電後瞬升步階與 ZCS 檢查)' },
    { top: 414, h: 104, title: 'CH4: 二次側整流電壓 Vds_sr(t)（含 Lr-Cds_sr 振鈴與耐壓降額上限線）' },
    { top: 546, h: 96,  title: 'CH5: 諧振／隔直電容電壓 VCr(t)' }
  ];

  const xScale = (tSec) => padL + ((tSec * 1e6) / totalUs) * plotW;

  const t1 = result.timing.ton1_us;
  const t2 = t1 + result.timing.td12_ns / 1e3;
  const t3 = t2 + result.timing.ton2_us;

  const shadeIntervals = (top, h) => {
    for (let cyc = 0; cyc < 2; cyc++) {
      const off = cyc * Ts_us;
      // S1 ON light blue tint
      ctx.fillStyle = 'rgba(29, 78, 216, 0.035)';
      ctx.fillRect(padL + (off / totalUs) * plotW, top, (t1 / totalUs) * plotW, h);
      // Dead-time bands amber tint
      ctx.fillStyle = 'rgba(217, 119, 6, 0.16)';
      ctx.fillRect(padL + ((off + t1) / totalUs) * plotW, top, Math.max(1.8, ((t2 - t1) / totalUs) * plotW), h);
      ctx.fillRect(padL + ((off + t3) / totalUs) * plotW, top, Math.max(1.8, ((Ts_us - t3) / totalUs) * plotW), h);
    }
    // Crisp cycle divider line at t = Ts
    const midX = padL + 0.5 * plotW;
    drawGridLine(ctx, midX, top, midX, top + h, '#94A3B8', [4, 4]);
  };

  // --- CH1: Vsw & Vds1 ---
  {
    const p = panels[0];
    shadeIntervals(p.top, p.h);
    const vMax = result.opPoint.vin * 1.12;
    const yV = (v) => p.top + p.h - (v / vMax) * p.h;

    for (let j = 1; j <= 3; j++) {
      const y = p.top + (j / 4) * p.h;
      drawGridLine(ctx, padL, y, padL + plotW, y, '#E2E8F0', [3, 3]);
    }

    ctx.save();
    ctx.strokeStyle = '#6366F1';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    t2c.forEach((t, i) => {
      const x = xScale(t);
      const y = yV(vDs12c[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    t2c.forEach((t, i) => {
      const x = xScale(t);
      const y = yV(vSw2c[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Highlight DCM Idle zones (both Cycle 1 & Cycle 2) when tDcm_us > 0.05
    const tDcmUs = result.timing.tDcm_us || 0;
    const tActUs = result.timing.tAct_us || Ts_us;
    if (tDcmUs > 0.05) {
      for (const cycOff of [0, Ts_us]) {
        const xStart = xScale(cycOff + tActUs);
        const xEnd = xScale(cycOff + Ts_us);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.10)';
        ctx.fillRect(xStart, p.top, Math.max(0, xEnd - xStart), p.h);
        if (xEnd - xStart > 44) {
          ctx.font = `600 9px ${FONT_SANS}`;
          ctx.fillStyle = '#B45309';
          ctx.textAlign = 'center';
          ctx.fillText(`DCM 閒置 (${tDcmUs.toFixed(1)}µs)`, (xStart + xEnd) / 2, p.top + p.h * 0.54);
        }
      }
    }

    // Cycle 1 / Cycle 2 subtle markers + S1/S2 labels in Cycle 1
    ctx.font = `600 9.5px ${FONT_SANS}`;
    const midY = p.top + p.h * 0.54;
    const s1Lbl = `S1 (${t1.toFixed(2)}µs)`;
    const s2Lbl = `S2 (${result.timing.ton2_us.toFixed(2)}µs)`;
    const w1Lbl = ctx.measureText(s1Lbl).width + 6;
    const w2Lbl = ctx.measureText(s2Lbl).width + 6;
    const s1Cx = Math.max(padL + w1Lbl / 2 + 4, padL + (0.5 * t1 / totalUs) * plotW);
    const s2Cx = Math.max(s1Cx + (w1Lbl + w2Lbl) / 2 + 6, padL + ((t2 + 0.5 * result.timing.ton2_us) / totalUs) * plotW);
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.fillRect(s1Cx - w1Lbl / 2, midY - 10, w1Lbl, 14);
    if (tDcmUs <= 0.05 || (s2Cx + w2Lbl / 2) < xScale(tActUs) - 2) {
      ctx.fillRect(s2Cx - w2Lbl / 2, midY - 10, w2Lbl, 14);
      ctx.fillStyle = '#0F766E';
      ctx.fillText(s2Lbl, s2Cx, midY);
    }
    ctx.fillStyle = '#1D4ED8';
    ctx.fillText(s1Lbl, s1Cx, midY);

    ctx.font = `600 9.5px ${FONT_MONO}`;
    const cycY = p.top + 27;
    for (const [txt, cx] of [['Cycle 1 (0 → Ts)', padL + plotW * 0.25], ['Cycle 2 (Ts → 2Ts)', padL + plotW * 0.75]]) {
      const tw = ctx.measureText(txt).width + 8;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.fillRect(cx - tw / 2, cycY - 10, tw, 13);
      ctx.fillStyle = '#475569';
      ctx.fillText(txt, cx, cycY);
    }

    ctx.fillStyle = '#0F172A';
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(p.title, padL, p.top - 8);

    ctx.font = `500 10px ${FONT_MONO}`;
    ctx.fillStyle = '#1D4ED8';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(result.opPoint.vin)}V`, padL - 6, yV(result.opPoint.vin) + 3);
    ctx.fillText('0V', padL - 6, p.top + p.h + 2);

    ctx.strokeStyle = '#CBD5E1';
    ctx.strokeRect(padL, p.top, plotW, p.h);
  }

  // --- CH2: iLr & iLm ---
  {
    const p = panels[1];
    shadeIntervals(p.top, p.h);
    const iPeak = Math.max(Math.abs(result.currents.iPriPk), Math.abs(result.currents.iPriMin), Math.abs(result.currents.iLmMax), Math.abs(result.currents.iLmMin), 0.5) * 1.18;
    const yI = (val) => p.top + p.h / 2 - (val / iPeak) * (p.h * 0.45);

    drawGridLine(ctx, padL, p.top + p.h / 2, padL + plotW, p.top + p.h / 2, '#94A3B8', [4, 4]);
    drawGridLine(ctx, padL, p.top + p.h * 0.25, padL + plotW, p.top + p.h * 0.25, '#E2E8F0', [3, 3]);
    drawGridLine(ctx, padL, p.top + p.h * 0.75, padL + plotW, p.top + p.h * 0.75, '#E2E8F0', [3, 3]);

    ctx.save();
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    t2c.forEach((t, i) => {
      const x = xScale(t);
      const y = yI(iLm2c[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    t2c.forEach((t, i) => {
      const x = xScale(t);
      const y = yI(iLr2c[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(p.title, padL, p.top - 8);

    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#059669';
    const dropStr = result.currents.iLrDropAfterS1Off !== undefined ? ` | S1關斷瞬降:-${result.currents.iLrDropAfterS1Off.toFixed(2)}A` : '';
    ctx.fillText(`Im:+${result.currents.iLmMax.toFixed(2)}/${result.currents.iLmMin.toFixed(2)}A${dropStr}`, padL + plotW, p.top - 8);

    ctx.font = `500 10px ${FONT_MONO}`;
    ctx.fillStyle = '#334155';
    ctx.fillText(`+${iPeak.toFixed(1)}A`, padL - 6, p.top + 10);
    ctx.fillText('0A', padL - 6, p.top + p.h / 2 + 3);
    ctx.fillText(`-${iPeak.toFixed(1)}A`, padL - 6, p.top + p.h - 2);

    ctx.strokeStyle = '#CBD5E1';
    ctx.strokeRect(padL, p.top, plotW, p.h);
  }

  // --- CH3: iSec ---
  {
    const p = panels[2];
    shadeIntervals(p.top, p.h);
    const iSecMax = Math.max(result.currents.iSecPk * 1.18, 1.0);
    const ySec = (val) => p.top + p.h - (val / iSecMax) * p.h;

    for (let j = 1; j <= 3; j++) {
      const y = p.top + (j / 4) * p.h;
      drawGridLine(ctx, padL, y, padL + plotW, y, '#E2E8F0', [3, 3]);
    }

    ctx.fillStyle = 'rgba(13, 148, 136, 0.16)';
    ctx.beginPath();
    ctx.moveTo(xScale(t2c[0]), ySec(0));
    t2c.forEach((t, i) => ctx.lineTo(xScale(t), ySec(iSec2c[i])));
    ctx.lineTo(xScale(t2c[t2c.length - 1]), ySec(0));
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#0D9488';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    t2c.forEach((t, i) => {
      const x = xScale(t);
      const y = ySec(iSec2c[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(p.title, padL, p.top - 8);

    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = result.timing.secReachedZcs ? '#059669' : '#D97706';
    const stepStr = result.currents.iSecStepAtSrOn !== undefined ? ` | 導通步階:${result.currents.iSecStepAtSrOn.toFixed(1)}A` : '';
    ctx.fillText(
      `Ipk:${result.currents.iSecPk.toFixed(2)}A | Irms:${result.currents.iSecRms.toFixed(2)}A${stepStr} | ${result.timing.secReachedZcs ? '● ZCS' : '▲ 非 ZCS'}`,
      padL + plotW,
      p.top - 8
    );

    ctx.font = `500 10px ${FONT_MONO}`;
    ctx.fillStyle = '#0D9488';
    ctx.fillText(`${iSecMax.toFixed(1)}A`, padL - 6, p.top + 10);
    ctx.fillText('0A', padL - 6, p.top + p.h + 2);

    ctx.strokeStyle = '#CBD5E1';
    ctx.strokeRect(padL, p.top, plotW, p.h);
  }

  // --- CH4: Vds_sr ---
  {
    const p = panels[3];
    shadeIntervals(p.top, p.h);
    const vAllowed = result.srCheck?.vAllowed || 80;
    const vSrTop = Math.max(result.voltages.vDiodePeakWithRing * 1.15, vAllowed * 1.10, 30);
    const ySr = (val) => p.top + p.h - (Math.max(0, val) / vSrTop) * p.h;

    for (let j = 1; j <= 3; j++) {
      const y = p.top + (j / 4) * p.h;
      drawGridLine(ctx, padL, y, padL + plotW, y, '#E2E8F0', [3, 3]);
    }

    const yLim = ySr(vAllowed);
    drawGridLine(ctx, padL, yLim, padL + plotW, yLim, '#DC2626', [5, 4]);
    const limText = `降額上限 ${vAllowed.toFixed(0)}V (${result.srCheck.deratingPct}% 額定 ${result.srCheck.vRated}V)`;
    ctx.font = `600 9.5px ${FONT_MONO}`;
    const limW = ctx.measureText(limText).width + 8;
    const limY = yLim > p.top + 20 ? yLim - 16 : yLim + 4;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.fillRect(padL + plotW - limW - 4, limY, limW, 13);
    ctx.fillStyle = '#DC2626';
    ctx.textAlign = 'right';
    ctx.fillText(limText, padL + plotW - 8, limY + 10);

    ctx.strokeStyle = '#0F766E';
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    t2c.forEach((t, i) => {
      const x = xScale(t);
      const y = ySr(vDsSr2c[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(p.title, padL, p.top - 8);

    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = result.srCheck.passed ? '#059669' : '#DC2626';
    ctx.fillText(
      `Vpk: ${result.voltages.vDiodePeakWithRing.toFixed(1)}V (+${result.voltages.vDiodeOvershoot.toFixed(1)}V振鈴 @ ${result.srCheck.fRing_MHz.toFixed(1)}MHz)`,
      padL + plotW,
      p.top - 8
    );

    ctx.font = `500 10px ${FONT_MONO}`;
    ctx.fillStyle = '#0F766E';
    ctx.fillText(`${vSrTop.toFixed(0)}V`, padL - 6, p.top + 10);
    ctx.fillText('0V', padL - 6, p.top + p.h + 2);

    ctx.strokeStyle = '#CBD5E1';
    ctx.strokeRect(padL, p.top, plotW, p.h);
  }

  // --- CH5: VCr ---
  {
    const p = panels[4];
    shadeIntervals(p.top, p.h);
    const vCrPad = Math.max(10, result.voltages.vCrRipplePP * 0.28);
    const vCrLo = Math.max(0, result.voltages.vCrMin - vCrPad);
    const vCrHi = result.voltages.vCrMax + vCrPad;
    const yVCr = (val) => p.top + p.h - ((val - vCrLo) / Math.max(1, vCrHi - vCrLo)) * p.h;

    for (let j = 1; j <= 3; j++) {
      const y = p.top + (j / 4) * p.h;
      drawGridLine(ctx, padL, y, padL + plotW, y, '#E2E8F0', [3, 3]);
    }
    drawGridLine(ctx, padL, yVCr(result.voltages.vCrAvg), padL + plotW, yVCr(result.voltages.vCrAvg), '#F59E0B', [4, 4]);

    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    t2c.forEach((t, i) => {
      const x = xScale(t);
      const y = yVCr(vCr2c[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.fillText(p.title, padL, p.top - 8);

    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#B45309';
    ctx.fillText(
      `Avg: ${result.voltages.vCrAvg.toFixed(1)}V | Max: ${result.voltages.vCrMax.toFixed(1)}V | Min: ${result.voltages.vCrMin.toFixed(1)}V (Δ${result.voltages.vCrRipplePP.toFixed(1)}Vpp)`,
      padL + plotW,
      p.top - 8
    );

    ctx.font = `500 10px ${FONT_MONO}`;
    ctx.fillStyle = '#D97706';
    ctx.fillText(`${vCrHi.toFixed(0)}V`, padL - 6, p.top + 10);
    ctx.fillText(`${vCrLo.toFixed(0)}V`, padL - 6, p.top + p.h + 2);

    // X-axis ticks across 0 -> 2*Ts (0, 0.5Ts, Ts, 1.5Ts, 2Ts)
    ctx.fillStyle = '#475569';
    ctx.textAlign = 'center';
    for (let j = 0; j <= 8; j++) {
      const tVal = (j / 8) * totalUs;
      const xTick = padL + (j / 8) * plotW;
      const lbl = j === 4 ? `${tVal.toFixed(2)}µs (Ts)` : j === 8 ? `${tVal.toFixed(2)}µs (2Ts)` : `${tVal.toFixed(2)}µs`;
      ctx.fillText(lbl, xTick, p.top + p.h + 18);
    }

    ctx.strokeStyle = '#CBD5E1';
    ctx.strokeRect(padL, p.top, plotW, p.h);
  }

  // Interactive hover crosshair & live numeric readout bar across 2 full cycles
  if (hoverFrac !== null && hoverFrac >= 0 && hoverFrac <= 1) {
    const cx = padL + hoverFrac * plotW;
    const targetT = (hoverFrac * totalUs) * 1e-6;
    let idx = 0;
    for (let i = 0; i < t2c.length; i++) {
      if (t2c[i] >= targetT) { idx = i; break; }
      idx = i;
    }

    drawGridLine(ctx, cx, panels[0].top, cx, panels[4].top + panels[4].h, '#0F172A', [3, 3]);

    const label = `t=${(t2c[idx] * 1e6).toFixed(2)}µs | Vsw=${vSw2c[idx].toFixed(0)}V | iLr=${iLr2c[idx].toFixed(2)}A | iLm=${iLm2c[idx].toFixed(2)}A | iSec=${iSec2c[idx].toFixed(2)}A | Vds_sr=${vDsSr2c[idx].toFixed(1)}V | VCr=${vCr2c[idx].toFixed(1)}V`;
    ctx.font = `600 10px ${FONT_MONO}`;
    const tw = ctx.measureText(label).width + 14;
    const bx = Math.max(padL, Math.min(padL + plotW - tw, cx - tw / 2));
    ctx.fillStyle = '#0F172A';
    ctx.beginPath();
    ctx.roundRect(bx, 3, tw, 20, 4);
    ctx.fill();
    ctx.fillStyle = '#F8FAFC';
    ctx.textAlign = 'left';
    ctx.fillText(label, bx + 7, 16.5);
  }
}

/**
 * 4. Horizontal Loss Breakdown Chart
 */
export function drawLossBreakdownChart(canvas, losses) {
  const categories = [
    { label: 'S1/S2 開關損耗 (Sw On+Off)', value: losses.pSwTotal, color: '#DC2626' },
    { label: 'S1/S2 導通損耗 (Rds(on))', value: losses.pCondTotal, color: '#1D4ED8' },
    { label: 'Dead-Time 體二極體／第三象限', value: losses.pDtTotal, color: '#D97706' },
    { label: '一次側驅動損耗 (Gate)', value: losses.pGatePri, color: '#6366F1' },
    { label: '二次側整流器 (D / SR)', value: losses.pRectTotal, color: '#0D9488' },
    { label: '變壓器銅損 (Cu AC)', value: losses.pXfrmCu, color: '#0284C7' },
    { label: '變壓器鐵損 (Core Steinmetz)', value: losses.pXfrmCore, color: '#475569' },
    { label: '電容損耗 (Co ESR / S_cr)', value: losses.pCapTotal, color: '#64748B' }
  ];

  const rowH = 30;
  const pad = { top: 16, right: 112, bottom: 16, left: 196 };
  const totalH = pad.top + pad.bottom + categories.length * rowH;
  const { ctx, width, height } = setupHiDPI(canvas, totalH);

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  const barAreaW = Math.max(60, width - pad.left - pad.right);
  const maxVal = Math.max(0.05, ...categories.map(c => c.value));
  const totalLoss = Math.max(1e-6, losses.pLossTotal);

  categories.forEach((cat, idx) => {
    const y = pad.top + idx * rowH;
    const barH = 16;
    const barY = y + (rowH - barH) / 2;
    const bw = Math.max(2, (cat.value / maxVal) * barAreaW);
    const pct = (cat.value / totalLoss) * 100;

    // Label
    ctx.fillStyle = '#334155';
    ctx.font = `500 11.5px ${FONT_SANS}`;
    ctx.textAlign = 'right';
    ctx.fillText(cat.label, pad.left - 12, barY + 12);

    // Track
    ctx.fillStyle = '#F1F5F9';
    ctx.beginPath();
    ctx.roundRect(pad.left, barY, barAreaW, barH, 4);
    ctx.fill();

    // Fill
    ctx.fillStyle = cat.color;
    ctx.beginPath();
    ctx.roundRect(pad.left, barY, bw, barH, 4);
    ctx.fill();

    // Value + %
    ctx.fillStyle = '#0F172A';
    ctx.font = `600 11px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.fillText(`${cat.value.toFixed(2)} W (${pct.toFixed(1)}%)`, pad.left + barAreaW + 10, barY + 12);
  });
}

/**
 * 5. Multi-Line Efficiency vs Load Curve (10% - 100%)
 */
export function drawEfficiencyCurves(canvas, curves) {
  const { ctx, width, height } = setupHiDPI(canvas, 260);
  const pad = { top: 34, right: 34, bottom: 40, left: 54 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  if (!curves || curves.length === 0) return;

  const allEffs = curves.flatMap(c => c.points.map(p => p.efficiency));
  const minEff = Math.max(50, Math.floor((Math.min(...allEffs) - 2) / 2) * 2);
  const maxEff = Math.min(100, Math.ceil((Math.max(...allEffs) + 1) / 2) * 2);

  const maxPct = Math.max(100, ...curves.flatMap(c => c.points.map(p => p.pct)));
  const xScale = (pct) => pad.left + ((pct - 10) / Math.max(90, maxPct - 10)) * plotW;
  const yScale = (eff) => pad.top + plotH - ((eff - minEff) / Math.max(2, maxEff - minEff)) * plotH;

  // Grid
  const ySteps = 5;
  ctx.font = `500 10.5px ${FONT_MONO}`;
  for (let i = 0; i <= ySteps; i++) {
    const val = minEff + (i / ySteps) * (maxEff - minEff);
    const y = yScale(val);
    drawGridLine(ctx, pad.left, y, pad.left + plotW, y, '#E2E8F0', i === 0 ? [] : [3, 3]);
    ctx.fillStyle = '#475569';
    ctx.textAlign = 'right';
    ctx.fillText(`${val.toFixed(1)}%`, pad.left - 8, y + 3.5);
  }

  const xTicks = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  if (maxPct > 100) xTicks.push(maxPct);
  for (const pct of xTicks) {
    const x = xScale(pct);
    const isPeakTick = pct > 100;
    const isRatedDivider = maxPct > 100 && pct === 100;
    drawGridLine(ctx, x, pad.top, x, pad.top + plotH, isRatedDivider ? '#CBD5E1' : '#F1F5F9', isRatedDivider ? [4, 3] : []);
    ctx.fillStyle = isPeakTick ? '#D97706' : '#475569';
    ctx.textAlign = isPeakTick ? 'right' : 'center';
    ctx.fillText(isPeakTick ? `Peak ${pct}%` : `${pct}%`, isPeakTick ? x + 10 : x, pad.top + plotH + 17);
  }

  ctx.font = `600 11px ${FONT_SANS}`;
  ctx.fillStyle = '#334155';
  ctx.textAlign = 'center';
  ctx.fillText(maxPct > 100 ? `負載比例 Load [%]（含 Peak Load ${maxPct}%）` : '負載比例 Load [%]', pad.left + plotW / 2, height - 6);

  const palette = {
    min: '#0D9488',
    nom: '#1D4ED8',
    max: '#D97706'
  };

  // Draw lines
  curves.forEach(curve => {
    const col = palette[curve.key] || '#1D4ED8';
    ctx.strokeStyle = col;
    ctx.lineWidth = curve.key === 'nom' ? 2.5 : 1.8;
    ctx.beginPath();
    curve.points.forEach((pt, idx) => {
      const x = xScale(pt.pct);
      const y = yScale(pt.efficiency);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Points
    curve.points.forEach(pt => {
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(xScale(pt.pct), yScale(pt.efficiency), 3.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
  });

  // Legend
  let lx = pad.left;
  ctx.font = `600 10.5px ${FONT_SANS}`;
  curves.forEach(curve => {
    const col = palette[curve.key] || '#1D4ED8';
    ctx.fillStyle = col;
    ctx.fillRect(lx, 11, 14, 3);
    ctx.fillStyle = '#334155';
    ctx.textAlign = 'left';
    ctx.fillText(curve.label, lx + 19, 16);
    lx += ctx.measureText(curve.label).width + 36;
  });

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.strokeRect(pad.left, pad.top, plotW, plotH);
}
