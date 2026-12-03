# AHB Flyback 電源設計與驗證工具 (Asymmetrical Half-Bridge Flyback Designer)

一套純前端、免伺服器的 **不對稱半橋返馳式轉換器（AHB Flyback）** 雙頁面線上工程設計程式。所有計算均於瀏覽器本地即時完成，不上傳任何設計參數。

🌐 **線上直接使用（GitHub Pages）**：https://minhan8888.github.io/ahb-flyback-designer/

---

## 雙頁面工程工作流程

### 頁面 1｜規格最佳化設計（Spec → 最佳零件參數）
- 支援 **單組固定輸出** 與 **多組輸出（USB-PD 3.0 / 3.1 EPR / PPS）**，以及 **變頻諧振 ZVS 控制** 與 **固定頻率 PWM 控制**
- 內建多參數搜尋最佳化引擎（可選 **最高效率**、**ZVS 寬裕度** 或 **體積／高頻** 目標），自動於 $V_{in,\text{nom}}$ 與 $V_{in,\max}$ 驗證下搜尋最佳化 $N (N_p:N_s)$、$L_m$、$L_r$、$C_r$、$C_o$ 與 $t_{d21}/t_{d12}$
- 同時產出 **理論最佳值** 與 **建議商用標準值（E12 / 標準電容）**，並可一鍵帶入頁面 2 進行實料驗證

### 頁面 2｜實選零件輸入、主要電壓／電流與一週期波形
- 考量實際備料時零件數值不一定剛好符合理論值，可獨立重新輸入手邊實際料號之 $N_p / N_s / N$、$L_m$、$L_r$、$C_r$、$C_o$、Si MOSFET / GaN HEMT（$R_{ds(\text{on})}, C_{ds}, Q_g, t_f, V_{SD}, Q_{rr}$）、二次側 Diode / SR（$C_d, V_f / R_{ds(\text{on})}$）與 Dead Time，並於欄位旁即時標示與頁面 1 建議值之差異
- **4 通道完整一週期同步波形**（CH1: $V_{sw} / V_{ds1}$、CH2: $i_{Lr} / i_{Lm}$、CH3: $i_{\text{sec}}$、CH4: $V_{Cr}$），支援滑鼠游標任意時刻精準讀值
- **主要節點電壓與支路電流總覽表**：完整列出 $V_{sw,\max}, V_{ds1,\text{on}}, V_{ds2,\text{on}}, V_{Cr,\text{avg/max/min}}, V_{D,\max}, \Delta V_o$ 與 $I_{Lr,\text{rms/pk}}, I_{Lm,\text{max/min}}, I_{S1/S2,\text{rms}}, I_{\text{sec,rms/pk}}, I_{Co,\text{rms}}$
- 完整保留 **ZVS 邊界與 Dead Time 優化**（計入 $C_{ds1}+C_{ds2}+C_{\text{stray}}+C_d/N^2$）、**損耗拆解與 10%–100% 效率曲線**、**實選零件應力對照表** 與 **JSON / CSV / 列印報告匯出**

---

## 本機驗證測試

```bash
node tests/verify-physics.mjs
```
