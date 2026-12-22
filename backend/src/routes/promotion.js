const express = require("express");
const { createCrudRouter } = require("../lib/genericCrud");
const { getById, create, update } = require("../controllers/promotionController");

// Promotions screen (FrmPromotion, mounted in index.js). The Sale screen's
// code check is mounted separately (/api/promotions/check) since cashiers
// use it without access to this screen.
const crudRouter = createCrudRouter({
  table: '"Promotion"',
  idColumn: "PromotionID",
  columns: [],
  searchColumns: ["Code", "Name"],
  defaultSort: "FromDate",
  softDelete: true,
  deletePermission: "DeletePromotion",
});

const router = express.Router();
router.get("/:id", getById);
router.post("/", create);
router.put("/:id", update);
router.use(crudRouter); // list + soft delete

module.exports = router;
