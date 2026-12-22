const pool = require("../db/pool");

// User activity log (migration 011, ported from MDY). After any successful
// create / update / delete / restore through the API, one ActivityLog row:
// who, what (Create, Update, Delete, Restore or the step, e.g. "Merge"),
// which kind of record (the address, e.g. "sales") and its id. Passwords and
// tokens are never stored. Writing the log never blocks or breaks the
// user's request: until migration 011 has run, the write just fails quietly.

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SECRET = /pass(word)?|token|secret/i;
const ACTION = { POST: "Create", PUT: "Update", PATCH: "Update", DELETE: "Delete" };

function clean(value, depth = 0) {
  if (value === null || typeof value !== "object") return value;
  if (depth > 3) return "...";
  if (Array.isArray(value)) return value.slice(0, 30).map((v) => clean(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) if (!SECRET.test(k)) out[k] = clean(v, depth + 1);
  return out;
}

// "/sales/12/paid" -> { type: "sales", id: "12", step: "Paid" }
// "/deleted-records/salestarget/3/restore" -> { type: "salestarget", id: "3", step: "Restore" }
function describe(path) {
  let parts = path.split("/").filter(Boolean);
  if (parts[0] === "api") parts = parts.slice(1);
  if (parts[0] === "deleted-records") parts = parts.slice(1);
  const idAt = parts.findIndex((p, i) => i > 0 && /^[0-9a-f-]+$/i.test(p) && /\d/.test(p));
  const step = idAt !== -1 && parts[idAt + 1] ? parts[idAt + 1] : null;
  return {
    type: parts[0] || null,
    id: idAt !== -1 ? parts[idAt] : null,
    step: step ? step.charAt(0).toUpperCase() + step.slice(1) : null,
  };
}

function idFromResult(body) {
  if (!body || typeof body !== "object") return null;
  for (const [k, v] of Object.entries(body)) {
    if (/id$/i.test(k) && (typeof v === "number" || typeof v === "string")) return String(v);
  }
  return null;
}

function shortResult(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const out = {};
  for (const [k, v] of Object.entries(body)) if (v === null || typeof v !== "object") out[k] = v;
  return clean(out);
}

async function write(req, path, body) {
  const d = describe(path);
  const details = { request: clean(req.body || {}), result: shortResult(body) };
  const text = JSON.stringify(details);
  await pool.query(
    `INSERT INTO "ActivityLog" ("UserName", "Action", "RecordType", "RecordId", "Details") VALUES ($1, $2, $3, $4, $5)`,
    [
      (req.user && req.user.userName) || null,
      (d.step || ACTION[req.method]).slice(0, 20),
      d.type,
      d.id || idFromResult(body),
      text.length > 4000 ? JSON.stringify({ note: "too long to keep", result: details.result }) : text,
    ]
  );
}

function activityLog(req, res, next) {
  if (!WRITES.has(req.method)) return next();
  // Read the address now: inside a router it is cut down to the route's part.
  const path = req.originalUrl.split("?")[0];
  const send = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 400) return send(body);
    // The response waits at most 1.5 s for the log write. The write is
    // queued, not awaited here, so a controller that answers before
    // releasing its DB client still releases it (one connection on Vercel).
    const timeout = new Promise((resolve) => setTimeout(resolve, 1500));
    Promise.race([write(req, path, body), timeout]).catch(() => {}).finally(() => send(body));
    return res;
  };
  next();
}

// Logins are logged by the login handler (no user on the request yet).
async function logLogin(userName) {
  try {
    await pool.query(`INSERT INTO "ActivityLog" ("UserName", "Action") VALUES ($1, 'Login')`, [userName]);
  } catch {
    // never block a login
  }
}

module.exports = { activityLog, logLogin, describe };
