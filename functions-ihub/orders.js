const { createHash, timingSafeEqual } = require("node:crypto");

const eventStages = new Map(Object.entries({
  PLC: "received", PLACED: "received",
  CFM: "confirmed", CONFIRMED: "confirmed",
  PSP: "preparing", PRS: "preparing", PREPARATION_STARTED: "preparing",
  RTP: "ready", READY_TO_PICKUP: "ready",
  DSP: "dispatched", DISPATCHED: "dispatched",
  CON: "completed", CONCLUDED: "completed",
  CAN: "cancelled", CANCELLED: "cancelled",
  DDCR: "requireCode", DELIVERY_DROP_CODE_REQUESTED: "requireCode",
}));
const stageOrder = ["received", "confirmed", "preparing", "ready", "dispatched", "completed", "cancelled"];

function merchantId(value) {
  if (typeof value !== "string") return "";
  const id = value.trim().toLowerCase();
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ? id : "";
}

function safeKey(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function parseEvent(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid event");
  if (typeof value.code !== "string" && typeof value.fullCode !== "string") throw new Error("Invalid event");
  const stage = eventStages.get(value.code) || eventStages.get(value.fullCode);
  if (!stage) return null;
  const merchant = merchantId(value.merchantId);
  const at = typeof value.createdAt === "string" ? Date.parse(value.createdAt) : NaN;
  if (!merchant || !safeKey(value.id) || !safeKey(value.orderId) || !(at > 0)) throw new Error("Invalid event");
  const details = value.order_details;
  return {
    merchant,
    orderId: value.orderId,
    key: `ihub-${createHash("sha256").update(`${merchant}:${value.orderId}`).digest("hex")}`,
    stage,
    at,
    details: details && typeof details === "object" && !Array.isArray(details) ? details : null,
  };
}

function fulfillment(details) {
  const type = details?.orderType || details?.type;
  if (["TAKEOUT", "INDOOR", "DINE_IN"].includes(type)) return "pickup";
  const deliveredBy = details?.delivery?.deliveredBy || details?.deliveredBy;
  if (deliveredBy === "MERCHANT") return "merchant";
  if (deliveredBy === "IFOOD") return "platform";
  return "unknown";
}

function advanceOrder(current, event, now) {
  const previous = current?.externalOrder;
  const requestCode = event.stage === "requireCode";
  const advance = !requestCode && (!previous?.stage ||
    event.at >= previous.stageAt && stageOrder.indexOf(event.stage) > stageOrder.indexOf(previous.stage));
  const attachDetails = event.stage === "received" && event.details && !current?.hasOrderDetails;
  const addCode = requestCode && !previous?.codeRequired;
  if (!advance && !attachDetails && !addCode) return undefined;

  const displayId = event.details?.displayId;
  return {
    orderCode: attachDetails && (typeof displayId === "string" || typeof displayId === "number")
      ? String(displayId).trim().slice(0, 36) || current?.orderCode || event.orderId.slice(0, 12)
      : current?.orderCode || event.orderId.slice(0, 12),
    created: Math.min(current?.created || event.at, event.at),
    updatedAt: now,
    hasOrderDetails: Boolean(attachDetails || current?.hasOrderDetails),
    externalOrder: {
      ...previous,
      provider: "ifood",
      id: event.orderId,
      merchantId: event.merchant,
      stage: advance ? event.stage : previous?.stage || "",
      stageAt: advance ? event.at : previous?.stageAt || 0,
      fulfillment: attachDetails ? fulfillment(event.details) : previous?.fulfillment || "unknown",
      codeRequired: Boolean(previous?.codeRequired || requestCode),
    },
  };
}

function validSignature(received, secret) {
  if (typeof received !== "string" || typeof secret !== "string" || !secret) return false;
  const left = Buffer.from(received);
  const right = Buffer.from(secret);
  return left.length === right.length && timingSafeEqual(left, right);
}

module.exports = { advanceOrder, merchantId, parseEvent, safeKey, validSignature };
