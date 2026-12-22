const express = require("express");
const { list } = require("../controllers/paymentController");

const router = express.Router();
router.get("/", list);

module.exports = router;
