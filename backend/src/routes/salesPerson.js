const { createCrudRouter } = require("../lib/genericCrud");

// Sales persons (migration 009): chosen on each sale, printed as "Sold By"
// on the voucher and used by the Sales By Sales Person report. Blank branch =
// works at every branch; Status "inactive" hides them on the Sale screen.
module.exports = createCrudRouter({
  table: '"SalesPerson"',
  idColumn: "SalesPersonID",
  columns: ["Name", "PhoneNo", "BranchID", "Status", "Note"],
  searchColumns: ["Name", "PhoneNo"],
  filterColumns: ["Status"],
  defaultSort: "Name",
  auditColumns: { createUser: "CreateUser", createDate: "CreateDate", updateUser: "UpdateUser", updateDate: "UpdateDate" },
  softDelete: true,
  deletePermission: "DeleteSalesPerson",
  nullIfBlank: ["BranchID"],
  blankAs: { Status: "active" },
  validate: (b) => (String(b.Name ?? "").trim() === "" ? "Enter the sales person's name." : null),
});
