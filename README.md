# AHB Flyback 電源設計與損耗分析工具 (Asymmetrical Half-Bridge Flyback Designer)

一套純前端、免伺服器的 **不對稱半橋返馳式轉換器（AHB Flyback）** 線上工程設計程式。所有計算均於使用者瀏覽器本地端即時完成，不上傳任何設計參數。

🌐 **線上直接使用（GitHub Pages）**：https://minhan8888.github.io/ahb-flyback-designer/

---

## 核心功能

1. **從規格自動設計零件參數 (Auto-Synthesis)**
   - 支援 **單組固定輸出** 與 **多組輸出（USB-PD 3.0 / 3.1 EPR / PPS）**
   - 支援 **變頻諧振半週期 ZVS 控制（類似 XDPS2201 / TEA2017）** 與 **固定頻率 PWM 控制**
   - 自動合成變壓器匝比 $N$（含 $N_p / N_s$ 匝數與氣隙估算）、激磁電感 $L_m$、諧振／漏感 $L_r$、諧振電容 $C_r$、輸出電容 $C_o$ 與最佳建議死區時間 $t_{d21} / t_{d12}$
2. **ZVS 邊界與 Dead Time 深度優化**
   - 精確計入 $C_{ds1}$、$C_{ds2}$、繞組雜散電容與 **二次側整流寄生電容反射值 $C_d / N^2$**
   - 以精細 RK2 數值積分求解死區轉態，自動標示安全 ZVS 區間 $[t_{d,\min}, t_{d,\max}]$、過短硬開關與過長反彈失鎖風險
   - 提供全輸入電壓 × 全負載 ZVS 邊界矩陣與即時工程診斷建議
3. **Si MOSFET / GaN HEMT 與 Diode / SR MOSFET 模型切換**
   - 內建多種 600V–650V GaN HEMT 與 Si SuperJunction MOSFET 模板（含溫度係數、$C_{o(\text{tr})}/C_{o(\text{er})}$、$Q_g$、$t_f$、第三象限／體二極體壓降 $V_{SD}$、$Q_{rr}$）
   - 二次側支援 **二極體（含 $C_d, V_f, Q_{rr}$）** 與 **同步整流 SR MOSFET（含 $R_{ds(\text{on})}, C_d, Q_g$）** 切換
4. **穩態關鍵波形、完整損耗拆解與效率曲線**
   - 3×3 週期穩態牛頓法精確求解單週期同步波形（$V_{sw}, i_{Lr}, i_{Lm}, i_{\text{sec}}, V_{Cr}$），支援滑鼠游標讀值
   - 完整拆解開關損耗、導通損耗、Dead-Time 體二極體／第三象限損耗、驅動損耗、二次側整流損耗、變壓器銅損與 Steinmetz 鐵損、電容 ESR 損耗
   - 支援 JSON 設定檔存取、CSV 零件規格書匯出與瀏覽器列印報告

---

## 本機驗證測試

```bash
node tests/verify-physics.mjs
```
