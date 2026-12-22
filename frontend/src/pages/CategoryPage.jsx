import { useEffect, useState } from "react";
import GenericEntityPage from "./GenericEntityPage";
import { api } from "../api/client";

// Each category sits in a stock group (migration 009), e.g. Optical Frame
// or Lens; groups are set up on the Stock Group screen.
// A test fee is either the shop's own income or paid on to the doctor in
// full; the Test Fees Report totals the two apart.
const TEST_FEE_TYPES = [
  { value: "SHOP", label: "Shop" },
  { value: "REFUND", label: "Refund to doctor" },
];

export default function CategoryPage() {
  const [groups, setGroups] = useState([]);

  useEffect(() => {
    api.listEntity("stock-groups", { pageSize: 1000 }).then((r) => setGroups(r.data)).catch(() => setGroups([]));
  }, []);

  const groupName = (id) => (id ? groups.find((g) => String(g.GroupID) === String(id))?.GroupName || "" : "");

  return (
    <GenericEntityPage
      entityPath="categories"
      idField="CategoryID"
      title="Categories"
      columns={[
        { key: "CategoryName", label: "Name" },
        { key: "GroupID", label: "Group", format: groupName },
        { key: "TestFeeType", label: "Test Fee", format: (v) => TEST_FEE_TYPES.find((t) => t.value === v)?.label || "" },
      ]}
      fields={[
        { key: "CategoryName", label: "Category Name" },
        { key: "GroupID", label: "Stock Group", type: "select", options: groups.map((g) => ({ value: g.GroupID, label: g.GroupName })) },
        { key: "TestFeeType", label: "Test Fee (blank = not a test fee)", type: "select", options: TEST_FEE_TYPES },
      ]}
      deletePermission="DeleteCategory"
    />
  );
}
