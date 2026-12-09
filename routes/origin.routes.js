const express = require("express");
const router = express.Router();
const originController = require("../controllers/origin.controller");
const authAdmin = require("../middlewares/authAdmin");

router.get("/", originController.getAllOrigins);
router.post("/", authAdmin, originController.createOrigin);
router.put("/:id", authAdmin, originController.updateOrigin);
router.delete("/:id", authAdmin, originController.deleteOrigin);

module.exports = router;
