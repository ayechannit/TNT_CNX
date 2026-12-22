const { createCrudRouter } = require("../lib/genericCrud");

// Stock groups (migration 009): the level above Category, e.g. Optical
// Frame, Lens, Accessories. Managed by whoever manages categories.
module.exports = createCrudRouter({
  table: '"StockGroup"',
  idColumn: "GroupID",
  columns: ["GroupName", "SortOrder"],
  searchColumns: ["GroupName"],
  defaultSort: "SortOrder",
  auditColumns: { createUser: "CreateUser", createDate: "CreateDate", updateUser: "UpdateUser", updateDate: "UpdateDate" },
  softDelete: true,
  deletePermission: "DeleteCategory",
  blankAs: { SortOrder: 0 },
  validate: (b) => (String(b.GroupName ?? "").trim() === "" ? "Enter the group name." : null),
});
