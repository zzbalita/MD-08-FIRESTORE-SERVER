const express = require("express");
const router = express.Router();
const categoryController = require("../controllers/category.controller");
const authAdmin = require("../middlewares/authAdmin");

router.get("/", categoryController.getAllCategories);
router.post("/", authAdmin, categoryController.createCategory);
router.put("/:id", authAdmin, categoryController.updateCategory);
router.delete("/:id", authAdmin, categoryController.deleteCategory);

module.exports = router;
