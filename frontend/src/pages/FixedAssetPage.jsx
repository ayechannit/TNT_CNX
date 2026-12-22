import { useEffect, useState } from "react";
import { api } from "../api/client";
import GenericEntityPage from "./GenericEntityPage";

// Fixed Assets (Phase 7): equipment, furniture, etc. Depreciation is
// straight line, booked at each month end automatically. To sell or scrap
// one, fill in the disposal date and what it sold for.
export default function FixedAssetPage() {
  const [branches, setBranches] = useState([]);
  const [money, setMoney] = useState([]);
  const [gl, setGl] = useState([]);
  useEffect(() => {
    api.listEntity("branches", { pageSize: 200 }).then((r) => setBranches(r.data || [])).catch(() => setBranches([]));
    api.listMoneyAccountOptions().then(setMoney).catch(() => setMoney([]));
    api.listGlAccountOptions().then(setGl).catch(() => setGl([]));
  }, []);
  const branchName = (id) => branches.find((b) => String(b.id) === String(id))?.branchname || "";
  const moneyOptions = money.map((a) => ({ value: a.AccountID, label: a.Name }));
  const day = (v) => (v ? String(v).slice(0, 10) : "");
  const amount = (v) => Number(v || 0).toLocaleString();

  return (
    <GenericEntityPage
      entityPath="fixed-assets"
      idField="AssetID"
      title="Fixed Assets"
      columns={[
        { key: "AssetID", label: "No", format: (v) => `FA-${v}` },
        { key: "Name", label: "Asset" },
        { key: "BranchID", label: "Branch", format: (v) => (v ? branchName(v) : "") },
        { key: "PurchaseDate", label: "Bought", format: day },
        { key: "Cost", label: "Cost", format: amount },
        { key: "LifeMonths", label: "Life (months)" },
        { key: "DisposalDate", label: "Disposed", format: day },
      ]}
      fields={[
        { key: "Name", label: "Asset name (e.g. Lens edger)" },
        { key: "BranchID", label: "Branch", type: "select", options: [{ value: "", label: "Whole shop" }, ...branches.map((b) => ({ value: b.id, label: b.branchname }))] },
        { key: "AssetAccountID", label: "Asset account (blank = Fixed Assets)", type: "select",
          options: [{ value: "", label: "Fixed Assets" }, ...gl.filter((a) => a.Type === "ASSET" && a.IsActive).map((a) => ({ value: a.AccountID, label: `${a.Code} ${a.Name}` }))] },
        { key: "PurchaseDate", label: "Purchase date", type: "date" },
        { key: "Cost", label: "Cost", type: "number" },
        { key: "Salvage", label: "Value at the end of its life (often 0)", type: "number" },
        { key: "LifeMonths", label: "Useful life in months (e.g. 60 = 5 years)", type: "number" },
        { key: "PaidFromAccountID", label: "Paid from (blank = still owed to the seller)", type: "select", options: [{ value: "", label: "Not paid yet" }, ...moneyOptions] },
        { key: "DisposalDate", label: "Disposal date (only when sold or scrapped)", type: "date" },
        { key: "DisposalProceeds", label: "Sold for", type: "number" },
        { key: "DisposalAccountID", label: "Money received into", type: "select", options: [{ value: "", label: "Cash (no account)" }, ...moneyOptions] },
        { key: "Note", label: "Note" },
      ]}
      deletePermission="FrmFixedAsset"
    />
  );
}
