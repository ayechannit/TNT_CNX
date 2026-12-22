require("dotenv").config();
const express = require("express");
const cors = require("cors");
const pool = require("./db/pool");
const requireAuth = require("./middleware/requireAuth");
const { activityLog } = require("./middleware/activityLog");
const requireScreen = require("./middleware/requireScreen");
const { requireScreenForWrites } = requireScreen;
const authRoutes = require("./routes/auth");
const stockRoutes = require("./routes/stock");
const categoryRoutes = require("./routes/category");
const supplierRoutes = require("./routes/supplier");
const customerRoutes = require("./routes/customer");
const branchRoutes = require("./routes/branch");
const expenseTypeRoutes = require("./routes/expenseType");
const expenseRoutes = require("./routes/expense");
const userRoutes = require("./routes/user");
const userRoleRoutes = require("./routes/userRole");
const saleRoutes = require("./routes/sale");
const purchaseRoutes = require("./routes/purchase");
const stockAdjustmentRoutes = require("./routes/stockAdjustment");
const transferRoutes = require("./routes/transfer");
const returnRoutes = require("./routes/return");
const saleReturnRoutes = require("./routes/saleReturn");
const reportsRoutes = require("./routes/reports");
const deletedRecordsRoutes = require("./routes/deletedRecords");
const salesPersonRoutes = require("./routes/salesPerson");
const stockGroupRoutes = require("./routes/stockGroup");
const salesTargetRoutes = require("./routes/salesTarget");
const promotionRoutes = require("./routes/promotion");
const { check: checkPromotion } = require("./controllers/promotionController");
const moneyAccount = require("./routes/moneyAccount");
const cashTransferRoutes = require("./routes/cashTransfer");
const paymentRoutes = require("./routes/payment");
const accounting = require("./routes/accounting");

const app = express();
app.use(cors());
app.use(express.json());

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", db: "connected" });
  } catch (err) {
    res.status(500).json({ status: "error", db: "disconnected", message: err.message });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api", requireAuth);
// One User Activity Log row per successful change (migration 011).
app.use("/api", activityLog);

// Shared lookups (read by many screens regardless of menu access): reads stay
// open to any authenticated user - gating them would break the transaction
// screens - but create/edit/delete needs the lookup's own screen permission.
// Customer creation stays open because the Sale screen adds customers inline.
app.use("/api/stock", stockRoutes);
app.use("/api/categories", requireScreenForWrites(["FrmCategory"]), categoryRoutes);
app.use("/api/suppliers", requireScreenForWrites(["FrmSupplier"]), supplierRoutes);
app.use("/api/customers", requireScreenForWrites(["FrmCustomer"], ["POST"]), customerRoutes);
app.use("/api/branches", requireScreenForWrites(["FrmBranch"]), branchRoutes);
app.use("/api/expense-types", requireScreenForWrites(["FrmExpenseType"]), expenseTypeRoutes);
// Migration 009: the Sale screen reads the sales person list; stock groups
// are managed by whoever manages categories.
app.use("/api/sales-persons", requireScreenForWrites(["FrmSalesPerson"]), salesPersonRoutes);
app.use("/api/stock-groups", requireScreenForWrites(["FrmCategory"]), stockGroupRoutes);

// Screen/management routes - gated to users who hold the screen's permission
// (or unrestricted users). Mirrors the frontend nav gating.
app.use("/api/expenses", requireScreen(["FrmExpense"]), expenseRoutes);
app.use("/api/users", requireScreen(["FrmUser"]), userRoutes);
app.use("/api/user-roles", requireScreen(["FrmUserRole"]), userRoleRoutes);
app.use("/api/sales", requireScreen(["FrmSale", "FrmSaleList"]), saleRoutes);
app.use("/api/purchases", requireScreen(["FrmPurchase", "FrmPurchaseList"]), purchaseRoutes);
app.use("/api/stock-adjustments", requireScreen(["FrmStockAdjust"]), stockAdjustmentRoutes);
app.use("/api/transfers", requireScreen(["FrmTransfer", "FrmTransferList"]), transferRoutes);
app.use("/api/returns", requireScreen(["FrmReturn", "FrmReturnList"]), returnRoutes);
app.use("/api/sale-returns", requireScreen(["FrmSaleReturn", "FrmSaleReturnList"]), saleReturnRoutes);
// Migration 010. Cashiers check a promotion code from the Sale screen; the
// rest of /api/promotions is the Promotions setup screen.
app.get("/api/promotions/check", requireScreen(["FrmSale"]), checkPromotion);
app.use("/api/promotions", requireScreen(["FrmPromotion"]), promotionRoutes);
app.use("/api/sales-targets", requireScreen(["FrmSalesTarget"]), salesTargetRoutes);
// Phase 5: cash & bank. The account names are open to every signed-in user
// (the Sale / Purchase / Expense screens pick from them); Payments is
// superuser-only, as in MDY.
app.get("/api/money-accounts/options", moneyAccount.options);
app.use("/api/money-accounts", requireScreen(["FrmMoneyAccount"]), moneyAccount.router);
app.use("/api/cash-transfers", requireScreen(["FrmCashTransfer"]), cashTransferRoutes);
app.use("/api/payments", requireScreen([]), paymentRoutes);
// Phase 7: accounting. Account names are read by every accounting screen
// and the Reports screen; the rest is one setup screen each.
const ACCOUNTING_SCREENS = ["FrmChartOfAccounts", "FrmJournal", "FrmFixedAsset", "FrmBudget", "FrmAccountingSettings",
  "FrmOpeningBalance", "FrmBankReconciliation", "FrmReport"];
app.get("/api/gl-accounts/options", requireScreen(ACCOUNTING_SCREENS), accounting.glOptions);
app.use("/api/gl-accounts", requireScreen(["FrmChartOfAccounts"]), accounting.glRouter);
app.use("/api/journals", requireScreen(["FrmJournal"]), accounting.journalRouter);
app.use("/api/fixed-assets", requireScreen(["FrmFixedAsset"]), accounting.faRouter);
app.use("/api/budgets", requireScreen(["FrmBudget"]), accounting.budgetRouter);
app.use("/api/accounting-settings", requireScreen(["FrmAccountingSettings"]), accounting.settingsRouter);
app.use("/api/opening-balances", requireScreen(["FrmOpeningBalance"]), accounting.openingRouter);
app.use("/api/bank-recon", requireScreen(["FrmBankReconciliation"]), accounting.bankReconRouter);
app.use("/api/deleted-records", requireScreen(["FrmDeletedRecords"]), deletedRecordsRoutes);
app.use("/api/reports", requireScreen(["FrmReport", "FrmSaleReport", "FrmPurchaseReport", "FrmStockAdjustReport"]), reportsRoutes);

app.use((err, req, res, next) => {
  // A voucher dated in a locked accounting period (migration 013's trigger).
  if (err && err.code === "ML001") return res.status(400).json({ error: err.message });
  // A 400 raised on purpose (e.g. an unknown money account) is the user's to see.
  if (err.status === 400 && err.expose) return res.status(400).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

// Vercel imports this file as a serverless function and calls the exported
// app directly as a request handler - it never runs this file as the main
// module, so app.listen() only happens for local `npm run dev`/`node src/index.js`.
if (require.main === module) {
  const port = process.env.PORT || 4000;
  app.listen(port, () => {
    console.log(`MPOS backend listening on port ${port}`);
  });
}

module.exports = app;
