import GenericEntityPage from "./GenericEntityPage";

// Stock groups (migration 009): the level above Category - e.g. Optical
// Frame, Lens, Accessories. Each category is put in a group on the Category
// screen.
export default function StockGroupPage() {
  return (
    <GenericEntityPage
      entityPath="stock-groups"
      idField="GroupID"
      title="Stock Groups"
      columns={[
        { key: "GroupName", label: "Group" },
        { key: "SortOrder", label: "Order" },
      ]}
      fields={[
        { key: "GroupName", label: "Group Name" },
        { key: "SortOrder", label: "Order in lists and reports", type: "number" },
      ]}
      deletePermission="DeleteCategory"
    />
  );
}
