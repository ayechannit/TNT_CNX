const { createCrudRouter } = require("../lib/genericCrud");

// Sales targets (migration 010): one amount per branch per From-To period,
// compared with net sales in the "Sales & Target" report.
module.exports = createCrudRouter({
  table: '"SalesTarget"',
  idColumn: "SalesTargetID",
  columns: ["BranchID", "FromDate", "ToDate", "TargetAmount", "Note"],
  searchColumns: ["Note"],
  filterColumns: ["BranchID"],
  defaultSort: "FromDate",
  auditColumns: { createUser: "CreateUser", createDate: "CreateDate", updateUser: "UpdateUser", updateDate: "UpdateDate" },
  softDelete: true,
  deletePermission: "DeleteSalesTarget",
  nullIfBlank: ["Note"],
  validate: (b) => {
    if (!b.BranchID) return "Choose the branch.";
    if (!b.FromDate || !b.ToDate) return "Enter the From and To dates.";
    if (String(b.ToDate) < String(b.FromDate)) return "The To date must be on or after the From date.";
    if (!(Number(b.TargetAmount) > 0)) return "Enter a target amount above 0.";
    return null;
  },
});
