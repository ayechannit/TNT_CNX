const jwt = require("jsonwebtoken");
const pool = require("../db/pool");

const JWT_SECRET = process.env.JWT_SECRET;

// Verifies the session token. A user deleted since signing in (soft delete,
// migration 006) is signed out at their next request instead of keeping
// access until the token expires.
module.exports = async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: "Not authenticated" });
  }
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    // A refresh token only buys a new sign-in (POST /auth/refresh).
    if (req.user.typ === "refresh") throw new Error("refresh token");
  } catch {
    return res.status(401).json({ error: "Session expired, please log in again" });
  }
  try {
    const { rows } = await pool.query(`SELECT "IsDeleted" FROM "UserMaster" WHERE "UserID" = $1`, [req.user.userId]);
    if (rows.length === 0 || rows[0].IsDeleted) {
      return res.status(401).json({ error: "This account has been deleted. Contact your administrator." });
    }
    next();
  } catch (err) {
    next(err);
  }
};
