const { prisma } = require("../config/prisma");
const {
  serializeComment,
  serializeUser,
  isUuid,
  numberish,
} = require("../utils/serialize");

function assertUuid(id, name = "id") {
  if (!isUuid(id)) {
    const err = new Error(`${name} không hợp lệ`);
    err.status = 400;
    throw err;
  }
}

function mapComment(doc) {
  return serializeComment(doc);
}

function mapAdminComment(doc) {
  const base = serializeComment(doc);
  return {
    ...base,
    product_id: doc.product
      ? {
          _id: doc.product.id,
          id: doc.product.id,
          name: doc.product.name,
          image: doc.product.image,
        }
      : base.product_id,
    user_id: doc.user
      ? serializeUser(doc.user)
      : base.user_id,
  };
}

module.exports = {
  async listByProduct(productId, { page = 1, limit = 10 } = {}) {
    assertUuid(productId, "productId");
    const p = Math.max(1, Number(page) || 1);
    const l = Math.max(1, Math.min(50, Number(limit) || 10));

    const where = { productId };

    const [items, total, agg] = await Promise.all([
      prisma.comment.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              avatarUrl: true,
              role: true,
              status: true,
              createdAt: true,
              updatedAt: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
        skip: (p - 1) * l,
        take: l,
      }),
      prisma.comment.count({ where }),
      prisma.comment.aggregate({
        where,
        _avg: { rating: true },
        _count: { rating: true },
      }),
    ]);

    const ratingAvg = numberish(agg._avg.rating) || 0;
    const ratingCount = agg._count.rating || 0;

    return {
      items: items.map(mapComment),
      pagination: {
        page: p,
        limit: l,
        totalItems: total,
        totalPages: Math.ceil(total / l) || 1,
      },
      summary: {
        ratingAvg: Number(ratingAvg.toFixed(1)),
        ratingCount,
      },
    };
  },

  async create(userId, { productId, product_id, content, rating }) {
    if (!userId) {
      const err = new Error("Thiếu userId");
      err.status = 401;
      throw err;
    }
    const pid = productId || product_id;
    assertUuid(pid, "productId");
    assertUuid(userId, "userId");

    const r = Number(rating);
    if (!(r >= 1 && r <= 5)) {
      const err = new Error("rating phải từ 1 đến 5");
      err.status = 400;
      throw err;
    }

    const product = await prisma.product.findUnique({
      where: { id: pid },
      select: { id: true },
    });
    if (!product) {
      const err = new Error("Sản phẩm không tồn tại");
      err.status = 404;
      throw err;
    }

    const existed = await prisma.comment.findUnique({
      where: {
        productId_userId: { productId: pid, userId },
      },
      select: { id: true },
    });
    if (existed) {
      const e = new Error("Bạn đã đánh giá sản phẩm này");
      e.status = 409;
      e.code = 11000;
      throw e;
    }

    try {
      const doc = await prisma.comment.create({
        data: {
          productId: pid,
          userId,
          rating: r,
          content: (content || "").trim(),
        },
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              avatarUrl: true,
              role: true,
              status: true,
              createdAt: true,
              updatedAt: true,
            },
          },
        },
      });
      return mapComment(doc);
    } catch (err) {
      if (err.code === "P2002") {
        const e = new Error("Bạn đã đánh giá sản phẩm này");
        e.status = 409;
        e.code = 11000;
        throw e;
      }
      throw err;
    }
  },

  async update(userId, commentId, { content, rating }) {
    if (!userId) {
      const err = new Error("Thiếu userId");
      err.status = 401;
      throw err;
    }
    assertUuid(commentId, "commentId");
    assertUuid(userId, "userId");

    const data = {};
    if (typeof content === "string") data.content = content.trim();
    if (rating !== undefined) {
      const r = Number(rating);
      if (!(r >= 1 && r <= 5)) {
        const err = new Error("rating phải từ 1 đến 5");
        err.status = 400;
        throw err;
      }
      data.rating = r;
    }

    const existing = await prisma.comment.findFirst({
      where: { id: commentId, userId },
    });
    if (!existing) {
      const err = new Error("Không tìm thấy comment hoặc bạn không có quyền");
      err.status = 404;
      throw err;
    }

    const doc = await prisma.comment.update({
      where: { id: commentId },
      data,
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            avatarUrl: true,
            role: true,
            status: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });
    return mapComment(doc);
  },

  async remove(userId, commentId) {
    if (!userId) {
      const err = new Error("Thiếu userId");
      err.status = 401;
      throw err;
    }
    assertUuid(commentId, "commentId");
    assertUuid(userId, "userId");

    const doc = await prisma.comment.findFirst({
      where: { id: commentId, userId },
    });
    if (!doc) {
      const err = new Error("Không tìm thấy comment hoặc bạn không có quyền");
      err.status = 404;
      throw err;
    }

    await prisma.comment.delete({ where: { id: commentId } });
    return { success: true };
  },

  async listAll({ page = 1, limit = 20, rating, productId } = {}) {
    const p = Math.max(1, Number(page) || 1);
    const l = Math.max(1, Math.min(100, Number(limit) || 20));
    const where = {};

    if (rating) {
      where.rating = Number(rating);
    }
    if (productId && isUuid(productId)) {
      where.productId = productId;
    }

    const [items, total, allRatings] = await Promise.all([
      prisma.comment.findMany({
        where,
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              phoneNumber: true,
              avatarUrl: true,
              role: true,
              status: true,
              createdAt: true,
              updatedAt: true,
            },
          },
          product: {
            select: { id: true, name: true, image: true },
          },
        },
        orderBy: { createdAt: "desc" },
        skip: (p - 1) * l,
        take: l,
      }),
      prisma.comment.count({ where }),
      prisma.comment.findMany({
        select: { rating: true },
      }),
    ]);

    const summary = {
      avgRating: 0,
      totalReviews: allRatings.length,
      rating5: 0,
      rating4: 0,
      rating3: 0,
      rating2: 0,
      rating1: 0,
    };
    if (allRatings.length) {
      let sum = 0;
      for (const row of allRatings) {
        sum += row.rating;
        if (row.rating === 5) summary.rating5++;
        else if (row.rating === 4) summary.rating4++;
        else if (row.rating === 3) summary.rating3++;
        else if (row.rating === 2) summary.rating2++;
        else if (row.rating === 1) summary.rating1++;
      }
      summary.avgRating = sum / allRatings.length;
    }

    return {
      items: items.map(mapAdminComment),
      pagination: {
        page: p,
        limit: l,
        totalItems: total,
        totalPages: Math.ceil(total / l) || 1,
      },
      summary,
    };
  },

  async adminRemove(commentId) {
    assertUuid(commentId, "commentId");
    try {
      await prisma.comment.delete({ where: { id: commentId } });
      return { success: true };
    } catch (err) {
      if (err.code === "P2025") {
        const e = new Error("Không tìm thấy đánh giá");
        e.status = 404;
        throw e;
      }
      throw err;
    }
  },
};
