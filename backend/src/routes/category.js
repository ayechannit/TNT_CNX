const { createCrudRouter } = require("../lib/genericCrud");

module.exports = createCrudRouter({
  table: '"CategoryMaster"',
  idColumn: "CategoryID",
  // GroupID: the stock group above this category (migration 009), blank = none.
  // TestFeeType: SHOP or REFUND (paid on to the doctor) puts its items on
  // the Test Fees Report; blank = not a test fee.
  columns: ["CategoryName", "TypeName", "GroupID", "TestFeeType"],
  searchColumns: ["CategoryName"],
  defaultSort: "CategoryName",
  softDelete: true,
  deletePermission: "DeleteCategory",
  nullIfBlank: ["GroupID", "TestFeeType"],
  auditColumns: { createUser: "CreateUser", createDate: "CreateDate", updateUser: "UpdateUser", updateDate: "UpdateDate" },
});
