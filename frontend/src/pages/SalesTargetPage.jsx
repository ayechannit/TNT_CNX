import { useEffect, useState } from "react";
import GenericEntityPage from "./GenericEntityPage";
import { api } from "../api/client";

// Sales target per branch for a From-To period (migration 010); compared
// with net sales in the "Sales & Target" report.
const day = (v) => (v ? String(v).slice(0, 10) : "");
const money = (v) => (v === null || v === undefined || v === "" ? "" : Number(v).toLocaleString());

export default function SalesTargetPage() {
  const [branches, setBranches] = useState([]);

  useEffect(() => {
    api.listEntity("branches", { pageSize: 1000 }).then((r) => setBranches(r.data)).catch(() => setBranches([]));
  }, []);

  const branchName = (id) => branches.find((b) => String(b.id) === String(id))?.branchname || id;

  return (
    <GenericEntityPage
      entityPath="sales-targets"
      idField="SalesTargetID"
      title="Sales Targets"
      columns={[
        { key: "BranchID", label: "Branch", format: branchName },
        { key: "FromDate", label: "From", format: day },
        { key: "ToDate", label: "To", format: day },
        { key: "TargetAmount", label: "Target", format: money },
        { key: "Note", label: "Note" },
      ]}
      fields={[
        { key: "BranchID", label: "Branch", type: "select", options: branches.map((b) => ({ value: b.id, label: b.branchname })) },
        { key: "FromDate", label: "From Date", type: "date" },
        { key: "ToDate", label: "To Date", type: "date" },
        { key: "TargetAmount", label: "Target Amount", type: "number" },
        { key: "Note", label: "Note" },
      ]}
      deletePermission="DeleteSalesTarget"
    />
  );
}
