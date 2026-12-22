const pool = require("../db/pool");

// "Possible duplicate" lookups the customer/supplier screens make before
// saving (SQL functions from migration 007). A warning, not a rule: the
// screen lets the user save anyway.
async function customers(req, res, next) {
  try {
    const excludeId = req.query.excludeId ? Number(req.query.excludeId) : null;
    const { rows } = await pool.query(`SELECT public.find_duplicate_customers($1, $2) AS matches`, [req.query.phone || "", excludeId]);
    res.json({ matches: rows[0].matches || [] });
  } catch (err) {
    next(err);
  }
}

async function suppliers(req, res, next) {
  try {
    const excludeId = req.query.excludeId ? Number(req.query.excludeId) : null;
    const { rows } = await pool.query(`SELECT public.find_duplicate_suppliers($1, $2, $3) AS matches`,
      [req.query.name || "", req.query.phone || "", excludeId]);
    res.json({ matches: rows[0].matches || [] });
  } catch (err) {
    next(err);
  }
}

module.exports = { customers, suppliers };
