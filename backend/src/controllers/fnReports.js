// Reports whose SQL is a report_<key> database function (ported from
// TNT_MDY): the cash & bank reports (migration 012) and the accounting
// reports (migration 014). build(q) checks the filters and returns the
// function's arguments in order; reportsController runs
// SELECT r FROM report_<key>($1, ...) r, each row one jsonb object.
// Generated from MDY's REPORTS entries; edit freely.
const { need, opt } = require("../lib/reportSql");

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
};

module.exports = { FN_REPORTS };
