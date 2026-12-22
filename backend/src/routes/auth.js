const express = require("express");
const { login, refresh, me } = require("../controllers/authController");
const requireAuth = require("../middleware/requireAuth");

const router = express.Router();

router.post("/login", login);
router.post("/refresh", refresh);
router.get("/me", requireAuth, me);

module.exports = router;
