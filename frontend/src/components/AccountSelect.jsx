import { useEffect, useState } from "react";
import { api } from "../api/client";

// "Account" picker (Package D): where money is paid into or out of.
// Blank = the branch's cash drawer (the server treats it that way), so the
// default needs no choice at all. Lists bank / mobile-pay accounts plus the
// cash account of the given branch.
let cached = null;
function loadAccounts() {
  if (!cached) cached = api.listMoneyAccountOptions().catch(() => { cached = null; return []; });
  return cached;
}

export default function AccountSelect({ value, onChange, branchId, className, disabled }) {
  const [accounts, setAccounts] = useState([]);
  useEffect(() => { loadAccounts().then(setAccounts); }, []);

  const banks = accounts.filter((a) => a.Kind === "BANK" && (!a.BranchID || !branchId || String(a.BranchID) === String(branchId)));
  const cashOfBranch = accounts.filter((a) => a.Kind === "CASH" && branchId && String(a.BranchID) === String(branchId));
  const known = [...cashOfBranch, ...banks].some((a) => String(a.AccountID) === String(value));
  const other = !known && value ? accounts.find((a) => String(a.AccountID) === String(value)) : null;

  return (
    <select className={className || "summary-input"} value={value ?? ""} disabled={disabled}
      onChange={(e) => onChange(e.target.value ? Number(e.target.value) : "")}>
      <option value="">Cash drawer</option>
      {banks.map((a) => <option key={a.AccountID} value={a.AccountID}>{a.Name}</option>)}
      {other && <option value={other.AccountID}>{other.Name}</option>}
    </select>
  );
}
