const fs = require("fs");
const jwt = require("jsonwebtoken");
const cloudinary = require("../utils/cloudinary");
const { prisma } = require("../config/prisma");
const {
  serializeProduct,
  toProductStatus,
  isUuid,
} = require("../utils/serialize");

const useCloudinary = process.env.USE_CLOUDINARY === "true";

const PRODUCT_INCLUDE = {
  images: { orderBy: { sortOrder: "asc" } },
  variations: { orderBy: { createdAt: "asc" } },
  descriptionValues: { orderBy: { createdAt: "asc" } },
};

function getImageUrl(file) {
  if (useCloudinary) return file.path;
  return `/uploads/${file.filename}`;
}

function deleteTempFiles(files) {
  if (!useCloudinary) return;
  const fileList = Array.isArray(files) ? files : [files];
  fileList.forEach((file) => {
    if (file && file.path) {
      fs.unlink(file.path, (err) => {
        if (err) console.error("Lỗi khi xoá tệp tạm thời (Cloudinary mode):", err);
      });
    }
  });
}

function extractPublicId(url) {
  const parts = url.split("/");
  const filename = parts.pop().split(".")[0];
  return `firestore/${filename}`;
}

function statusFromQuantity(quantity, currentStatus) {
  if (currentStatus === "discontinued" || currentStatus === "deleted") {
    return currentStatus;
  }
  return quantity <= 0 ? "out_of_stock" : "on_sale";
}

async function resolveCategory(name) {
  if (!name || !String(name).trim()) {
    return { categoryId: null, categoryName: null };
  }
  const categoryName = String(name).trim();
  const cat = await prisma.category.findFirst({
    where: { name: { equals: categoryName, mode: "insensitive" } },
  });
  return { categoryId: cat?.id ?? null, categoryName };
}

async function resolveOrigin(name) {
  if (name === undefined || name === null) {
    return { originId: null, originName: null };
  }
  const originName = String(name).trim();
  if (!originName) return { originId: null, originName: "" };
  const origin = await prisma.origin.findFirst({
    where: { name: { equals: originName, mode: "insensitive" } },
  });
  return { originId: origin?.id ?? null, originName };
}

async function resolvePackage(packageName) {
  const name = String(packageName).trim();
  const pkg = await prisma.package.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
  });
  return { packageId: pkg?.id ?? null, packageName: name };
}

async function resolveDescriptionField(fieldName) {
  const name = String(fieldName).trim();
  const field = await prisma.descriptionField.findFirst({
    where: { name: { equals: name, mode: "insensitive" } },
  });
  return { descriptionFieldId: field?.id ?? null, fieldName: name };
}

async function buildVariationCreates(variations) {
  const creates = [];
  for (const v of variations) {
    const resolved = await resolvePackage(v.package);
    creates.push({ ...resolved, quantity: Number(v.quantity) || 0 });
  }
  return creates;
}

async function buildDescriptionCreates(description) {
  const creates = [];
  for (const d of description) {
    const resolved = await resolveDescriptionField(d.field);
    creates.push({ ...resolved, value: d.value ?? "" });
  }
  return creates;
}

async function getRatingsForProducts(productIds) {
  if (!productIds.length) return {};
  const groups = await prisma.comment.groupBy({
    by: ["productId"],
    where: { productId: { in: productIds } },
    _avg: { rating: true },
    _count: { _all: true },
  });
  return Object.fromEntries(
    groups.map((g) => [
      g.productId,
      {
        ratingAvg: Number((g._avg.rating || 0).toFixed(1)),
        ratingCount: g._count._all || 0,
      },
    ])
  );
}

async function syncStock(productId, preferredStatus) {
  const vars = await prisma.productVariation.findMany({
    where: { productId },
  });
  const total = vars.reduce((sum, v) => sum + Number(v.quantity || 0), 0);
  const base =
    preferredStatus != null
      ? preferredStatus
      : (
          await prisma.product.findUnique({
            where: { id: productId },
            select: { status: true },
          })
        )?.status;
  const status = statusFromQuantity(total, base);
  return prisma.product.update({
    where: { id: productId },
    data: { quantity: total, status },
    include: PRODUCT_INCLUDE,
  });
}

function withRatings(product, rating = { ratingAvg: 0, ratingCount: 0 }) {
  return {
    ...serializeProduct(product),
    ratingAvg: rating.ratingAvg ?? 0,
    ratingCount: rating.ratingCount ?? 0,
  };
}

// =======================================================
// Search
// =======================================================
exports.searchProducts = async (req, res) => {
  try {
    const { q, name, category, sort, featured } = req.query;
    const where = { isDeleted: false };

    if (q) {
      where.name = { contains: q, mode: "insensitive" };
    } else if (name) {
      where.name = { contains: name, mode: "insensitive" };
    }

    if (category) {
      where.categoryName = { equals: category, mode: "insensitive" };
    }

    if (featured !== undefined && featured !== "") {
      where.isFeatured = featured === "true";
    }

    let orderBy = { createdAt: "desc" };
    if (sort === "name_asc") orderBy = { name: "asc" };
    if (sort === "name_desc") orderBy = { name: "desc" };
    if (sort === "price_asc") orderBy = { price: "asc" };
    if (sort === "price_desc") orderBy = { price: "desc" };

    const products = await prisma.product.findMany({
      where,
      orderBy,
      include: PRODUCT_INCLUDE,
    });

    res.json(products.map(serializeProduct));
  } catch (err) {
    console.error("Lỗi khi tìm kiếm:", err);
    res.status(500).json({ message: "Lỗi server khi tìm kiếm" });
  }
};

// Lấy tất cả sản phẩm
exports.getAllProducts = async (req, res) => {
  try {
    const where = { isDeleted: false };

    if (req.query.featured === "true") {
      where.isFeatured = true;
    }
    if (req.query.category) {
      where.categoryName = { equals: req.query.category, mode: "insensitive" };
    }
    if (req.query.name) {
      where.name = { contains: req.query.name, mode: "insensitive" };
    }

    const products = await prisma.product.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: PRODUCT_INCLUDE,
    });

    if (products.length === 0) {
      return res.status(404).json({
        message: "Không tìm thấy sản phẩm phù hợp với yêu cầu tìm kiếm.",
      });
    }

    const ratings = await getRatingsForProducts(products.map((p) => p.id));
    res.json(
      products.map((p) =>
        withRatings(p, ratings[p.id] || { ratingAvg: 0, ratingCount: 0 })
      )
    );
  } catch (err) {
    console.error("Lỗi khi lấy danh sách sản phẩm:", err);
    res.status(500).json({ message: "Lỗi server khi lấy sản phẩm" });
  }
};

// Lấy sản phẩm theo ID
exports.getProductById = async (req, res) => {
  try {
    const id = req.params.id;
    if (!isUuid(id)) {
      return res.status(404).json({ message: "Không tìm thấy sản phẩm" });
    }

    let product = await prisma.product.findFirst({
      where: { id, isDeleted: false },
      include: PRODUCT_INCLUDE,
    });
    if (!product) {
      return res.status(404).json({ message: "Không tìm thấy sản phẩm" });
    }

    product = await syncStock(product.id, product.status);

    const ratingAgg = await prisma.comment.aggregate({
      where: { productId: product.id },
      _avg: { rating: true },
      _count: { _all: true },
    });
    const ratingAvg = Number((ratingAgg._avg.rating || 0).toFixed(1));
    const ratingCount = ratingAgg._count._all || 0;

    let isFavorite = false;
    try {
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith("Bearer ")) {
        const token = authHeader.split(" ")[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        if (decoded?.userId && isUuid(decoded.userId)) {
          const fav = await prisma.wishlistItem.findFirst({
            where: {
              productId: product.id,
              wishlist: { userId: decoded.userId },
            },
          });
          isFavorite = !!fav;
        }
      }
    } catch (_) {
      isFavorite = false;
    }

    const hasOrder = await prisma.orderItem.findFirst({
      where: { productId: product.id },
      select: { id: true },
    });

    return res.json({
      ...serializeProduct(product),
      ratingAvg,
      ratingCount,
      isFavorite,
      hasOrders: !!hasOrder,
    });
  } catch (err) {
    console.error("Lỗi khi lấy sản phẩm:", err);
    res.status(500).json({ message: "Lỗi server khi lấy sản phẩm" });
  }
};

// Thêm sản phẩm mới
exports.createProduct = async (req, res) => {
  const {
    name,
    price,
    import_price,
    category,
    origin,
    description,
    variations: variationsRaw,
  } = req.body;

  let imageFile = req.files?.image?.[0];
  let extraImgFiles = req.files?.images || [];

  try {
    if (!name || !category) {
      return res.status(400).json({ message: "Tên và danh mục là bắt buộc." });
    }

    const priceNum = Number(price);
    if (!price || isNaN(priceNum) || priceNum <= 0) {
      return res.status(400).json({ message: "Giá phải là số dương." });
    }

    const importPriceNum = Number(import_price);
    if (!import_price || isNaN(importPriceNum) || importPriceNum <= 0) {
      return res.status(400).json({ message: "Giá nhập phải là số dương." });
    }

    let parsedDescription = [];
    if (description) {
      try {
        parsedDescription =
          typeof description === "string" ? JSON.parse(description) : description;
        const ok =
          Array.isArray(parsedDescription) &&
          parsedDescription.every((d) => d.field && d.value);
        if (!ok) throw new Error();
      } catch {
        return res.status(400).json({ message: "Trường description không hợp lệ." });
      }
    }

    let variations = [];
    if (variationsRaw) {
      try {
        variations =
          typeof variationsRaw === "string"
            ? JSON.parse(variationsRaw)
            : variationsRaw;
        const ok =
          Array.isArray(variations) &&
          variations.every((v) => v.package && !isNaN(v.quantity));
        if (!ok) throw new Error();
      } catch {
        return res.status(400).json({ message: "Trường variations không hợp lệ." });
      }
    }

    const totalQuantity = variations.reduce(
      (sum, v) => sum + Number(v.quantity),
      0
    );
    let statusValue = req.body.status || "Đang bán";
    if (statusValue !== "Ngừng bán" && toProductStatus(statusValue) !== "discontinued") {
      statusValue = totalQuantity <= 0 ? "Hết hàng" : "Đang bán";
    }

    const bodyImageUrl =
      typeof req.body.image === "string" && req.body.image.trim()
        ? req.body.image.trim()
        : null;

    if (!imageFile && !bodyImageUrl) {
      return res.status(400).json({ message: "Phải có ảnh đại diện (image)." });
    }

    const imageURL = imageFile ? getImageUrl(imageFile) : bodyImageUrl;

    if (extraImgFiles.length > 6) {
      return res.status(400).json({ message: "Tối đa 6 ảnh bổ sung." });
    }

    const images = extraImgFiles.map((file) => getImageUrl(file));
    const { categoryId, categoryName } = await resolveCategory(category);
    const { originId, originName } = await resolveOrigin(origin ?? "");
    const variationCreates = await buildVariationCreates(variations);
    const descriptionCreates = await buildDescriptionCreates(parsedDescription);

    const product = await prisma.product.create({
      data: {
        name: name.trim(),
        image: imageURL,
        price: priceNum,
        importPrice: importPriceNum,
        quantity: totalQuantity,
        categoryId,
        categoryName,
        originId,
        originName,
        status: toProductStatus(statusValue),
        isFeatured:
          req.body.is_featured === "true" || req.body.is_featured === true,
        images: {
          create: images.map((url, i) => ({ url, sortOrder: i })),
        },
        variations: { create: variationCreates },
        descriptionValues: { create: descriptionCreates },
      },
      include: PRODUCT_INCLUDE,
    });

    res.status(201).json(serializeProduct(product));
  } catch (err) {
    console.error("Lỗi khi tạo sản phẩm:", err);
    res.status(500).json({ message: `Không thể tạo sản phẩm: ${err.message}` });
  } finally {
    deleteTempFiles(imageFile);
    deleteTempFiles(extraImgFiles);
  }
};

// Cập nhật sản phẩm
exports.updateProduct = async (req, res) => {
  const files = {
    image: req.files?.image?.[0],
    images: req.files?.images || [],
  };

  try {
    const id = req.params.id;
    if (!isUuid(id)) {
      return res.status(404).json({ message: "Sản phẩm không tồn tại." });
    }

    const product = await prisma.product.findUnique({
      where: { id },
      include: PRODUCT_INCLUDE,
    });
    if (!product) {
      return res.status(404).json({ message: "Sản phẩm không tồn tại." });
    }

    const data = {};
    let replaceVariations = null;
    let replaceDescriptions = null;
    let nextQuantity;

    if (req.body.name) data.name = req.body.name;

    if (req.body.price) {
      const priceNum = Number(req.body.price);
      if (isNaN(priceNum) || priceNum <= 0) {
        return res.status(400).json({ message: "Giá phải là số dương." });
      }
      data.price = priceNum;
    }

    if (req.body.category) {
      const resolved = await resolveCategory(req.body.category);
      data.categoryId = resolved.categoryId;
      data.categoryName = resolved.categoryName;
    }

    if (req.body.origin !== undefined) {
      const resolved = await resolveOrigin(req.body.origin);
      data.originId = resolved.originId;
      data.originName = resolved.originName;
    }

    let nextStatus = product.status;
    if (req.body.status) {
      nextStatus = toProductStatus(req.body.status);
      data.status = nextStatus;
    }

    if (typeof req.body.is_featured !== "undefined") {
      data.isFeatured =
        req.body.is_featured === "true" || req.body.is_featured === true;
    }

    if (req.body.import_price) {
      const importPriceNum = Number(req.body.import_price);
      if (!importPriceNum || isNaN(importPriceNum) || importPriceNum <= 0) {
        return res.status(400).json({ message: "Giá nhập phải là số dương." });
      }
      data.importPrice = importPriceNum;
    }

    if (req.body.description) {
      try {
        const parsed =
          typeof req.body.description === "string"
            ? JSON.parse(req.body.description)
            : req.body.description;
        if (!Array.isArray(parsed)) {
          return res.status(400).json({ message: "Mô tả phải là mảng." });
        }
        replaceDescriptions = await buildDescriptionCreates(parsed);
      } catch {
        return res.status(400).json({ message: "Mô tả không hợp lệ." });
      }
    }

    if (req.body.variations) {
      try {
        const parsedVariations =
          typeof req.body.variations === "string"
            ? JSON.parse(req.body.variations)
            : req.body.variations;
        if (!Array.isArray(parsedVariations)) {
          return res.status(400).json({ message: "Variations phải là mảng." });
        }
        for (const v of parsedVariations) {
          if (!v.package || isNaN(v.quantity)) {
            return res.status(400).json({ message: "Variation thiếu thông tin." });
          }
        }
        replaceVariations = await buildVariationCreates(parsedVariations);
        nextQuantity = parsedVariations.reduce(
          (sum, v) => sum + Number(v.quantity || 0),
          0
        );
        data.quantity = nextQuantity;
      } catch {
        return res.status(400).json({ message: "Variations không hợp lệ." });
      }
    }

    if (typeof nextQuantity !== "undefined") {
      if (nextStatus !== "discontinued") {
        data.status = statusFromQuantity(nextQuantity, nextStatus);
      }
    }

    if (files.image) {
      const newImage = getImageUrl(files.image);
      data.image = newImage;
      if (useCloudinary && product.image?.includes("res.cloudinary.com")) {
        try {
          await cloudinary.uploader.destroy(extractPublicId(product.image));
        } catch (err) {
          console.error("Không thể xoá ảnh đại diện cũ:", err.message);
        }
      }
    } else if (req.body.imageMode === "keep") {
      data.image = product.image;
    } else {
      data.image = "";
    }

    const existingUrls = (product.images || []).map((img) => img.url);
    let updatedImages = [...existingUrls];

    if (req.body.imagesToRemove) {
      let imagesToRemove = [];
      try {
        imagesToRemove = JSON.parse(req.body.imagesToRemove);
      } catch {
        return res.status(400).json({ message: "imagesToRemove không hợp lệ." });
      }

      updatedImages = updatedImages.filter((img) => !imagesToRemove.includes(img));

      if (useCloudinary) {
        for (const imgUrl of imagesToRemove) {
          try {
            await cloudinary.uploader.destroy(extractPublicId(imgUrl));
          } catch (err) {
            console.error("Không thể xoá ảnh:", err.message);
          }
        }
      }
    }

    if (files.images.length > 0) {
      const newImages = files.images.map((file) => getImageUrl(file));
      if (req.body.imagesMode === "append") {
        updatedImages = [...updatedImages, ...newImages];
      } else {
        updatedImages = newImages;
      }
    }

    const imagesChanged =
      !!req.body.imagesToRemove ||
      files.images.length > 0 ||
      req.body.imagesMode;

    const updated = await prisma.$transaction(async (tx) => {
      if (imagesChanged) {
        await tx.productImage.deleteMany({ where: { productId: id } });
        if (updatedImages.length) {
          await tx.productImage.createMany({
            data: updatedImages.map((url, i) => ({
              productId: id,
              url,
              sortOrder: i,
            })),
          });
        }
      }

      if (replaceVariations) {
        await tx.productVariation.deleteMany({ where: { productId: id } });
        if (replaceVariations.length) {
          await tx.productVariation.createMany({
            data: replaceVariations.map((v) => ({ ...v, productId: id })),
          });
        }
      }

      if (replaceDescriptions) {
        await tx.productDescriptionValue.deleteMany({
          where: { productId: id },
        });
        if (replaceDescriptions.length) {
          await tx.productDescriptionValue.createMany({
            data: replaceDescriptions.map((d) => ({ ...d, productId: id })),
          });
        }
      }

      return tx.product.update({
        where: { id },
        data,
        include: PRODUCT_INCLUDE,
      });
    });

    res.json(serializeProduct(updated));
  } catch (err) {
    console.error("Lỗi cập nhật sản phẩm:", err);
    res.status(500).json({ message: "Không thể cập nhật sản phẩm." });
  } finally {
    deleteTempFiles(files.image);
    deleteTempFiles(files.images);
  }
};

// Soft delete
exports.deleteProduct = async (req, res) => {
  try {
    const id = req.params.id;
    if (!isUuid(id)) {
      return res.status(404).json({ message: "Sản phẩm không tồn tại." });
    }

    const product = await prisma.product.findUnique({ where: { id } });
    if (!product) {
      return res.status(404).json({ message: "Sản phẩm không tồn tại." });
    }

    await prisma.product.update({
      where: { id },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
        status: "deleted",
      },
    });

    res.json({ message: "Đã xoá sản phẩm" });
  } catch (err) {
    console.error("Lỗi khi xoá sản phẩm:", err);
    res.status(400).json({ message: "Không thể xoá sản phẩm" });
  }
};

// Include deleted (order history)
exports.getProductByIdIncludeDeleted = async (req, res) => {
  try {
    const id = req.params.id;
    if (!isUuid(id)) {
      return res.status(404).json({ message: "Không tìm thấy sản phẩm" });
    }

    const product = await prisma.product.findUnique({
      where: { id },
      include: PRODUCT_INCLUDE,
    });
    if (!product) {
      return res.status(404).json({ message: "Không tìm thấy sản phẩm" });
    }

    res.json(serializeProduct(product));
  } catch (err) {
    console.error("Lỗi khi lấy sản phẩm:", err);
    res.status(500).json({ message: "Lỗi server khi lấy sản phẩm" });
  }
};

exports.toggleFeatured = async (req, res) => {
  const { id } = req.params;

  if (!isUuid(id)) {
    return res.status(400).json({ message: "ID sản phẩm không hợp lệ." });
  }

  try {
    const product = await prisma.product.findUnique({ where: { id } });
    if (!product) {
      return res.status(404).json({ message: "Không tìm thấy sản phẩm." });
    }

    const updated = await prisma.product.update({
      where: { id },
      data: { isFeatured: !product.isFeatured },
    });

    res.json({
      message: "Cập nhật trạng thái nổi bật thành công.",
      is_featured: updated.isFeatured,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Lỗi server." });
  }
};

exports.getRelatedProductsByCategory = async (req, res) => {
  const { category, exclude } = req.query;

  try {
    const where = {
      isDeleted: false,
      categoryName: category
        ? { equals: category, mode: "insensitive" }
        : undefined,
    };
    if (exclude && isUuid(exclude)) {
      where.id = { not: exclude };
    }

    const products = await prisma.product.findMany({
      where,
      take: 8,
      include: PRODUCT_INCLUDE,
    });

    res.json(products.map(serializeProduct));
  } catch (error) {
    res.status(500).json({ message: "Lỗi khi lấy sản phẩm liên quan" });
  }
};

// Nhập hàng
exports.restockProduct = async (req, res) => {
  try {
    const { id } = req.params;
    if (!isUuid(id)) {
      return res.status(404).json({ message: "Sản phẩm không tồn tại." });
    }

    const { items, quantity, allowNew = false, import_price } = req.body;

    const product = await prisma.product.findUnique({
      where: { id },
      include: PRODUCT_INCLUDE,
    });
    if (!product) {
      return res.status(404).json({ message: "Sản phẩm không tồn tại." });
    }

    const data = {};
    if (import_price !== undefined) {
      const newImportPrice = Number(import_price);
      if (!isNaN(newImportPrice) && newImportPrice > 0) {
        data.importPrice = newImportPrice;
      } else {
        return res.status(400).json({ message: "Giá nhập phải là số dương." });
      }
    }

    const hasVariations =
      Array.isArray(product.variations) && product.variations.length > 0;

    if (hasVariations) {
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({
          message:
            "Sản phẩm có biến thể. Hãy gửi 'items: [{package,quantity}]' để nhập hàng.",
        });
      }

      for (const it of items) {
        const addQty = Number(it.quantity);
        if (!it.package || !Number.isFinite(addQty) || addQty <= 0) {
          return res
            .status(400)
            .json({ message: "Mỗi item cần package và quantity > 0." });
        }

        const existing = product.variations.find(
          (v) =>
            v.packageName.toLowerCase() === String(it.package).trim().toLowerCase()
        );

        if (existing) {
          await prisma.productVariation.update({
            where: { id: existing.id },
            data: { quantity: existing.quantity + addQty },
          });
        } else if (allowNew) {
          const resolved = await resolvePackage(it.package);
          await prisma.productVariation.create({
            data: {
              productId: id,
              ...resolved,
              quantity: addQty,
            },
          });
        } else {
          return res.status(400).json({
            message: `Quy cách ${it.package} chưa tồn tại. Bật 'allowNew' để tự thêm.`,
          });
        }
      }
    } else {
      const addQty = Number(quantity);
      if (!Number.isFinite(addQty) || addQty <= 0) {
        return res.status(400).json({
          message:
            "Truyền 'quantity' là số dương để nhập hàng cho sản phẩm không có biến thể.",
        });
      }
      data.quantity = Number(product.quantity || 0) + addQty;
      if (product.status !== "discontinued") {
        data.status = statusFromQuantity(data.quantity, product.status);
      }
    }

    if (Object.keys(data).length) {
      await prisma.product.update({ where: { id }, data });
    }

    // Trigger syncs qty/status when variations change; re-read after sync
    const refreshed = hasVariations
      ? await syncStock(id, product.status)
      : await prisma.product.findUnique({
          where: { id },
          include: PRODUCT_INCLUDE,
        });

    return res.json(serializeProduct(refreshed));
  } catch (err) {
    console.error("Lỗi nhập hàng:", err);
    return res.status(500).json({ message: "Không thể nhập hàng." });
  }
};

exports.getNewestProducts = async (req, res) => {
  try {
    const { limit = 5, category } = req.query;
    const where = {
      isDeleted: false,
      status: "on_sale",
    };

    if (category) {
      where.categoryName = { equals: category, mode: "insensitive" };
    }

    const products = await prisma.product.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: parseInt(limit, 10) || 5,
      include: PRODUCT_INCLUDE,
    });

    const ratings = await getRatingsForProducts(products.map((p) => p.id));
    res.json(
      products.map((p) =>
        withRatings(p, ratings[p.id] || { ratingAvg: 0, ratingCount: 0 })
      )
    );
  } catch (error) {
    console.error("Lỗi khi lấy sản phẩm mới nhất:", error);
    res.status(500).json({ message: "Lỗi khi lấy sản phẩm mới nhất" });
  }
};
