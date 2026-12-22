import GenericEntityPage from "./GenericEntityPage";

// Chart of Accounts (Phase 7). Accounts marked "auto posting" are used by
// the ledger built from the vouchers: they can be renamed or renumbered, not
// deleted. Each money account and expense type has its own account, made
// automatically.
const ACCOUNT_TYPES = [
  { value: "ASSET", label: "Asset" },
  { value: "LIABILITY", label: "Liability" },
  { value: "EQUITY", label: "Equity" },
  { value: "INCOME", label: "Income" },
  { value: "COST_OF_SALES", label: "Cost of sales" },
  { value: "EXPENSE", label: "Expense" },
];
const typeLabel = (v) => ACCOUNT_TYPES.find((t) => t.value === v)?.label || v || "";

export default function ChartOfAccountsPage() {
  return (
    <GenericEntityPage
      entityPath="gl-accounts"
      idField="AccountID"
      title="Chart of Accounts"
      columns={[
        { key: "Code", label: "Code" },
        { key: "Name", label: "Account" },
        { key: "Type", label: "Type", format: typeLabel },
        { key: "SystemKey", label: "Auto posting", format: (v) => (v ? "Yes" : "") },
        { key: "IsActive", label: "Active", format: (v) => (v === false ? "No" : "Yes") },
      ]}
      fields={[
        { key: "Code", label: "Code (e.g. 6100)" },
        { key: "Name", label: "Account name" },
        { key: "Type", label: "Type", type: "select", options: ACCOUNT_TYPES },
        { key: "CashFlow", label: "Cash flow section (when money moves against this account)", type: "select",
          options: [{ value: "", label: "Operating" }, { value: "INVESTING", label: "Investing" }, { value: "FINANCING", label: "Financing" }] },
        { key: "IsActive", label: "Active", type: "select", options: [{ value: true, label: "Yes" }, { value: false, label: "No" }] },
        { key: "Note", label: "Note" },
      ]}
      deletePermission="FrmChartOfAccounts"
    />
  );
}
