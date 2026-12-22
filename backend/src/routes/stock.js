const express = require("express");
const { search, getByBarcode, getById, getBalance, create, update, remove } = require("../controllers/stockController");
const requirePermission = require("../middleware/requirePermission");

const router = express.Router();

router.get("/", search);
router.get("/barcode/:barcode", getByBarcode);
router.get("/:id/balance", getBalance);
router.get("/:id", getById);
router.post("/", create);
router.put("/:id", update);
router.delete("/:id", requirePermission("DeleteStock"), remove);

module.exports = router;
