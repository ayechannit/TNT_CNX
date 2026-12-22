// Soft delete (migration 006). Voucher tables are "<name>_all" with a view
// "<name>" that hides deleted rows; a delete flags rows instead of removing
// them and stamps DeletedRef = '<type>:<id>' on every row it hides (header,
// lines, optic row, payments), so restore brings back exactly those rows.
// Same scheme as MDY (0016), done here in JS like the rest of CNX's stock
// logic.
const { SQL_NOW } = require("./localTime");

const VOUCHER_TABLES = ["SaleHdr", "SaleDtl", "OpticSale", "PurchaseHdr", "PurchaseDtl", "ReturnHdr", "ReturnDtl",
  "SaleReturnHDR", "SaleReturnDtl", "TransferHdr", "TransferDtl", "Payment", "Expense"];

// Who is deleting: the signed-in user's name.
function sessionUser(req) {
  return (req.user && req.user.userName) || "web";
}

// Flags the live rows of `table` matching `where` (SQL using $3, $4, ...
// for `params`) as deleted by `user` under `ref`. Returns the row count.
async function flagRows(client, table, where, params, user, ref) {
  if (!VOUCHER_TABLES.includes(table)) throw new Error(`Not a soft-delete voucher table: ${table}`);
  const { rowCount } = await client.query(
    `UPDATE "${table}_all" SET "IsDeleted" = true, "DeletedBy" = $1, "DeletedDate" = ${SQL_NOW}, "DeletedRef" = $2
      WHERE NOT "IsDeleted" AND (${where})`,
    [user, ref, ...params]
  );
  return rowCount;
}

// Brings back every row a delete flagged with `ref`.
async function unflag(client, ref) {
  for (const t of VOUCHER_TABLES) {
    await client.query(
      `UPDATE "${t}_all" SET "IsDeleted" = false, "DeletedBy" = NULL, "DeletedDate" = NULL, "DeletedRef" = NULL
        WHERE "DeletedRef" = $1`,
      [ref]
    );
  }
}

// Thrown by a restore that has to be refused; carries the HTTP status.
class RestoreError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

module.exports = { VOUCHER_TABLES, sessionUser, flagRows, unflag, RestoreError };
