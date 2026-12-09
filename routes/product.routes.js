const express = require("express");
const router = express.Router();
const productController = require("../controllers/product.controller");
const upload = require("../middlewares/upload");
const authAdminOrStaff = require("../middlewares/authAdminOrStaff");

// Middleware: chấp nhận upload nhiều loại trường
const multiUpload = upload.fields([
  { name: "image", maxCount: 1 },        // Ảnh đại diện
  { name: "images", maxCount: 10 }       // Danh sách ảnh
]);
// Route tìm kiếm sản phẩm theo từ khóa (tên hoặc danh mục)
router.get('/search', productController.searchProducts);

// GET - danh sách sản phẩm
router.get("/", productController.getAllProducts);

// GET - sản phẩm mới nhất
router.get("/newest", productController.getNewestProducts);

// routes/product.route.js
router.get('/related/by-category', productController.getRelatedProductsByCategory);

// GET - lấy sản phẩm bao gồm cả đã xóa (cho app xem lịch sử đơn hàng)
router.get("/include-deleted/:id", authAdminOrStaff, productController.getProductByIdIncludeDeleted);

// GET - chi tiết sản phẩm (không bao gồm đã xóa)
router.get("/:id", productController.getProductById);

// POST - thêm sản phẩm
router.post("/", authAdminOrStaff, multiUpload, productController.createProduct);

// PUT - cập nhật sản phẩm
router.put("/:id", authAdminOrStaff, multiUpload, productController.updateProduct);

// DELETE - xóa sản phẩm
router.delete("/:id", authAdminOrStaff, productController.deleteProduct);

// PUT /api/admin/products/:id/featured
router.put("/:id/featured", authAdminOrStaff, productController.toggleFeatured);

// POST - Nhập hàng
router.post("/:id/restock", authAdminOrStaff, productController.restockProduct);



module.exports = router;
