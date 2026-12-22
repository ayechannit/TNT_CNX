import { useEffect, useState } from "react";
import GenericEntityPage from "./GenericEntityPage";
import { api } from "../api/client";

// Each category sits in a stock group (migration 009), e.g. Optical Frame
// or Lens; groups are set up on the Stock Group screen.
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
      ]}
      fields={[
        { key: "CategoryName", label: "Category Name" },
        { key: "GroupID", label: "Stock Group", type: "select", options: groups.map((g) => ({ value: g.GroupID, label: g.GroupName })) },
      ]}
      deletePermission="DeleteCategory"
    />
  );
}
