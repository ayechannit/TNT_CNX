const express = require("express");
const { createCrudRouter } = require("../lib/genericCrud");
const duplicates = require("../controllers/duplicateController");
const customers = require("../controllers/customerController");
const requirePermission = require("../middleware/requirePermission");

// Maps to PatientMaster in the legacy schema - exposed as "customers" in the
// new app since this business doesn't use "patient" terminology.
const crudRouter = createCrudRouter({
  table: '"PatientMaster"',
  idColumn: "PatientID",
  columns: ["PatientName", "Age", "PhoneNo", "memberID"],
  searchColumns: ["PatientName", "PhoneNo", "memberID"],
  defaultSort: "PatientName",
  // ?membersOnly=1 - the Sale screen's "use another member's discount"
  // picker. Filtered on the server: most customers aren't members, so a
  // 20-row page filtered in the browser would usually be empty. Legacy
  // non-members carry an empty-string memberID, not NULL.
  listFilter: (q) => (q.membersOnly === "1" ? `"memberID" IS NOT NULL AND "memberID" <> ''` : null),
  softDelete: true,
  deletePermission: "DeleteCustomer",
  // Also the Sale screen's "+ New" customer button.
  createPermission: "CreateCustomer",
});

const router = express.Router();
// Registered before the CRUD router so these win ("/duplicates" isn't taken
// as an id, and create/edit also save the customer's eye power - migration
// 008). List/get/delete stay generic.
router.get("/duplicates", duplicates.customers);
router.post("/", requirePermission("CreateCustomer"), customers.create);
router.put("/:id", customers.update);
router.get("/:id/prescription", customers.getPrescription);
router.get("/:id/power-history", customers.getPowerHistory);
// Combine a duplicate record into this customer: it deletes the duplicate,
// so it needs the Delete Customer permission.
router.post("/:id/merge/:duplicateId", requirePermission("DeleteCustomer"), customers.merge);
router.use(crudRouter);

module.exports = router;
