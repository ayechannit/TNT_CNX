const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const pool = require("../db/pool");
const { logLogin } = require("../middleware/activityLog");

const JWT_SECRET = process.env.JWT_SECRET;
// The access token lasts 1 hour; the app swaps the refresh token for a new
// pair (POST /auth/refresh) when it runs out, so users stay signed in until
// they press Logout. A refresh token not used for 30 days ends the sign-in.
const TOKEN_TTL = "1h";
const REFRESH_TTL = "30d";

// Ties a refresh token to the user's current password: changing the
// password (or resetting it) ends every other sign-in at its next renewal.
function passwordStamp(storedPassword) {
  return crypto.createHash("sha256").update(String(storedPassword || "")).digest("hex").slice(0, 16);
}

function tokensFor(user) {
  const claims = { userId: user.UserID, userName: user.UserName, realName: user.RealName };
  return {
    token: jwt.sign(claims, JWT_SECRET, { expiresIn: TOKEN_TTL }),
    refreshToken: jwt.sign({ userId: user.UserID, typ: "refresh", pw: passwordStamp(user.Password) }, JWT_SECRET, { expiresIn: REFRESH_TTL }),
  };
}

async function permissionsOf(userId) {
  const { rows } = await pool.query(`SELECT formname FROM "UserRole" WHERE userid = $1`, [userId]);
  return rows.map((r) => r.formname);
}

// Legacy WinForms passwords are stored as plain text (see MPOS/UX/Others/Login.cs).
// New/rehashed passwords are bcrypt, which always starts with "$2". Accept
// either so existing accounts keep working, and silently upgrade a plain-text
// match to a bcrypt hash on successful login.
// Returns the password as stored after the check (a plain-text match is
// upgraded to bcrypt), or false.
async function verifyPassword(candidate, stored, userId) {
  if (!stored) return false;
  if (stored.startsWith("$2")) {
    return (await bcrypt.compare(candidate, stored)) ? stored : false;
  }
  if (candidate !== stored) return false;
  const hash = await bcrypt.hash(candidate, 10);
  await pool.query(`UPDATE "UserMaster" SET "Password" = $1 WHERE "UserID" = $2`, [hash, userId]);
  return hash;
}

async function login(req, res, next) {
  try {
    const username = (req.body.username || "").trim();
    const password = req.body.password || "";
    if (!username || !password) {
      return res.status(400).json({ error: "Username and password are required" });
    }

    const { rows } = await pool.query(
      `SELECT "UserID", "RealName", "UserName", "Password", "Active"
       FROM "UserMaster" WHERE "UserName" = $1 AND NOT "IsDeleted"`,
      [username]
    );
    const user = rows[0];
    const stored = user && (await verifyPassword(password, user.Password, user.UserID));
    if (!stored) {
      return res.status(401).json({ error: "Username or password is incorrect" });
    }
    if (user.Active !== "Y") {
      return res.status(403).json({ error: "This account has been disabled. Contact your administrator." });
    }

    const formNames = await permissionsOf(user.UserID);
    await logLogin(user.UserName);
    res.json({
      ...tokensFor({ ...user, Password: stored }),
      user: { userId: user.UserID, userName: user.UserName, realName: user.RealName },
      formNames,
    });
  } catch (err) {
    next(err);
  }
}

// Swaps a refresh token for a new access token and refresh token. A user
// deleted, disabled or given a new password since signing in must sign in
// again.
async function refresh(req, res, next) {
  try {
    const refreshToken = req.body && req.body.refreshToken;
    if (!refreshToken) return res.status(400).json({ error: "refreshToken is required" });
    const ended = () => res.status(401).json({ error: "Your sign-in has ended. Please sign in again." });
    let claims;
    try {
      claims = jwt.verify(refreshToken, JWT_SECRET);
    } catch {
      return ended();
    }
    if (claims.typ !== "refresh") return ended();

    const { rows } = await pool.query(
      `SELECT "UserID", "RealName", "UserName", "Password", "Active", "IsDeleted" FROM "UserMaster" WHERE "UserID" = $1`,
      [claims.userId]
    );
    const user = rows[0];
    if (!user || claims.pw !== passwordStamp(user.Password)) return ended();
    if (user.IsDeleted) return res.status(403).json({ error: "This account has been deleted. Contact your administrator." });
    if (user.Active !== "Y") return res.status(403).json({ error: "This account has been disabled. Contact your administrator." });

    res.json({
      ...tokensFor(user),
      user: { userId: user.UserID, userName: user.UserName, realName: user.RealName },
      formNames: await permissionsOf(user.UserID),
    });
  } catch (err) {
    next(err);
  }
}

// Returns the current user's permissions straight from the database, so the
// client can pick up permission changes without the user logging out and in.
async function me(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT formname FROM "UserRole" WHERE userid = $1`,
      [req.user.userId]
    );
    res.json({ formNames: rows.map((r) => r.formname) });
  } catch (err) {
    next(err);
  }
}

module.exports = { login, refresh, me };
