const express = require("express");
const router = express.Router();
const packageController = require("../controllers/package.controller");
const authAdmin = require("../middlewares/authAdmin");

router.get("/", packageController.getAllPackages);
router.post("/", authAdmin, packageController.createPackage);
router.put("/:id", authAdmin, packageController.updatePackage);
router.delete("/:id", authAdmin, packageController.deletePackage);

module.exports = router;
