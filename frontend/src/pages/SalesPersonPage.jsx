import { useEffect, useState } from "react";
import GenericEntityPage from "./GenericEntityPage";
import { api } from "../api/client";

// Sales persons (migration 009): chosen on each sale, printed as "Sold By"
// on the voucher and used by the Sales By Sales Person report. Once a branch
// has an active sales person, every sale there must name one. Blank branch =
// works at every branch. Inactive ones are hidden on the Sale screen but stay
// on their old sales and reports.
export default function SalesPersonPage() {
  const [branches, setBranches] = useState([]);

  useEffect(() => {
    api.listEntity("branches", { pageSize: 1000 }).then((r) => setBranches(r.data)).catch(() => setBranches([]));
  }, []);

  const branchName = (id) => (id ? branches.find((b) => String(b.id) === String(id))?.branchname || id : "All branches");

  return (
    <GenericEntityPage
      entityPath="sales-persons"
      idField="SalesPersonID"
      title="Sales Persons"
      columns={[
        { key: "Name", label: "Name" },
        { key: "PhoneNo", label: "Phone" },
        { key: "BranchID", label: "Branch", format: branchName },
        { key: "Status", label: "Status", format: (v) => (v === "inactive" ? "Inactive" : "Active") },
      ]}
      fields={[
        { key: "Name", label: "Name" },
        { key: "PhoneNo", label: "Phone" },
        { key: "BranchID", label: "Branch (blank = all branches)", type: "select", options: branches.map((b) => ({ value: b.id, label: b.branchname })) },
        {
          key: "Status", label: "Status", type: "select",
          options: [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }],
        },
        { key: "Note", label: "Note" },
      ]}
      deletePermission="DeleteSalesPerson"
    />
  );
}
