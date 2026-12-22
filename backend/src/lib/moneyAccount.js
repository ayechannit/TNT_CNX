// Phase 5 (migration 012): which money account a voucher's money went
// into or out of. No account chosen = the branch's cash drawer (the cash &
// bank reports treat a blank account that way), so nothing is written.

// The payment kinds that are real money (others record a debt or a stock
// movement). Same list as cnx_money_kind() in 012.
const MONEY_KINDS = ["SALE", "DEBITPAID", "RETURN", "DEBITRETURN", "PURCHASE", "CREDITPAID", "SALERETURN"];

// After a voucher is saved or paid: put its money rows that have no account
// yet on the chosen account. Runs inside the voucher's own transaction.
async function setPaymentAccount(client, code, accountId) {
  if (!code || accountId === undefined || accountId === null || accountId === "") return;
  const problem = await accountError(client, accountId);
  if (problem) throw Object.assign(new Error(problem), { status: 400, expose: true });
  await client.query(
    `UPDATE "Payment" SET "AccountID" = $2
      WHERE code = $1 AND "AccountID" IS NULL AND tablename = ANY($3::text[])`,
    [code, Number(accountId), MONEY_KINDS]
  );
}

// The account a voucher's payment went to (for editing it), or null.
async function paymentAccountOf(client, code, tablename) {
  if (!code) return null;
  const { rows } = await client.query(
    `SELECT "AccountID" FROM "Payment" WHERE code = $1 AND tablename = $2 ORDER BY paymentid LIMIT 1`,
    [code, tablename]
  );
  return rows.length ? rows[0].AccountID ?? null : null;
}

// A chosen account must exist (blank is always fine).
async function accountError(client, accountId) {
  if (accountId === undefined || accountId === null || accountId === "") return null;
  if (!Number.isInteger(Number(accountId))) return "Choose a valid account.";
  const { rows } = await client.query(`SELECT 1 FROM "MoneyAccount" WHERE "AccountID" = $1 AND NOT "IsDeleted"`, [Number(accountId)]);
  return rows.length ? null : "That account does not exist.";
}

module.exports = { setPaymentAccount, paymentAccountOf, accountError, MONEY_KINDS };
