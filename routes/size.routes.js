const express = require("express");
const router = express.Router();
const sizeController = require("../controllers/size.controller");
const authAdmin = require("../middlewares/authAdmin");

router.get("/", sizeController.getAllSizes);
router.post("/", authAdmin, sizeController.createSize);
router.put("/:id", authAdmin, sizeController.updateSize);
router.delete("/:id", authAdmin, sizeController.deleteSize);

module.exports = router;
