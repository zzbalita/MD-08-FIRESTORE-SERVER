const crypto = require("crypto");
const moment = require("moment");
const { prisma } = require("../config/prisma");
const vnpayConfig = require("../config/vnPayConfig");
const { isUuid } = require("../utils/serialize");
const { priceOrderItems, PricingError } = require("../utils/orderPricing");

class VNPayService {
  constructor() {
    this._initialized = false;
  }

  _ensureInitialized() {
    if (this._initialized) return;
    this.vnp_TmnCode = vnpayConfig.VNP_TMN_CODE;
    this.vnp_HashSecret = vnpayConfig.VNP_HASH_SECRET;
    this.vnp_Url = vnpayConfig.VNP_URL;
    this.vnp_ReturnUrl = vnpayConfig.VNP_RETURN_URL;
    this._initialized = true;
  }

  createPaymentUrl = async (paymentData) => {
    this._ensureInitialized();
    if (!this.vnp_TmnCode || !this.vnp_HashSecret) {
      return { success: false, message: "Thanh toán VNPay chưa được cấu hình." };
    }
    try {
      const { ipAddr, order_details, user_id } = paymentData;

      if (!user_id || !isUuid(user_id)) {
        return { success: false, message: "user_id không hợp lệ" };
      }

      const shippingAddress = order_details?.shippingAddress || {};
      let priced;
      try {
        priced = await priceOrderItems(order_details?.items);
      } catch (e) {
        if (e instanceof PricingError) return { success: false, message: e.message };
        throw e;
      }
      const { orderItems, shippingFee: shipping_fee, total } = priced;

      const { payment } = await prisma.$transaction(async (tx) => {
        const order = await tx.order.create({
          data: {
            userId: user_id,
            shipFullName:
              shippingAddress.fullName || shippingAddress.full_name || null,
            shipPhoneNumber:
              shippingAddress.phone || shippingAddress.phone_number || null,
            shipProvince: shippingAddress.province || null,
            shipDistrict: shippingAddress.district || null,
            shipWard: shippingAddress.ward || null,
            shipStreet: shippingAddress.street || null,
            shippingFee: shipping_fee,
            paymentMethod: "vnpay",
            totalAmount: total,
            status: "pending",
            items: { create: orderItems },
          },
        });

        const createdPayment = await tx.payment.create({
          data: {
            orderId: order.id,
            userId: user_id,
            amount: total,
            paymentType: "VNPay",
            status: "pending",
            responseData: { order_details },
          },
        });

        return { order, payment: createdPayment };
      });

      const date = new Date();
      const createDate = moment(date).format("YYYYMMDDHHmmss");
      const vnpTxnRef = createDate + crypto.randomBytes(6).toString("hex");

      const vnp_Params = {
        vnp_Version: "2.1.0",
        vnp_Command: "pay",
        vnp_TmnCode: this.vnp_TmnCode,
        vnp_Locale: "vn",
        vnp_CurrCode: "VND",
        vnp_TxnRef: vnpTxnRef,
        vnp_OrderInfo: "Thanh toan don hang " + vnpTxnRef,
        vnp_OrderType: "billpayment",
        vnp_Amount: Math.round(total * 100),
        vnp_ReturnUrl: this.vnp_ReturnUrl,
        vnp_IpAddr: ipAddr || "127.0.0.1",
        vnp_CreateDate: createDate,
      };

      const sortedKeys = Object.keys(vnp_Params).sort();
      const secureHash = this._sign(vnp_Params);

      const queryString = sortedKeys
        .map(
          (key) =>
            encodeURIComponent(key) +
            "=" +
            encodeURIComponent(String(vnp_Params[key]))
        )
        .join("&");

      const paymentUrl = `${this.vnp_Url}?${queryString}&vnp_SecureHash=${secureHash}`;

      await prisma.payment.update({
        where: { id: payment.id },
        data: { transactionRef: vnpTxnRef },
      });

      return { success: true, paymentUrl };
    } catch (error) {
      console.error("❌ VNPay Service Error:", error);
      return { success: false, message: "Lỗi tạo link thanh toán" };
    }
  };

  _sign(params) {
    const signData = Object.keys(params)
      .sort()
      .map(
        (key) =>
          key + "=" + encodeURIComponent(String(params[key])).replace(/%20/g, "+")
      )
      .join("&");
    return crypto
      .createHmac("sha512", Buffer.from(this.vnp_HashSecret, "utf-8"))
      .update(Buffer.from(signData, "utf-8"))
      .digest("hex");
  }

  /** True if the vnp_* query from a VNPay return/IPN carries a valid signature for our merchant. */
  verifyCallback(query) {
    this._ensureInitialized();
    const received = String(query?.vnp_SecureHash || "").toLowerCase();
    if (!received || !this.vnp_HashSecret) return false;
    const params = {};
    for (const [key, value] of Object.entries(query)) {
      if (key.startsWith("vnp_") && key !== "vnp_SecureHash" && key !== "vnp_SecureHashType") {
        params[key] = value;
      }
    }
    if (params.vnp_TmnCode !== this.vnp_TmnCode) return false;
    const expected = Buffer.from(this._sign(params), "utf-8");
    const actual = Buffer.from(received, "utf-8");
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }
}

module.exports = new VNPayService();
