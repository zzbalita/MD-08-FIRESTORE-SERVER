const serverUrl = (process.env.SERVER_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/$/, "");

module.exports = {
  VNP_TMN_CODE: process.env.VNP_TMN_CODE || "",
  VNP_HASH_SECRET: process.env.VNP_HASH_SECRET || "",
  VNP_URL: process.env.VNP_URL || "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html",

  VNP_RETURN_URL: process.env.VNP_RETURN_URL || `${serverUrl}/api/payments/vnpay-return`,
  VNP_IPN_URL: process.env.VNP_IPN_URL || `${serverUrl}/api/payments/vnpay-ipn`,

  IS_SANDBOX: process.env.VNP_SANDBOX !== "false",
  PAYMENT_TIMEOUT: 5 * 60 * 1000,
  MAX_RETRY_COUNT: 30,
  CHECK_INTERVAL: 10 * 1000
};
