require("dotenv").config();
const express = require("express");
const path = require("path");
const cookieParser = require("cookie-parser");
const logger = require("morgan");
const cors = require("cors");
const helmet = require("helmet");
const multer = require("multer");
const { apiLimiter } = require("./middlewares/rateLimit");
const hideCostPrice = require("./middlewares/hideCostPrice");
const { connectPrisma, prisma } = require("./config/prisma");

// Import các routes (Dùng biến để quản lý cho gọn)
const addressRoutes = require('./routes/address.routes');
const orderRoutes = require("./routes/order.routes");
const statisticsRoutes = require('./routes/statistics.routes');
const notificationRoutes = require("./routes/notification.routes");
const cartRoutes = require('./routes/cart.routes');
const chatSupportRoutes = require('./routes/chatSupport.routes');

// Import middleware for user activity tracking
const { userActivityMiddleware } = require('./middlewares/userActivity');

// Kết nối PostgreSQL (Prisma)
connectPrisma();

const app = express();

app.use((req, res, next) => {
  res.setHeader('ngrok-skip-browser-warning', 'true'); // Ép ngrok bỏ qua trang cảnh báo
  res.setHeader('bypass-tunnel-reminder', 'true'); 
  next();
});

// ⭐ FIX QUAN TRỌNG: Chấp nhận cả /api/comments và /api/comments/
app.set('strict routing', false);

// Biến môi trường
const isProduction = process.env.NODE_ENV === "production";

// Fly.io puts exactly one proxy in front of the app; needed so rate limits see the real client IP.
if (isProduction) app.set("trust proxy", 1);

app.disable("x-powered-by");
app.use(
  helmet({
    // Images in /uploads are loaded by the Store/Admin sites on other origins.
    crossOriginResourcePolicy: { policy: "cross-origin" },
  })
);

if (!isProduction) {
  app.use((req, res, next) => {
    console.log("=> Origin:", req.headers.origin);
    next();
  });
}

const { isAllowedOrigin } = require("./config/corsOrigins");

// --- Cấu hình CORS ---
const corsOptions = {
  origin(origin, callback) {
    if (isAllowedOrigin(origin)) {
      callback(null, true);
    } else {
      console.warn("CORS blocked origin:", origin);
      callback(new Error("Not allowed by CORS"));
    }
  },
  credentials: true,
  methods: "GET,HEAD,PUT,PATCH,POST,DELETE",
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "ngrok-skip-browser-warning",
  ],
};
app.use(cors(corsOptions));

// --- Middleware ---
app.use(logger(isProduction ? "combined" : "dev"));
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: false, limit: "1mb" }));
app.use(cookieParser());

// Cloud health / load-balancer probe (no auth)
app.get("/health", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      ok: true,
      service: "md08-firestore-api",
      db: "up",
      time: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Health check DB error:", err.message);
    res.status(503).json({
      ok: false,
      service: "md08-firestore-api",
      db: "down",
    });
  }
});

app.get("/", (_req, res) => {
  res.json({
    ok: true,
    message: "MD-08 FireStore API",
    health: "/health",
  });
});

// User activity tracking middleware (updates last_activity for online/offline status)
// This middleware tracks user activity on each authenticated API request
app.use(userActivityMiddleware);

// --- Cấu hình Ảnh (Giữ nguyên logic của bạn) ---
const useCloudinary = process.env.USE_CLOUDINARY === "true";
console.log("=> USE_CLOUDINARY:", process.env.USE_CLOUDINARY);
console.log("=> NODE_ENV:", process.env.NODE_ENV);
console.log("=> CLOUDINARY_CLOUD_NAME:", process.env.CLOUDINARY_CLOUD_NAME);

if (isProduction || useCloudinary) {
    console.log("=> ✅ Đang dùng Cloudinary để upload ảnh");
}

const uploadsPath = path.join(__dirname, "tmp", "uploads");
app.use("/uploads", express.static(uploadsPath));
console.log("=> Ảnh đang được lấy tại: ", uploadsPath);

// --- CÁC ROUTES (Sắp xếp lại thứ tự ưu tiên API) ---

app.use("/api", apiLimiter);
app.use("/api", hideCostPrice);

// Many controllers put err.message / stack traces in 500 responses; never send those in production.
if (isProduction) {
  app.use((req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 500 && body && typeof body === "object") {
        body = {
          ...(body.success !== undefined ? { success: false } : {}),
          message: "Lỗi máy chủ. Vui lòng thử lại sau.",
        };
      }
      return json(body);
    };
    next();
  });
}

// 1. Nhóm API AUTH & COMMENT (Phải nằm trên)
app.use("/api/auth", require("./routes/auth.routes"));
app.use("/api/comments", require("./routes/comment.routes"));

// 2. Nhóm route Admin & Staff
app.use("/api/admin", require("./routes/admin.routes"));
app.use("/api/admin/staff", require("./routes/staff.routes"));
app.use("/api/admin", require("./routes/adminUser.routes"));
app.use('/api/admin/statistics', statisticsRoutes);
app.use('/api/admin/finance', require('./routes/finance.routes'));

// 3. Nhóm route Sản phẩm & Danh mục
app.use("/api/products", require("./routes/product.routes"));
app.use("/api/categories", require("./routes/category.routes"));
app.use("/api/origins", require("./routes/origin.routes"));
app.use("/api/packages", require("./routes/package.routes"));
app.use("/api/description-fields", require("./routes/descriptionField.routes"));

// 4. Nhóm route Người dùng & Chức năng
app.use("/api/user", require("./routes/user.routes")); 
app.use("/api/cart", cartRoutes);
app.use("/api/wishlists", require("./routes/wishlist.routes"));
app.use('/api/addresses', addressRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", require("./routes/payment.routes"));
app.use("/api/notifications", notificationRoutes);

// 5. Chat & Upload
app.use("/api/chat", require("./routes/chat.routes"));
app.use("/api/chat-new", require("./routes/chatNew.routes"));
app.use("/api/chat-support", chatSupportRoutes); // New Chat Support System (bot/admin with rooms)
app.use("/api/upload", require("./routes/upload.routes"));

// 6. ⭐ QUAN TRỌNG: Chuyển Route "/" xuống cuối cùng để không chặn API
app.use("/", require("./routes/index"));

// 7. Middleware xử lý 404 cuối cùng
app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: `Đường dẫn ${req.url} không hợp lệ trên server.`
    });
});

// 8. Error handler cuối cùng: không trả stack trace / chi tiết lỗi ra ngoài
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Ảnh quá lớn (tối đa 5MB)."
        : err.code === "LIMIT_FILE_COUNT"
        ? "Quá nhiều ảnh trong một lần tải lên."
        : "Tải ảnh lên không hợp lệ.";
    return res.status(400).json({ success: false, message });
  }
  if (err && err.message === "Not allowed by CORS") {
    return res.status(403).json({ success: false, message: "Origin không được phép." });
  }
  if (err && err.type === "entity.too.large") {
    return res.status(413).json({ success: false, message: "Dữ liệu gửi lên quá lớn." });
  }
  if (err && err.type === "entity.parse.failed") {
    return res.status(400).json({ success: false, message: "Dữ liệu JSON không hợp lệ." });
  }
  console.error("Unhandled error:", err);
  const status = err.status || err.statusCode || 500;
  res.status(status >= 400 && status < 600 ? status : 500).json({
    success: false,
    message: status < 500 && err.expose ? err.message : "Lỗi máy chủ. Vui lòng thử lại sau.",
  });
});

module.exports = app;