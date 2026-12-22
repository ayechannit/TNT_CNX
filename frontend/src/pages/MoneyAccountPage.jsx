import { useEffect, useState } from "react";
import { api } from "../api/client";
import GenericEntityPage from "./GenericEntityPage";

// Money accounts (Package D): each branch's cash drawer (made automatically)
// plus bank / mobile-pay accounts. The opening balance and date are where
// the cash & bank reports start counting.
export default function MoneyAccountPage() {
  const [branches, setBranches] = useState([]);
  useEffect(() => {
    api.listEntity("branches", { pageSize: 200 }).then((r) => setBranches(r.data || [])).catch(() => setBranches([]));
  }, []);
  const branchName = (id) => branches.find((b) => String(b.id) === String(id))?.branchname || "";

  return (
    <GenericEntityPage
      entityPath="money-accounts"
      idField="AccountID"
      title="Money Accounts"
      columns={[
        { key: "Name", label: "Name" },
        { key: "Kind", label: "Type", format: (v) => (v === "CASH" ? "Cash" : "Bank") },
        { key: "BranchID", label: "Branch", format: (v) => (v ? branchName(v) : "All branches") },
        { key: "OpeningBalance", label: "Opening Balance", format: (v) => Number(v || 0).toLocaleString() },
        { key: "OpeningDate", label: "Opening Date", format: (v) => (v ? String(v).slice(0, 10) : "") },
      ]}
      fields={[
        { key: "Name", label: "Name (e.g. Kasikorn Bank, PromptPay)" },
        { key: "Kind", label: "Type", type: "select", options: [{ value: "BANK", label: "Bank / mobile pay" }, { value: "CASH", label: "Cash drawer" }] },
        { key: "BranchID", label: "Branch (blank = all branches)", type: "select",
          options: [{ value: "", label: "All branches" }, ...branches.map((b) => ({ value: b.id, label: b.branchname }))] },
        { key: "OpeningBalance", label: "Opening Balance", type: "number" },
        { key: "OpeningDate", label: "Opening Date (count from this day)", type: "date" },
        { key: "Note", label: "Note" },
      ]}
      deletePermission="DeleteMoneyAccount"
    />
  );
}
