const { prisma } = require("../config/prisma");
const { createAndSendNotification } = require("./notification.controller");
const vnpayService = require("../services/vnpay.service");
const {
  serializeOrder,
  isUuid,
  pickProductId,
} = require("../utils/serialize");

function amountMatches(query, payment) {
  const paid = Number(query.vnp_Amount) / 100;
  const expected = Number(payment.amount);
  return Number.isFinite(paid) && Math.abs(paid - expected) < 0.01;
}

const ORDER_INCLUDE = {
  items: {
    include: {
      product: {
        select: { id: true, name: true, image: true, price: true },
      },
    },
  },
  user: true,
};

async function clearUserCart(tx, userId) {
  const cart = await tx.cart.findUnique({ where: { userId } });
  if (cart) {
    await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
  }
}

/**
 * Finalize VNPay payment: order already created when payment URL was issued.
 * Marks payment completed, clears cart, notifies user.
 */
const createRealOrder = async (app, payment) => {
  try {
    if (payment.status === "completed" && payment.orderId) {
      const existing = await prisma.order.findUnique({
        where: { id: payment.orderId },
        include: ORDER_INCLUDE,
      });
      if (existing) return existing;
    }

    console.log("-----------------------------------------");
    console.log(
      ">>> [BƯỚC 1] Bắt đầu hoàn tất đơn hàng từ Payment ID:",
      payment.id
    );

    if (!payment.orderId || !isUuid(payment.orderId)) {
      console.error("❌ Payment thiếu orderId hợp lệ!");
      return null;
    }

    const orderData =
      payment.responseData?.order_details || payment.responseData;
    const items = orderData?.items || [];
    let firstItemImage = "";

    for (const item of items) {
      const pId = pickProductId(item) || item.product_id?._id || item.product_id;
      let currentItemImage = item.image || "";
      if (!currentItemImage && pId && isUuid(String(pId))) {
        const product = await prisma.product.findUnique({
          where: { id: String(pId) },
        });
        currentItemImage = product?.image || "";
      }
      if (!firstItemImage && currentItemImage) {
        firstItemImage = currentItemImage;
      }
    }

    const savedOrder = await prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: "completed",
          paymentDate: new Date(),
          transactionRef: payment.transactionRef,
        },
      });

      const order = await tx.order.update({
        where: { id: payment.orderId },
        data: {
          status: "pending",
          paymentTransactionId: payment.transactionRef || payment.id,
          paymentPayType: payment.paymentType || "VNPay",
        },
        include: ORDER_INCLUDE,
      });

      await clearUserCart(tx, payment.userId);
      return order;
    });

    console.log("✅ [BƯỚC 3] Đã hoàn tất Order ID:", savedOrder.id);

    const io = app.get("io");
    if (io) {
      const serialized = serializeOrder(savedOrder);
      io.to("admin_room").emit("admin:new_order", serialized);
      io.to(payment.userId).emit("payment:success", {
        order_id: savedOrder.id,
      });
    }

    try {
      let finalImage = firstItemImage;
      if (!finalImage && savedOrder.items?.length) {
        finalImage =
          savedOrder.items[0].image ||
          savedOrder.items[0].product?.image ||
          "";
      }

      await createAndSendNotification(app, payment.userId, {
        type: "order",
        title: "Thanh toán thành công",
        message: `Đơn hàng #${savedOrder.id.slice(-6)} đã thanh toán & đang chờ xác nhận.`,
        order_id: savedOrder.id,
        image: finalImage,
      });
    } catch (e) {
      console.error("Lỗi gửi thông báo:", e.message);
    }

    return savedOrder;
  } catch (error) {
    console.error("❌ LỖI TRONG createRealOrder:", error);
    throw error;
  }
};

const paymentController = {
  processPaymentReturn: async (req, res) => {
    try {
      const { vnp_ResponseCode, vnp_TxnRef } = req.query;
      if (!vnpayService.verifyCallback(req.query)) {
        return res.status(400).send("Chữ ký giao dịch không hợp lệ.");
      }
      const payment = await prisma.payment.findFirst({
        where: { transactionRef: String(vnp_TxnRef) },
      });

      if (!payment) return res.send("Không tìm thấy giao dịch.");

      let orderId = payment.orderId;

      if (vnp_ResponseCode === "00" && amountMatches(req.query, payment)) {
        if (payment.status !== "completed") {
          const savedOrder = await createRealOrder(req.app, payment);
          orderId = savedOrder?.id || orderId;
        }

        return res.send(`
                  <html>
                      <head>
                          <meta name="viewport" content="width=device-width, initial-scale=1">
                          <style>
                              body { font-family: sans-serif; text-align: center; padding-top: 50px; }
                          </style>
                      </head>
                      <body>
                          <div style="font-size: 50px;">✅</div>
                          <h2>Thanh toán thành công</h2>
                          <p>Đang quay lại FiveStore...</p>
                          <script>
                              console.log("Success: ${orderId}");
                          </script>
                      </body>
                  </html>
              `);
      } else {
        return res.send(`
                    <html>
                        <body onload="location.href='myapp://payment_fail'">
                            <div style="text-align:center; padding-top:50px;">
                                <h2>Thanh toán thất bại</h2>
                                <p>Đang quay lại ứng dụng...</p>
                            </div>
                        </body>
                    </html>
                `);
      }
    } catch (error) {
      console.error("Lỗi Return:", error);
      res.status(500).send("Lỗi xử lý đơn hàng.");
    }
  },

  processIpn: async (req, res) => {
    try {
      const { vnp_ResponseCode, vnp_TxnRef } = req.query;
      if (!vnpayService.verifyCallback(req.query)) {
        return res.status(200).json({ RspCode: "97", Message: "Invalid signature" });
      }
      const payment = await prisma.payment.findFirst({
        where: { transactionRef: String(vnp_TxnRef) },
      });
      if (!payment) {
        return res
          .status(200)
          .json({ RspCode: "01", Message: "Order not found" });
      }
      if (!amountMatches(req.query, payment)) {
        return res.status(200).json({ RspCode: "04", Message: "Invalid amount" });
      }
      if (payment.status === "completed") {
        return res.status(200).json({ RspCode: "02", Message: "Order already confirmed" });
      }

      if (vnp_ResponseCode === "00") {
        await createRealOrder(req.app, payment);
      }
      res.status(200).json({ RspCode: "00", Message: "Success" });
    } catch (e) {
      console.error("❌ Lỗi IPN:", e.message);
      res.status(500).json({ RspCode: "99", Message: "Internal Error" });
    }
  },
};

module.exports = paymentController;
