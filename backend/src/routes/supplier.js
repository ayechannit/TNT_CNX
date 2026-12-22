const express = require("express");
const { createCrudRouter } = require("../lib/genericCrud");
const duplicates = require("../controllers/duplicateController");

const crudRouter = createCrudRouter({
  table: '"SupplierMaster"',
  idColumn: "SupplierID",
  columns: ["SupplierName", "PhoneNo", "LeftOver", "UniqueCode"],
  searchColumns: ["SupplierName", "PhoneNo"],
  defaultSort: "SupplierName",
  softDelete: true,
  deletePermission: "DeleteSupplier",
  createPermission: "CreateSupplier",
});

const router = express.Router();
// Registered before the CRUD router so "/duplicates" isn't taken as an id.
router.get("/duplicates", duplicates.suppliers);
router.use(crudRouter);

module.exports = router;
