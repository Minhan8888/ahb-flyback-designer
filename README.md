# AHB Flyback 電源設計與驗證工具 (Asymmetrical Half-Bridge Flyback Designer)

一套純前端、免伺服器的 **不對稱半橋返馳式轉換器（AHB Flyback）** 雙頁面線上工程設計程式。所有計算均於瀏覽器本地即時完成，不上傳任何設計參數。

🌐 **線上直接使用（GitHub Pages）**：https://minhan8888.github.io/ahb-flyback-designer/

---

## 雙頁面工程工作流程

### 頁面 1｜規格最佳化設計（Spec → 最佳零件參數）
- 支援 **單組固定輸出** 與 **多組輸出（USB-PD 3.0 / 3.1 EPR / PPS）**，以及 **變頻諧振 ZVS 控制** 與 **固定頻率 PWM 控制**
- 不預先限定 $D_{\max}$ 或 $L_r/L_m$：可直接設定 **SR MOSFET 耐壓與降額比例**，以及 **$C_{ds1}$、$C_{ds2}$、$C_{ds\_sr}$** 電容參數
- 內建多參數自由搜尋最佳化引擎（可選 **最高效率**、**ZVS 寬裕度** 或 **體積／高頻** 目標），自動於 $V_{in,\min} / V_{in,\text{nom}} / V_{in,\max}$ 驗證下搜尋最佳化 $N (N_p:N_s)$、$L_m$、$L_r$、$C_r$、$C_o$ 與 $t_{d21}/t_{d12}$
- 同時產出 **理論最佳值** 與 **建議商用標準值（E12 / 標準電容）**，並可一鍵帶入頁面 2 進行實料驗證

### 頁面 2｜實選零件輸入、主要電壓／電流與雙週期波形（0 → 2 Ts）
- 考量實際備料時零件數值不一定剛好符合理論值，可獨立重新輸入手邊實際料號之 $N_p / N_s / N$、$L_m$、$L_r$、$C_r$、$C_o$、Si MOSFET / GaN HEMT（$R_{ds(\text{on})}, C_{ds1}, C_{ds2}, Q_g, t_f, V_{SD}, Q_{rr}$）、二次側 SR MOSFET / Diode（耐壓、$C_{ds\_sr} / C_d, R_{ds(\text{on})} / V_f$）與 Dead Time，並於欄位旁即時標示與頁面 1 建議值之差異
- **對稱式變壓器架構圖與即時零件浮動數值**：滑鼠移近線路圖中任一零件（$V_{in}, S_1, S_2, L_r, L_m, T_1, C_r, \text{SR/Diode}, C_o, V_o$）即浮動顯示該零件的即時計算值
- **5 通道完整雙週期同步波形（`0 → 2 Ts`）與額外死區轉態放大圖**：
  - CH1: $V_{sw} / V_{ds1}$、CH2: $i_{Lr} / i_{Lm}$、CH3: $i_{\text{sec}}$、CH4: $V_{ds\_sr}$ 與耐壓降額線、CH5: $V_{Cr}$
  - 額外獨立放大 **$t_d(S_2\to S_1)$（由 $i_{Lr}=i_{Lm}$ 左側至 $S_1$ 導通後）** 與 **$t_d(S_1\to S_2)$（$S_1$ 關斷前至 $S_2$ 導通後）**，皆支援滑鼠游標精準讀值
- **耦合 5 狀態暫態求解（$S_1$ 關斷後 $C_{ds\_sr}$ 放電模型）**：精確求解 $S_1$ 關斷後 $V_{sw}$ 下降期間 $C_{ds\_sr}/N^2$ 放電造成的 **$i_{Lr}$ 瞬間驟降 $\Delta i_{Lr}$**、**二次側導通瞬間步階電流 $i_{\text{sec,step}}$**、以及 $L_r$–$C_{ds\_sr}$ 寄生振鈴過衝與損耗
- 完整保留 **ZVS 邊界與 Dead Time 優化**（計入 $C_{ds1}+C_{ds2}+C_{ds\_sr}/N^2$）、**損耗拆解與 10%–100% 效率曲線**、**實選零件應力對照表** 與 **JSON / CSV / 列印報告匯出**

---

## 本機驗證測試

```bash
node tests/verify-physics.mjs
```
