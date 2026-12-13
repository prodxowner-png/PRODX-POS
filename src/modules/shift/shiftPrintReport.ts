export interface ShiftPrintReportFields {
  reportTitle: string;
  shiftId: string;
  registerId: string;
  cashierName: string;
  openedAt: string;
  closedAt: string;
  cashCount: string;
  cashAmount: string;
  cashPct: string;
  cardCount: string;
  cardAmount: string;
  cardPct: string;
  digitalCount: string;
  digitalAmount: string;
  digitalPct: string;
  totalAmount: string;
  totalCount: string;
}

export const SHIFT_PRINT_DOCUMENT_HTML = `<!DOCTYPE html>
<html>
  <head>
    <title id="report-title">Shift Summary Report</title>
    <style>
      body { font-family: 'Courier New', monospace; font-size: 12px; width: 300px; margin: 0 auto; padding: 12px; color: #000; }
      .center { text-align: center; }
      .bold { font-weight: bold; }
      .line { border-bottom: 1px dashed #000; margin: 8px 0; }
      .row { display: flex; justify-content: space-between; margin: 4px 0; }
      .right { text-align: right; }
    </style>
  </head>
  <body>
    <div class="center bold" style="font-size: 14px;">PRODX RETAIL POS</div>
    <div class="center">SHIFT PAYMENT BREAKDOWN REPORT</div>
    <div class="line"></div>
    <div>Shift ID: <span id="shift-id"></span></div>
    <div>Register: Terminal <span id="register-id"></span></div>
    <div>Cashier: <span id="cashier-name"></span></div>
    <div>Opened: <span id="opened-at"></span></div>
    <div>Closed: <span id="closed-at"></span></div>
    <div class="line"></div>
    <div class="bold">PAYMENT METHOD BREAKDOWN:</div>
    <div class="row">
      <span>1. Cash (<span id="cash-count"></span> txns):</span>
      <span class="bold" id="cash-amount"></span>
    </div>
    <div class="row" style="padding-left: 10px; font-size: 11px; color: #555;">
      <span>Share: <span id="cash-pct"></span></span>
    </div>
    <div class="row" style="margin-top: 6px;">
      <span>2. Card (<span id="card-count"></span> txns):</span>
      <span class="bold" id="card-amount"></span>
    </div>
    <div class="row" style="padding-left: 10px; font-size: 11px; color: #555;">
      <span>Share: <span id="card-pct"></span></span>
    </div>
    <div class="row" style="margin-top: 6px;">
      <span>3. Digital/QR (<span id="digital-count"></span> txns):</span>
      <span class="bold" id="digital-amount"></span>
    </div>
    <div class="row" style="padding-left: 10px; font-size: 11px; color: #555;">
      <span>Share: <span id="digital-pct"></span></span>
    </div>
    <div class="line"></div>
    <div class="row bold" style="font-size: 13px;">
      <span>TOTAL REVENUE:</span>
      <span id="total-amount"></span>
    </div>
    <div class="row">
      <span>Total Orders:</span>
      <span id="total-count"></span>
    </div>
    <div class="line"></div>
    <div class="center" style="font-size: 10px; margin-top: 10px;">
      *** END OF SHIFT SUMMARY REPORT ***
    </div>
  </body>
</html>`;

const FIELD_BINDINGS = [
  ['report-title', 'reportTitle'],
  ['shift-id', 'shiftId'],
  ['register-id', 'registerId'],
  ['cashier-name', 'cashierName'],
  ['opened-at', 'openedAt'],
  ['closed-at', 'closedAt'],
  ['cash-count', 'cashCount'],
  ['cash-amount', 'cashAmount'],
  ['cash-pct', 'cashPct'],
  ['card-count', 'cardCount'],
  ['card-amount', 'cardAmount'],
  ['card-pct', 'cardPct'],
  ['digital-count', 'digitalCount'],
  ['digital-amount', 'digitalAmount'],
  ['digital-pct', 'digitalPct'],
  ['total-amount', 'totalAmount'],
  ['total-count', 'totalCount'],
] as const satisfies ReadonlyArray<readonly [string, keyof ShiftPrintReportFields]>;

export const SHIFT_PRINT_REPORT_FIELD_IDS = FIELD_BINDINGS.map(([id]) => id);

export const applyShiftPrintReportFields = (
  document: Pick<Document, 'getElementById'>,
  fields: ShiftPrintReportFields,
): void => {
  for (const [id, key] of FIELD_BINDINGS) {
    const element = document.getElementById(id);
    if (!element) throw new Error(`Missing shift print report placeholder: ${id}`);
    element.textContent = fields[key];
  }
};
