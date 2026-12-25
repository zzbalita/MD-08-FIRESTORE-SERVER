const { packagePrice } = require('./packagePrice');
/**
 * API compatibility helpers for Mongo → Prisma migration.
 * Clients historically expect `_id` and Vietnamese status strings.
 */

const PRODUCT_STATUS_TO_VN = {
  on_sale: "Đang bán",
  out_of_stock: "Hết hàng",
  discontinued: "Ngừng bán",
  deleted: "Đã xóa",
};

const VN_TO_PRODUCT_STATUS = {
  "Đang bán": "on_sale",
  "Hết hàng": "out_of_stock",
  "Ngừng bán": "discontinued",
  "Đã xóa": "deleted",
  on_sale: "on_sale",
  out_of_stock: "out_of_stock",
  discontinued: "discontinued",
  deleted: "deleted",
};

const VISIBILITY_TO_VN = {
  visible: "Hiển thị",
  hidden: "Ẩn",
};

const VN_TO_VISIBILITY = {
  "Hiển thị": "visible",
  "Ẩn": "hidden",
  visible: "visible",
  hidden: "hidden",
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(id) {
  return typeof id === "string" && UUID_RE.test(id);
}

/** Accept UUID or legacy ObjectId-looking strings for guest checks */
function isRegisteredUserId(id) {
  return isUuid(id);
}

function toProductStatus(value) {
  if (!value) return "on_sale";
  return VN_TO_PRODUCT_STATUS[value] || VN_TO_PRODUCT_STATUS[String(value).trim()] || "on_sale";
}

function productStatusLabel(status) {
  return PRODUCT_STATUS_TO_VN[status] || status || "Đang bán";
}

function toVisibility(value) {
  if (!value) return "visible";
  return VN_TO_VISIBILITY[value] || VN_TO_VISIBILITY[String(value).trim()] || "visible";
}

function visibilityLabel(status) {
  return VISIBILITY_TO_VN[status] || status || "Hiển thị";
}

/**
 * Flatten Prisma product (+ relations) into the old Mongo-shaped JSON.
 */
function serializeProduct(product) {
  if (!product) return null;
  const id = product.id;
  const images = Array.isArray(product.images)
    ? product.images.map((img) => (typeof img === "string" ? img : img.url)).filter(Boolean)
    : [];
  const variations = Array.isArray(product.variations)
    ? product.variations.map((v) => ({
        package: v.packageName || v.package,
        price: packagePrice(product.price, v.packageName || v.package),
        quantity: v.quantity,
        _id: v.id,
        id: v.id,
      }))
    : [];
  const description = Array.isArray(product.descriptionValues)
    ? product.descriptionValues.map((d) => ({
        field: d.fieldName || d.field,
        value: d.value,
        _id: d.id,
        id: d.id,
      }))
    : Array.isArray(product.description)
      ? product.description
      : [];

  return {
    _id: id,
    id,
    name: product.name,
    image: product.image,
    images,
    description,
    price: numberish(product.price),
    quantity: product.quantity ?? 0,
    sold: product.sold ?? 0,
    category: product.categoryName ?? product.category?.name ?? product.category ?? null,
    origin: product.originName ?? product.origin?.name ?? product.origin ?? null,
    category_id: product.categoryId ?? null,
    origin_id: product.originId ?? null,
    variations,
    status: productStatusLabel(product.status),
    is_featured: product.isFeatured ?? product.is_featured ?? false,
    isDeleted: product.isDeleted ?? false,
    deletedAt: product.deletedAt ?? null,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}

function serializeUser(user, { includePassword = false } = {}) {
  if (!user) return null;
  const id = user.id;
  const out = {
    _id: id,
    id,
    full_name: user.fullName ?? user.full_name,
    date_of_birth: user.dateOfBirth ?? user.date_of_birth,
    gender: user.gender,
    phone_number: user.phoneNumber ?? user.phone_number,
    street: user.street,
    ward: user.ward,
    district: user.district,
    province: user.province,
    avatar_url: user.avatarUrl ?? user.avatar_url,
    google_id: user.googleId ?? user.google_id,
    role: user.role,
    status: user.status,
    is_account_locked: user.isAccountLocked ?? user.is_account_locked ?? false,
    is_online: user.isOnline ?? user.is_online ?? false,
    last_seen: user.lastSeen ?? user.last_seen,
    socket_id: user.socketId ?? user.socket_id,
    created_at: user.createdAt ?? user.created_at,
    updated_at: user.updatedAt ?? user.updated_at,
  };
  if (includePassword) out.password = user.password;
  return out;
}

function serializeAdmin(admin) {
  if (!admin) return null;
  const id = admin.id;
  return {
    _id: id,
    id,
    username: admin.username,
    name: admin.name,
    email: admin.email,
    phone: admin.phone,
    role: admin.role,
    createdAt: admin.createdAt,
  };
}

function serializeStaff(staff) {
  if (!staff) return null;
  const id = staff.id;
  return {
    _id: id,
    id,
    staffCode: staff.staffCode ?? null,
    staff_code: staff.staffCode ?? null,
    username: staff.username,
    name: staff.name,
    email: staff.email,
    phone: staff.phone,
    role: staff.role,
    status: staff.status,
    createdAt: staff.createdAt,
  };
}

function serializeLookup(row) {
  if (!row) return null;
  const id = row.id;
  return {
    _id: id,
    id,
    name: row.name,
    slug: row.slug ?? undefined,
    status: visibilityLabel(row.status),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function serializeAddress(addr) {
  if (!addr) return null;
  const id = addr.id;
  return {
    _id: id,
    id,
    user_id: addr.userId ?? addr.user_id,
    full_name: addr.fullName ?? addr.full_name,
    phone_number: addr.phoneNumber ?? addr.phone_number,
    province: addr.province,
    district: addr.district,
    ward: addr.ward,
    street: addr.street,
    is_default: addr.isDefault ?? addr.is_default ?? false,
    createdAt: addr.createdAt,
    updatedAt: addr.updatedAt,
  };
}

function serializeOrder(order) {
  if (!order) return null;
  const id = order.id;
  const items = Array.isArray(order.items)
    ? order.items.map((it) => ({
        _id: it.id,
        id: it.id,
        product_id: it.productId ?? it.product_id,
        name: it.name,
        image: it.image,
        package: it.packageName ?? it.package,
        quantity: it.quantity,
        price: numberish(it.price),
      }))
    : [];

  const user =
    order.user && typeof order.user === "object"
      ? serializeUser(order.user)
      : order.userId ?? order.user_id;

  return {
    _id: id,
    id,
    user_id: user,
    items,
    address: {
      full_name: order.shipFullName ?? order.address?.full_name,
      phone_number: order.shipPhoneNumber ?? order.address?.phone_number,
      province: order.shipProvince ?? order.address?.province,
      district: order.shipDistrict ?? order.address?.district,
      ward: order.shipWard ?? order.address?.ward,
      street: order.shipStreet ?? order.address?.street,
    },
    shipping_fee: numberish(order.shippingFee ?? order.shipping_fee),
    payment_method: order.paymentMethod ?? order.payment_method,
    total_amount: numberish(order.totalAmount ?? order.total_amount),
    status: order.status,
    handled_by: order.handledById
      ? {
          id: order.handledById,
          code: order.handledByCode ?? null,
          name: order.handledByName ?? null,
          role: order.handledByRole ?? null,
        }
      : null,
    handledById: order.handledById ?? null,
    handledByCode: order.handledByCode ?? null,
    handledByName: order.handledByName ?? null,
    handledByRole: order.handledByRole ?? null,
    payment_info: {
      transaction_id: order.paymentTransactionId ?? order.payment_info?.transaction_id,
      pay_type: order.paymentPayType ?? order.payment_info?.pay_type,
      momo_response: order.paymentMomoResponse ?? order.payment_info?.momo_response,
    },
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function serializeComment(comment) {
  if (!comment) return null;
  const id = comment.id;
  return {
    _id: id,
    id,
    product_id: comment.productId ?? comment.product_id,
    user_id:
      comment.user && typeof comment.user === "object"
        ? serializeUser(comment.user)
        : comment.userId ?? comment.user_id,
    rating: comment.rating,
    content: comment.content,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
  };
}

function serializeNotification(n) {
  if (!n) return null;
  const id = n.id;
  return {
    _id: id,
    id,
    user_id: n.userId ?? n.user_id,
    type: n.type,
    title: n.title,
    message: n.message,
    order_id: n.orderId ?? n.order_id,
    image: n.image,
    productName: n.productName ?? n.product_name,
    read: n.read,
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
  };
}

function serializeCart(cart) {
  if (!cart) return null;
  const id = cart.id;
  const items = Array.isArray(cart.items)
    ? cart.items.map((it) => ({
        _id: it.id,
        id: it.id,
        product_id: it.product
          ? serializeProduct(it.product)
          : it.productId ?? it.product_id,
        name: it.name,
        image: it.image,
        package: it.packageName ?? it.package,
        quantity: it.quantity,
        price: it.product ? packagePrice(it.product.price, it.packageName ?? it.package) : numberish(it.price),
      }))
    : [];
  return {
    _id: id,
    id,
    user_id: cart.userId ?? cart.user_id,
    items,
    createdAt: cart.createdAt,
    updatedAt: cart.updatedAt,
  };
}

function numberish(v) {
  if (v == null) return v;
  if (typeof v === "number") return v;
  if (typeof v === "object" && typeof v.toNumber === "function") return v.toNumber();
  const n = Number(v);
  return Number.isNaN(n) ? v : n;
}

function pickProductId(item) {
  if (!item) return null;
  const raw = item.product_id ?? item.productId;
  if (!raw) return null;
  if (typeof raw === "string") return raw;
  return raw.id || raw._id || null;
}

module.exports = {
  isUuid,
  isRegisteredUserId,
  toProductStatus,
  productStatusLabel,
  toVisibility,
  visibilityLabel,
  serializeProduct,
  serializeUser,
  serializeAdmin,
  serializeStaff,
  serializeLookup,
  serializeAddress,
  serializeOrder,
  serializeComment,
  serializeNotification,
  serializeCart,
  numberish,
  pickProductId,
  PRODUCT_STATUS_TO_VN,
  VN_TO_PRODUCT_STATUS,
};
