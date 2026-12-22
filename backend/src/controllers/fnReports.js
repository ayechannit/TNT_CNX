// Reports whose SQL is a report_<key> database function (ported from
// TNT_MDY): the cash & bank reports (migration 012) and the accounting
// reports (migration 013). build(q) checks the filters and returns the
// function's arguments in order; reportsController runs
// SELECT r FROM report_<key>($1, ...) r, each row one jsonb object.
// Generated from MDY's REPORTS entries; edit freely.
const { need, opt, SALES_PARAMS } = require("../lib/reportSql");

const FN_REPORTS = {
  daily_cash_bank: {
    fn: "report_daily_cash_bank",
    label: "Daily Cash / Bank (Opening - In - Out - Closing)",
    category: "Cash & Bank",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Date", header: "Date", type: "date" },
        { field: "Opening", header: "Opening", type: "number" },
        { field: "MoneyIn", header: "In", type: "number" },
        { field: "MoneyOut", header: "Out", type: "number" },
        { field: "Closing", header: "Closing", type: "number" },
      ],
      group: { field: "Account", subtotalColumns: ["MoneyIn", "MoneyOut"], subtotalLabel: "Account total" },
      totals: ["MoneyIn", "MoneyOut"],
    },
    params: [
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
      { name: "accountId", type: "account", required: false },
      { name: "branchId", type: "branch", required: false },
    ],
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "accountId"), opt(q, "branchId")] };
    },
  },
  cash_movement: {
    fn: "report_cash_movement",
    label: "Cash Movement (Every Line)",
    category: "Cash & Bank",
    print: {
      orientation: "landscape",
      columns: [
        { field: "Date", header: "Date", type: "date" },
        { field: "Kind", header: "What" },
        { field: "Voucher", header: "Voucher" },
        { field: "MoneyIn", header: "In", type: "number" },
        { field: "MoneyOut", header: "Out", type: "number" },
        { field: "Balance", header: "Balance", type: "number" },
        { field: "By", header: "By" },
      ],
      group: { field: "Account", subtotalColumns: ["MoneyIn", "MoneyOut"], subtotalLabel: "Account total" },
      totals: ["MoneyIn", "MoneyOut"],
    },
    params: [
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
      { name: "accountId", type: "account", required: false },
      { name: "branchId", type: "branch", required: false },
    ],
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "accountId"), opt(q, "branchId")] };
    },
  },
  cash_transfer: {
    fn: "report_cash_transfer",
    label: "Cash Transfer Report",
    category: "Cash & Bank",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Date", header: "Date", type: "date" },
        { field: "Voucher", header: "No" },
        { field: "FromAccount", header: "From" },
        { field: "ToAccount", header: "To" },
        { field: "Amount", header: "Amount", type: "number" },
        { field: "Note", header: "Note" },
        { field: "By", header: "By" },
      ],
      totals: ["Amount"],
    },
    params: [
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
    ],
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate")] };
    },
  },
  coa_list: {
    fn: "report_coa_list",
    label: "Chart of Accounts",
    category: "Accounting",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Code", header: "Code" },
        { field: "Account", header: "Account" },
        { field: "Type", header: "Type" },
        { field: "CashFlow", header: "Cash Flow" },
        { field: "UsedFor", header: "Used For" },
        { field: "Active", header: "Active" },
      ],
    },
    params: [],
    build() {
      return { values: [] };
    },
  },
  general_ledger: {
    fn: "report_general_ledger",
    label: "General Ledger",
    category: "Accounting",
    print: {
      orientation: "landscape",
      columns: [
        { field: "Date", header: "Date", type: "date" },
        { field: "Description", header: "Description" },
        { field: "Ref", header: "Ref" },
        { field: "Debit", header: "Debit", type: "number" },
        { field: "Credit", header: "Credit", type: "number" },
        { field: "Balance", header: "Balance (Dr +)", type: "number" },
      ],
      group: { field: "Account", subtotalColumns: ["Debit", "Credit"], subtotalLabel: "Account total" },
      totals: ["Debit", "Credit"],
    },
    params: [
      { name: "fromDate", type: "date", required: true },
      { name: "toDate", type: "date", required: true },
      { name: "glAccountId", type: "glaccount", required: false },
      { name: "branchId", type: "branch", required: false, default: "" },
    ],
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "glAccountId"), opt(q, "branchId")] };
    },
  },
  trial_balance: {
    fn: "report_trial_balance",
    label: "Trial Balance",
    category: "Accounting",
    print: {
      orientation: "landscape",
      columns: [
        { field: "Code", header: "Code" },
        { field: "Account", header: "Account" },
        { field: "Type", header: "Type" },
        { field: "Opening", header: "Opening (Dr +)", type: "number" },
        { field: "Debit", header: "Debit", type: "number" },
        { field: "Credit", header: "Credit", type: "number" },
        { field: "ClosingDebit", header: "Closing Dr", type: "number" },
        { field: "ClosingCredit", header: "Closing Cr", type: "number" },
      ],
      totals: ["Debit", "Credit", "ClosingDebit", "ClosingCredit"],
    },
    params: [...SALES_PARAMS.slice(0, 2), { name: "branchId", type: "branch", required: false, default: "" }],
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")] };
    },
  },
  profit_loss: {
    fn: "report_profit_loss",
    label: "Profit & Loss",
    category: "Accounting",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Code", header: "Code" },
        { field: "Account", header: "Account" },
        { field: "Amount", header: "Amount", type: "number" },
      ],
      group: { field: "Section" },
    },
    params: [...SALES_PARAMS.slice(0, 2), { name: "branchId", type: "branch", required: false, default: "" }],
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")] };
    },
  },
  balance_sheet_gl: {
    fn: "report_balance_sheet_gl",
    label: "Balance Sheet (Accounting)",
    category: "Accounting",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Code", header: "Code" },
        { field: "Account", header: "Account" },
        { field: "Amount", header: "Amount", type: "number" },
      ],
      group: { field: "Section" },
    },
    params: [{ name: "asOfDate", type: "date", required: true }, { name: "branchId", type: "branch", required: false, default: "" }],
    build(q) {
      return { values: [need(q, "asOfDate"), opt(q, "branchId")] };
    },
  },
  cash_flow: {
    fn: "report_cash_flow",
    label: "Cash Flow Statement",
    category: "Accounting",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Line", header: "Line" },
        { field: "Amount", header: "Amount", type: "number" },
      ],
      group: { field: "Section" },
    },
    params: [...SALES_PARAMS.slice(0, 2), { name: "branchId", type: "branch", required: false, default: "" }],
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")] };
    },
  },
  journal_list: {
    fn: "report_journal_list",
    label: "Journal List",
    category: "Accounting",
    print: {
      orientation: "landscape",
      columns: [
        { field: "Date", header: "Date", type: "date" },
        { field: "Ref", header: "Ref" },
        { field: "Source", header: "Source" },
        { field: "Account", header: "Account" },
        { field: "Branch", header: "Branch" },
        { field: "Debit", header: "Debit", type: "number" },
        { field: "Credit", header: "Credit", type: "number" },
        { field: "Memo", header: "Memo" },
      ],
      totals: ["Debit", "Credit"],
    },
    params: [...SALES_PARAMS.slice(0, 2), { name: "show", type: "select", options: ["Manual journals", "All entries"], required: true }],
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "show", "Manual journals")] };
    },
  },
  budget_vs_actual: {
    fn: "report_budget_vs_actual",
    label: "Budget vs Actual",
    category: "Accounting",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Month", header: "Month" },
        { field: "Budget", header: "Budget", type: "number" },
        { field: "Actual", header: "Actual", type: "number" },
        { field: "Variance", header: "Variance", type: "number" },
        { field: "Achieved", header: "Achieved" },
      ],
      group: { field: "Account", subtotalColumns: ["Budget", "Actual", "Variance"], subtotalLabel: "Year total" },
    },
    params: [{ name: "year", type: "year", required: true }, { name: "branchId", type: "branch", required: false, default: "" }],
    build(q) {
      return { values: [need(q, "year"), opt(q, "branchId")] };
    },
  },
  fixed_asset_register: {
    fn: "report_fixed_asset_register",
    label: "Fixed Asset Register",
    category: "Accounting",
    print: {
      orientation: "landscape",
      columns: [
        { field: "AssetNo", header: "No." },
        { field: "Asset", header: "Asset" },
        { field: "Branch", header: "Branch" },
        { field: "PurchaseDate", header: "Bought", type: "date" },
        { field: "Cost", header: "Cost", type: "number" },
        { field: "LifeMonths", header: "Life (months)", type: "number" },
        { field: "Depreciation", header: "Depreciation", type: "number" },
        { field: "BookValue", header: "Book Value", type: "number" },
        { field: "Status", header: "Status" },
      ],
      totals: ["Cost", "Depreciation", "BookValue"],
    },
    params: [{ name: "asOfDate", type: "date", required: true }],
    build(q) {
      return { values: [need(q, "asOfDate")] };
    },
  },
  depreciation_schedule: {
    fn: "report_depreciation_schedule",
    label: "Depreciation Schedule",
    category: "Accounting",
    print: {
      orientation: "portrait",
      columns: [
        { field: "MonthEnd", header: "Month End", type: "date" },
        { field: "Amount", header: "Depreciation", type: "number" },
        { field: "Accumulated", header: "Accumulated", type: "number" },
        { field: "BookValue", header: "Book Value", type: "number" },
      ],
      group: { field: "Asset", subtotalColumns: ["Amount"], subtotalLabel: "Asset total" },
      totals: ["Amount"],
    },
    params: SALES_PARAMS.slice(0, 2),
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate")] };
    },
  },
  commercial_tax: {
    fn: "report_commercial_tax",
    label: "VAT (Tax on Sales - Tax on Purchases)",
    category: "Accounting",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Month", header: "Month" },
        { field: "TaxOnSales", header: "Tax on Sales", type: "number" },
        { field: "TaxOnPurchases", header: "Tax on Purchases", type: "number" },
        { field: "NetPayable", header: "Net Payable", type: "number" },
      ],
      totals: ["TaxOnSales", "TaxOnPurchases", "NetPayable"],
    },
    params: [...SALES_PARAMS.slice(0, 2), { name: "branchId", type: "branch", required: false, default: "" }],
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")] };
    },
  },
  income_tax: {
    fn: "report_income_tax",
    label: "Income Tax (Estimate)",
    category: "Accounting",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Item", header: "Item" },
        { field: "Amount", header: "Amount", type: "number" },
      ],
    },
    params: [{ name: "fiscalYear", type: "year", required: true }, { name: "branchId", type: "branch", required: false, default: "" }],
    build(q) {
      return { values: [need(q, "fiscalYear"), opt(q, "branchId")] };
    },
  },
  tax_summary: {
    fn: "report_tax_summary",
    label: "Tax Summary",
    category: "Accounting",
    print: {
      orientation: "portrait",
      columns: [
        { field: "Item", header: "Item" },
        { field: "Amount", header: "Amount", type: "number" },
      ],
      group: { field: "Tax" },
    },
    params: [...SALES_PARAMS.slice(0, 2), { name: "branchId", type: "branch", required: false, default: "" }],
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate"), opt(q, "branchId")] };
    },
  },
  consolidation_pl: {
    fn: "report_consolidation_pl",
    label: "Branch Consolidation (Profit & Loss)",
    category: "Accounting",
    print: { orientation: "landscape" },
    params: SALES_PARAMS.slice(0, 2),
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate")] };
    },
  },
  consolidation_bs: {
    fn: "report_consolidation_bs",
    label: "Branch Consolidation (Balance Sheet)",
    category: "Accounting",
    print: { orientation: "landscape" },
    params: [{ name: "asOfDate", type: "date", required: true }],
    build(q) {
      return { values: [need(q, "asOfDate")] };
    },
  },
  accounting_audit: {
    fn: "report_accounting_audit",
    label: "Accounting Audit",
    category: "Accounting",
    print: {
      orientation: "landscape",
      columns: [
        { field: "When", header: "When" },
        { field: "User", header: "User" },
        { field: "Action", header: "Action" },
        { field: "Record", header: "Record" },
        { field: "Details", header: "Details" },
      ],
    },
    params: SALES_PARAMS.slice(0, 2),
    build(q) {
      return { values: [need(q, "fromDate"), need(q, "toDate")] };
    },
  },
};

module.exports = { FN_REPORTS };
