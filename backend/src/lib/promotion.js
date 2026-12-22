// Promotions (migration 010), ported from MDY 0018's SQL functions
// (mdy_promo_line_discount / check_promotion / mdy_apply_promotion).
//
// A promotion is a code valid From-To at chosen branches, discounting chosen
// stock items by a percent or a fixed amount per unit. On a sale the server
// works the discount out from the code: the cashier's typed discount is
// replaced, and a sale with a promotion gets no member discount.

class PromotionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const ymd = (d) => {
  if (!d) return "";
  if (d instanceof Date) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  return String(d).slice(0, 10);
};

// Discount for one sale line: a percent of the line (rounded to whole
// baht), or a fixed amount per unit - never below 0 or above the line.
function lineDiscount(type, value, price, qty) {
  const line = Number(price) * Number(qty);
  const off = type === "PERCENT" ? Math.round((line * Number(value)) / 100) : Number(value) * Number(qty);
  return Math.max(0, Math.min(line, off));
}

// The promotion's items as [{stockId, type, value}].
async function promotionItems(client, promotionId) {
  const { rows } = await client.query(
    `SELECT "StockID", "DiscountType", "DiscountValue" FROM "PromotionItem" WHERE "PromotionID" = $1 ORDER BY "StockID"`,
    [promotionId]
  );
  return rows.map((r) => ({ stockId: r.StockID, type: r.DiscountType, value: Number(r.DiscountValue) }));
}

// Is this code usable at this branch on this date? Returns
// { promotion, items } or throws PromotionError with the reason.
async function checkPromotion(client, code, branchId, date) {
  const typed = String(code || "").trim();
  const { rows } = await client.query(
    `SELECT "PromotionID", "Code", "Name", "FromDate", "ToDate" FROM "Promotion"
      WHERE lower("Code") = lower($1) AND NOT "IsDeleted"`,
    [typed]
  );
  if (rows.length === 0) throw new PromotionError(`Promotion code "${typed}" was not found.`);
  const p = rows[0];
  const atBranch = await client.query(
    `SELECT 1 FROM "PromotionBranch" WHERE "PromotionID" = $1 AND "BranchID" = $2`,
    [p.PromotionID, branchId]
  );
  if (atBranch.rows.length === 0) throw new PromotionError(`Promotion ${p.Code} is not valid at this branch.`);
  const from = ymd(p.FromDate);
  const to = ymd(p.ToDate);
  if (date < from || date > to) throw new PromotionError(`Promotion ${p.Code} is only valid from ${from} to ${to}.`);
  return {
    promotion: { PromotionID: p.PromotionID, Code: p.Code, Name: p.Name, FromDate: from, ToDate: to },
    items: await promotionItems(client, p.PromotionID),
  };
}

// Used when a sale is saved. No code -> null (no promotion). Otherwise
// { promotionId, discount, rules } or throws PromotionError. Editing a sale
// that already has this promotion keeps it even if it has since ended or
// been deleted: the discount stays as it was given.
async function applyPromotion(client, body, saleDate, saleId) {
  const code = String(body.promotionCode || "").trim();
  if (!code) return null;

  let promotionId = null;
  if (saleId) {
    const { rows } = await client.query(
      `SELECT p."PromotionID" FROM "SaleHdr" h JOIN "Promotion" p ON p."PromotionID" = h."PromotionID"
        WHERE h."SaleID" = $1 AND lower(p."Code") = lower($2)`,
      [saleId, code]
    );
    if (rows.length) promotionId = rows[0].PromotionID;
  }
  if (!promotionId) {
    promotionId = (await checkPromotion(client, code, body.branchId, saleDate)).promotion.PromotionID;
  }

  const rules = new Map((await promotionItems(client, promotionId)).map((r) => [Number(r.stockId), r]));
  let discount = 0;
  let matched = false;
  for (const it of body.items) {
    const rule = rules.get(Number(it.stockId));
    if (!rule) continue;
    matched = true;
    discount += lineDiscount(rule.type, rule.value, it.price, it.qty);
  }
  if (!matched) throw new PromotionError(`None of the items on this invoice are in promotion ${code.toUpperCase()}.`);
  return { promotionId, discount, rules };
}

module.exports = { PromotionError, lineDiscount, promotionItems, checkPromotion, applyPromotion, ymd };
