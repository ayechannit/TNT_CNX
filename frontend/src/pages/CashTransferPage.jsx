import { useEffect, useState } from "react";
import { api } from "../api/client";
import GenericEntityPage from "./GenericEntityPage";

// Cash transfers (Package D): money moved between two accounts, e.g. the
// day's cash from a shop's drawer into the bank.
export default function CashTransferPage() {
  const [accounts, setAccounts] = useState([]);
  useEffect(() => { api.listMoneyAccountOptions().then(setAccounts).catch(() => setAccounts([])); }, []);
  const name = (id) => accounts.find((a) => String(a.AccountID) === String(id))?.Name || "";
  const options = accounts.map((a) => ({ value: a.AccountID, label: a.Name }));

  return (
    <GenericEntityPage
      entityPath="cash-transfers"
      idField="MoneyTransferID"
      title="Cash Transfers"
      columns={[
        { key: "TransferDate", label: "Date", format: (v) => (v ? String(v).slice(0, 10) : "") },
        { key: "MoneyTransferID", label: "No", format: (v) => `CT-${v}` },
        { key: "FromAccountID", label: "From", format: (v) => name(v) },
        { key: "ToAccountID", label: "To", format: (v) => name(v) },
        { key: "Amount", label: "Amount", format: (v) => Number(v || 0).toLocaleString() },
        { key: "Note", label: "Note" },
      ]}
      fields={[
        { key: "TransferDate", label: "Date", type: "date" },
        { key: "FromAccountID", label: "From account", type: "select", options },
        { key: "ToAccountID", label: "To account", type: "select", options },
        { key: "Amount", label: "Amount", type: "number" },
        { key: "Note", label: "Note" },
      ]}
      deletePermission="DeleteCashTransfer"
    />
  );
}
