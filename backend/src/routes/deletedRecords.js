const express = require("express");
const { list, restore } = require("../controllers/deletedRecordsController");

const router = express.Router();
router.get("/", list);
router.post("/:type/:id/restore", restore);

module.exports = router;
