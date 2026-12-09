const express = require("express");
const router = express.Router();
const brandController = require("../controllers/brand.controller");
const authAdmin = require("../middlewares/authAdmin");

router.get("/", brandController.getAllBrands);
router.post("/", authAdmin, brandController.createBrand);
router.put("/:id", authAdmin, brandController.updateBrand);
router.delete("/:id", authAdmin, brandController.deleteBrand);

module.exports = router;
