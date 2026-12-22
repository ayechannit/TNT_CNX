const { createCrudRouter } = require("../lib/genericCrud");

module.exports = createCrudRouter({
  table: '"CategoryMaster"',
  idColumn: "CategoryID",
  // GroupID: the stock group above this category (migration 009), blank = none.
  columns: ["CategoryName", "TypeName", "GroupID"],
  searchColumns: ["CategoryName"],
  defaultSort: "CategoryName",
  softDelete: true,
  deletePermission: "DeleteCategory",
  nullIfBlank: ["GroupID"],
  auditColumns: { createUser: "CreateUser", createDate: "CreateDate", updateUser: "UpdateUser", updateDate: "UpdateDate" },
});
