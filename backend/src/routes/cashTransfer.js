const { createCrudRouter } = require("../lib/genericCrud");

// Cash transfers (Phase 5, migration 012): money moved between two
// accounts, e.g. the day's cash from a branch's drawer into the bank.
// Screen = FrmCashTransfer.
module.exports = createCrudRouter({
  table: '"MoneyTransfer"',
  idColumn: "MoneyTransferID",
  columns: ["TransferDate", "FromAccountID", "ToAccountID", "Amount", "Note"],
  searchColumns: ["Note"],
  filterColumns: ["FromAccountID", "ToAccountID"],
  defaultSort: "TransferDate",
  auditColumns: { createUser: "CreateUser", createDate: "CreateDate", updateUser: "UpdateUser", updateDate: "UpdateDate" },
  softDelete: true,
  deletePermission: "DeleteCashTransfer",
  validate(b) {
    if (!b.TransferDate) return "Date is required";
    if (!b.FromAccountID || !b.ToAccountID) return "Choose the From and To accounts";
    if (String(b.FromAccountID) === String(b.ToAccountID)) return "From and To must be different accounts";
    if (!(Number(b.Amount) > 0)) return "Amount must be more than 0";
    return null;
  },
});
