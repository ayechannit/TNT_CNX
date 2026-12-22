import GenericEntityPage from "./GenericEntityPage";
import { api } from "../api/client";

// Same name (case/spaces ignored) or same phone as another supplier.
const supplierDuplicates = {
  title: "Possible duplicate supplier",
  find: async (form, editingId) =>
    (await api.findSupplierDuplicates({ name: form.SupplierName, phone: form.PhoneNo, excludeId: editingId })).matches,
  describe: (m) => [m.SupplierName, m.PhoneNo].filter(Boolean).join(" · "),
};

export default function SupplierPage() {
  return (
    <GenericEntityPage
      entityPath="suppliers"
      idField="SupplierID"
      title="Suppliers"
      columns={[
        { key: "SupplierName", label: "Name" },
        { key: "PhoneNo", label: "Phone" },
        { key: "LeftOver", label: "Leftover" },
      ]}
      fields={[
        { key: "SupplierName", label: "Supplier Name" },
        { key: "PhoneNo", label: "Phone No" },
        { key: "LeftOver", label: "Leftover", type: "number" },
        { key: "UniqueCode", label: "Unique Code" },
      ]}
      deletePermission="DeleteSupplier"
      createPermission="CreateSupplier"
      duplicateCheck={supplierDuplicates}
    />
  );
}
