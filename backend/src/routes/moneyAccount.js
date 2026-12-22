const express = require("express");
const pool = require("../db/pool");
const { createCrudRouter } = require("../lib/genericCrud");

// Money accounts (Phase 5, migration 012): each branch's cash drawer (made
// automatically per branch) plus bank / mobile-pay accounts. Screen =
// FrmMoneyAccount.
const crud = createCrudRouter({
  table: '"MoneyAccount"',
  idColumn: "AccountID",
  columns: ["Name", "Kind", "BranchID", "OpeningBalance", "OpeningDate", "Note"],
  searchColumns: ["Name"],
  filterColumns: ["BranchID", "Kind"],
  defaultSort: "Name",
  auditColumns: { createUser: "CreateUser", createDate: "CreateDate", updateUser: "UpdateUser", updateDate: "UpdateDate" },
  softDelete: true,
  deletePermission: "DeleteMoneyAccount",
  nullIfBlank: ["BranchID"],
  blankAs: { OpeningBalance: 0, OpeningDate: "2000-01-01" },
  validate(b) {
    if (!String(b.Name || "").trim()) return "Name is required";
    if (!["CASH", "BANK"].includes(b.Kind)) return "Type must be Cash or Bank";
    if (b.Kind === "CASH" && !b.BranchID) return "A cash account needs its branch";
    if (b.OpeningBalance !== undefined && b.OpeningBalance !== "" && b.OpeningBalance !== null && !Number.isFinite(Number(b.OpeningBalance))) {
      return "Opening Balance must be a number";
    }
    return null;
  },
});

// Names for the "Account" pickers on Sale / Purchase / Expense / Mark Paid:
// open to every logged-in user (mounted before the screen check).
async function options(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT "AccountID","Name","Kind","BranchID" FROM "MoneyAccount" WHERE NOT "IsDeleted" ORDER BY "Kind", "Name"`
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
}

const router = express.Router();
router.use(crud);

module.exports = { router, options };
