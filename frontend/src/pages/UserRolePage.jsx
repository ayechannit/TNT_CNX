import { useEffect, useState } from "react";
import { api } from "../api/client";
import SearchableSelect from "../components/SearchableSelect";
import "./StockPage.css";
import "./UserRolePage.css";

const SCREEN_PERMISSIONS = [
  { key: "FrmSale", label: "Sale" },
  { key: "FrmSaleList", label: "Sale List" },
  { key: "FrmSaleReturn", label: "Sale Return" },
  { key: "FrmSaleReturnList", label: "Sale Return List" },
  { key: "FrmPurchase", label: "Purchase" },
  { key: "FrmPurchaseList", label: "Purchase List" },
  { key: "FrmReturn", label: "Return" },
  { key: "FrmReturnList", label: "Return List" },
  { key: "FrmStock", label: "Stock" },
  { key: "FrmStockAdjust", label: "Stock Adjustment" },
  { key: "FrmStockBalance", label: "Stock Balance" },
  { key: "FrmTransfer", label: "Transfer" },
  { key: "FrmTransferList", label: "Transfer List" },
  { key: "FrmExpense", label: "Expense" },
  { key: "FrmCashTransfer", label: "Cash Transfer" },
  { key: "FrmCategory", label: "Category" },
  { key: "FrmSupplier", label: "Supplier" },
  { key: "FrmCustomer", label: "Customer" },
  { key: "FrmSalesPerson", label: "Sales Persons" },
  { key: "FrmBranch", label: "Branch" },
  { key: "FrmExpenseType", label: "Expense Type" },
  { key: "FrmMoneyAccount", label: "Money Accounts" },
  { key: "FrmUser", label: "User Management" },
  { key: "FrmUserRole", label: "User Roles" },
  { key: "FrmReport", label: "Reports" },
  { key: "FrmPromotion", label: "Promotions" },
  { key: "FrmSalesTarget", label: "Sales Targets" },
  { key: "FrmDeletedRecords", label: "Deleted Records" },
  { key: "FrmJournal", label: "Journals" },
  { key: "FrmChartOfAccounts", label: "Chart of Accounts" },
  { key: "FrmFixedAsset", label: "Fixed Assets" },
  { key: "FrmBudget", label: "Budgets" },
  { key: "FrmBankReconciliation", label: "Bank Reconciliation" },
  { key: "FrmOpeningBalance", label: "Opening Balances" },
  { key: "FrmAccountingSettings", label: "Accounting Settings" },
];

const REPORT_PERMISSIONS = [
  { key: "FrmSaleReport", label: "Sale Report" },
  { key: "FrmPurchaseReport", label: "Purchase Report" },
  { key: "FrmStockAdjustReport", label: "Stock Adjustment Report" },
];

// Who may add new customers/suppliers. Create Customer also controls the
// Sale screen's "+ New" customer button.
const CREATE_PERMISSIONS = [
  { key: "CreateCustomer", label: "Create Customer" },
  { key: "CreateSupplier", label: "Create Supplier" },
];

// Every delete is a soft delete; whoever may delete a kind of record may
// also restore it from the Deleted Records screen. (These replace the old
// single "Allow Delete" permission - migration 006 gave its holders the six
// voucher deletes.)
const DELETE_PERMISSIONS = [
  { key: "DeleteSale", label: "Delete Sale" },
  { key: "DeletePurchase", label: "Delete Purchase" },
  { key: "DeleteReturn", label: "Delete Return / Damage" },
  { key: "DeleteSaleReturn", label: "Delete Sale Return" },
  { key: "DeleteTransfer", label: "Delete Transfer" },
  { key: "DeleteExpense", label: "Delete Expense" },
  { key: "DeleteStock", label: "Delete Stock" },
  { key: "DeleteCustomer", label: "Delete / Combine Customer" },
  { key: "DeleteSupplier", label: "Delete Supplier" },
  { key: "DeleteCategory", label: "Delete Category / Stock Group" },
  { key: "DeleteBranch", label: "Delete Branch" },
  { key: "DeleteExpenseType", label: "Delete Expense Type" },
  { key: "DeleteUser", label: "Delete User" },
  { key: "DeleteSalesPerson", label: "Delete Sales Person" },
  { key: "DeleteSalesTarget", label: "Delete Sales Target" },
  { key: "DeletePromotion", label: "Delete Promotion" },
  { key: "DeleteMoneyAccount", label: "Delete Money Account" },
  { key: "DeleteCashTransfer", label: "Delete Cash Transfer" },
];

const OTHER_PERMISSIONS = [
  { key: "EditSale", label: "Edit Sale Voucher" },
  { key: "FrmSaleDebit", label: "Sale Debit" },
  { key: "DisableSaleDate", label: "Disable changing sale date" },
  { key: "dtpSale", label: "Sale date picker enabled" },
  { key: "dtpPurchase", label: "Purchase date picker enabled" },
  { key: "enableUnpaid", label: "Enable unpaid sales" },
];

export default function UserRolePage() {
  const [users, setUsers] = useState([]);
  const [branches, setBranches] = useState([]);
  const [userId, setUserId] = useState("");
  const [checked, setChecked] = useState(new Set());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    api.listEntity("users", { pageSize: 1000 }).then((r) => setUsers(r.data)).catch((e) => setError(e.message));
    api.listEntity("branches", { pageSize: 1000 }).then((r) => setBranches(r.data)).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!userId) {
      setChecked(new Set());
      return;
    }
    setLoading(true);
    setMessage("");
    api
      .getUserRoles(userId)
      .then((formnames) => setChecked(new Set(formnames)))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [userId]);

  function toggle(key) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function save() {
    setError("");
    setMessage("");
    setSaving(true);
    try {
      await api.setUserRoles(userId, Array.from(checked));
      setMessage("Permissions saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function renderGroup(title, items) {
    if (items.length === 0) return null;
    return (
      <div className="role-group" key={title}>
        <h3>{title}</h3>
        <div className="role-grid">
          {items.map((p) => (
            <label key={p.key} className="role-checkbox">
              <input type="checkbox" checked={checked.has(p.key)} onChange={() => toggle(p.key)} />
              {p.label}
            </label>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="user-role-page">
      <div className="role-user-picker">
        <label>User</label>
        <SearchableSelect
          placeholder="Select a user..."
          value={userId}
          onChange={setUserId}
          options={users.map((u) => ({ value: u.UserID, label: `${u.RealName} (${u.UserName})` }))}
          isClearable={false}
        />
      </div>

      {error && <div className="error">{error}</div>}
      {message && <div className="role-success">{message}</div>}

      {userId && loading && <div className="muted">Loading permissions...</div>}

      {userId && !loading && (
        <>
          {renderGroup("Screens", SCREEN_PERMISSIONS)}
          {renderGroup("Reports", REPORT_PERMISSIONS)}
          {renderGroup("Create Permissions", CREATE_PERMISSIONS)}
          {renderGroup("Delete Permissions", DELETE_PERMISSIONS)}
          {renderGroup("Other Permissions", OTHER_PERMISSIONS)}
          {renderGroup("Branch Access", branches.map((b) => ({ key: `B_${b.id}`, label: b.branchname })))}

          <button className="btn-primary role-save" onClick={save} disabled={saving}>
            {saving ? "Saving..." : "Save Permissions"}
          </button>
        </>
      )}
    </div>
  );
}
