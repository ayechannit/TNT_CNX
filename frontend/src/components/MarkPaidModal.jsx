import { useState } from "react";
import AccountSelect from "./AccountSelect";
import MessageBox from "./MessageBox";

// "Mark as paid" for an unpaid sale or purchase: asks which account the
// money went into / came out of (Package D), then confirms.
export default function MarkPaidModal({ voucher, branchId, moneyIn, onConfirm, onCancel }) {
  const [accountId, setAccountId] = useState("");
  return (
    <MessageBox
      title="Mark as paid"
      message={`Mark ${voucher} as fully paid?`}
      onClose={onCancel}
      buttons={[
        { label: "Mark Paid", primary: true, onClick: () => onConfirm(accountId) },
        { label: "Cancel", onClick: onCancel },
      ]}
    >
      <label style={{ display: "block", margin: "0 0 4px" }}>{moneyIn ? "Money received into" : "Paid from"}</label>
      <AccountSelect value={accountId} onChange={setAccountId} branchId={branchId} className="reports-select" />
    </MessageBox>
  );
}
