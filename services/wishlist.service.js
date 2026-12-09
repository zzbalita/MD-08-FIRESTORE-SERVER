const { prisma } = require("../config/prisma");
const {
  serializeProduct,
  isUuid,
  numberish,
} = require("../utils/serialize");

const PRODUCT_INCLUDE = {
  images: { orderBy: { sortOrder: "asc" } },
  variations: true,
  descriptionValues: true,
};

class WishlistService {
  async getOrCreateWishlist(userId) {
    let wl = await prisma.wishlist.findUnique({
      where: { userId },
      include: {
        items: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!wl) {
      wl = await prisma.wishlist.create({
        data: { userId },
        include: {
          items: { orderBy: { createdAt: "asc" } },
        },
      });
    }
    return wl;
  }

  async enrichProducts(ids) {
    if (!ids?.length) return [];

    const products = await prisma.product.findMany({
      where: { id: { in: ids } },
      include: PRODUCT_INCLUDE,
    });

    const stats = await prisma.comment.groupBy({
      by: ["productId"],
      where: {
        productId: { in: ids },
        rating: { gt: 0 },
      },
      _avg: { rating: true },
      _count: { rating: true },
    });

    const ratingByProduct = Object.fromEntries(
      stats.map((s) => [
        s.productId,
        {
          ratingAvg: Number((numberish(s._avg.rating) ?? 0).toFixed(1)),
          ratingCount: s._count.rating || 0,
        },
      ])
    );

    const pMap = new Map(products.map((p) => [p.id, p]));
    return ids
      .map((id) => {
        const p = pMap.get(id);
        if (!p) return null;
        const r = ratingByProduct[id] || { ratingAvg: 0, ratingCount: 0 };
        return { ...serializeProduct(p), ...r };
      })
      .filter(Boolean);
  }

  async getWishlist(userId) {
    const wl = await this.getOrCreateWishlist(userId);
    const ids = (wl.items || []).map((it) => it.productId);
    const enriched = await this.enrichProducts(ids);
    return { _id: wl.id, id: wl.id, user_id: wl.userId, products: enriched };
  }

  async addProduct(userId, productId) {
    if (!isUuid(productId)) {
      const err = new Error("ID sản phẩm không hợp lệ");
      err.status = 400;
      throw err;
    }
    const product = await prisma.product.findUnique({
      where: { id: productId },
    });
    if (!product) {
      const err = new Error("Không tìm thấy sản phẩm");
      err.status = 404;
      throw err;
    }

    const wl = await this.getOrCreateWishlist(userId);

    await prisma.wishlistItem.upsert({
      where: {
        wishlistId_productId: {
          wishlistId: wl.id,
          productId: product.id,
        },
      },
      create: {
        wishlistId: wl.id,
        productId: product.id,
      },
      update: {},
    });

    return this.getWishlist(userId);
  }

  async removeProduct(userId, productId) {
    if (!isUuid(productId)) {
      const err = new Error("ID sản phẩm không hợp lệ");
      err.status = 400;
      throw err;
    }

    const wl = await this.getOrCreateWishlist(userId);
    await prisma.wishlistItem.deleteMany({
      where: { wishlistId: wl.id, productId },
    });

    return this.getWishlist(userId);
  }

  async isInWishlist(userId, productId) {
    if (!isUuid(productId) || !isUuid(userId)) return false;

    const wl = await prisma.wishlist.findUnique({ where: { userId } });
    if (!wl) return false;

    const item = await prisma.wishlistItem.findUnique({
      where: {
        wishlistId_productId: {
          wishlistId: wl.id,
          productId,
        },
      },
    });
    return !!item;
  }
}

module.exports = new WishlistService();
