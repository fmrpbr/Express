const Tariffs = require("../tariffs");
const NOW = Date.parse("2026-12-23T15:00:00-03:00"); // quarta, 15h em Aracruz
const PIX_KEY = "loja-exemplo@exemplo.invalid"; // chave fictícia de exemplo
const allWeek = Object.fromEntries(
  [0, 1, 2, 3, 4, 5, 6].map(day => [String(day), { open: "08:00", close: "22:00" }]));

function seed() {
  return {
    profiles: { stores: {
      loja1: { name: "Loja Exemplo", accessStatus: "approved", city: "Aracruz" },
      loja2: { name: "Outra Loja", accessStatus: "approved", city: "Aracruz" },
      loja3: { name: "Loja Vizinha", accessStatus: "approved", city: "Aracruz" },
      pendente: { name: "Loja Pendente", accessStatus: "pending", city: "Aracruz" },
    } },
    config: {},
    storefronts: {
      loja1: {
        slug: "loja-exemplo", name: "Loja Exemplo", description: "Lanches",
        whatsapp: "27999990000", hours: allWeek, paused: false,
        prepMinutes: 30, minOrderCents: 1000,
        areas: [Tariffs.SEDE, "Coqueiral (Bairros)"],
        cityId: "aracruz", city: "Aracruz", approvalStatus: "approved",
        createdAt: NOW, updatedAt: NOW,
      },
      loja2: {
        slug: "loja-pendente", name: "Loja Pendente", hours: allWeek,
        paused: false, areas: [Tariffs.SEDE], cityId: "aracruz",
        approvalStatus: "pending", createdAt: NOW, updatedAt: NOW,
      },
      loja3: {
        slug: "loja-vizinha", name: "Loja Vizinha", hours: allWeek,
        paused: false, prepMinutes: 30, minOrderCents: 0,
        areas: [Tariffs.SEDE], cityId: "aracruz",
        approvalStatus: "approved", createdAt: NOW, updatedAt: NOW,
      },
    },
    storefrontPix: {
      loja1: { key: PIX_KEY, receiverName: "Loja Exemplo LTDA", city: "Aracruz",
        updatedAt: NOW, updatedBy: "loja1" },
      loja3: { key: PIX_KEY, receiverName: "Loja Vizinha LTDA", city: "Aracruz",
        updatedAt: NOW, updatedBy: "loja3" },
    },
    shopMercadoPago: {
      loja1: { accessToken: "APP_USR-bom-token-1234",
        publicKey: "APP_USR-publica-1234", enabled: true,
        nickname: "LOJAEXEMPLO", connectedAt: NOW },
      loja3: { accessToken: "APP_USR-bom-token-5678",
        publicKey: "APP_USR-publica-5678", enabled: true,
        nickname: "LOJAVIZINHA", connectedAt: NOW },
    },
    shopSlugs: { "loja-exemplo": "loja1", "loja-pendente": "loja2",
      "loja-vizinha": "loja3" },
    catalogs: { loja1: {
      categories: {
        cat1: { name: "Lanches", order: 1, active: true },
        catOff: { name: "Fora de linha", order: 2, active: false },
      },
      products: {
        prod1: { categoryId: "cat1", name: "X-Exemplo", description: "",
          priceCents: 2500, photoUrl: "", available: true, order: 1 },
        prod2: { categoryId: "cat1", name: "Acabou", description: "",
          priceCents: 1000, photoUrl: "", available: false, order: 2 },
        prod3: { categoryId: "catOff", name: "Oculto", description: "",
          priceCents: 1000, photoUrl: "", available: true, order: 1 },
      },
    }, loja3: {
      categories: { cat1: { name: "Lanches", order: 1, active: true } },
      products: {
        prod1: { categoryId: "cat1", name: "X-Vizinha", description: "",
          priceCents: 2000, photoUrl: "", available: true, order: 1 },
      },
    } },
  };
}

const customer = {
  name: "Maria Exemplo", phone: "(27) 99999-0001", street: "Rua das Flores",
  number: "10", complement: "", reference: "Perto da praça",
};
const orderInput = (overrides = {}) => ({
  slug: "loja-exemplo", requestId: "req-1",
  items: [{ productId: "prod1", qty: 2 }],
  customer, neighborhood: "Guanabara", notes: "",
  ...overrides,
});

module.exports = { NOW, seed, customer, orderInput };

// Mercado Pago falso compartilhado: Pix/cartão sem rede de verdade.
function fakeMercadoPagoFetch({ failCreate = false, cardStatus = "approved",
    cardStatusDetail = "accredited" } = {}) {
  const payments = new Map();
  let seq = 2000;
  const fetchImpl = async (url, options = {}) => {
    const reply = (status, body) => ({ ok: status < 400, status,
      json: async () => body });
    if (url.endsWith("/v1/payment_methods")) return reply(200,[{id:"debvisa",status:"active",payment_type_id:"debit_card"},{id:"visa",status:"active",payment_type_id:"credit_card"}]);
    if (url.endsWith("/users/me")) {
      return String(options.headers.Authorization || "").includes("APP_USR-bom")
        ? reply(200, { id: 42, nickname: "LOJAEXEMPLO",
            email: "loja@exemplo.invalid", site_id: "MLB" })
        : reply(401, { message: "invalid token" });
    }
    if (url.endsWith("/v1/payments") && options.method === "POST") {
      if (failCreate) return reply(500, { message: "mp fora do ar" });
      const body = JSON.parse(options.body);
      const id = String(++seq);
      const isCard = body.payment_method_id !== "pix";
      const payment = { id,
        status: isCard ? cardStatus : "pending",
        status_detail: isCard ? cardStatusDetail : "pending_waiting_payment",
        transaction_amount: body.transaction_amount,
        external_reference: body.external_reference,
        payment_method_id: body.payment_method_id,
        payment_type_id: body.payment_method_id === "debvisa" ? "debit_card" : isCard ? "credit_card" : "bank_transfer",
        installments: body.installments || 1,
        fee_details: [{ type: "mercadopago_fee",
          amount: Math.round(body.transaction_amount * 100) / 10000 }],
        transaction_details: { net_received_amount:
          Math.round((body.transaction_amount * 0.99) * 100) / 100 },
        date_approved: isCard && cardStatus === "approved"
          ? new Date(NOW).toISOString() : null };
      payments.set(id, payment);
      return reply(201, { ...payment,
        point_of_interaction: { transaction_data: {
          qr_code: `000201MP-${id}`, ticket_url: `https://mp.exemplo/${id}` } } });
    }
    const match = url.match(/\/v1\/payments\/(\d+)$/);
    if (match && payments.has(match[1])) return reply(200, payments.get(match[1]));
    return reply(404, { message: "not found" });
  };
  return { fetchImpl, payments };
}
module.exports.fakeMercadoPagoFetch = fakeMercadoPagoFetch;

async function confirmAutomaticPayment(shop, mp, data, orderId) {
  const order = data.shopOrders?.[orderId] ||
    Object.values(data.shopOrders || {}).find(item => item.id === orderId);
  const paymentId = order?.pix?.paymentId || order?.card?.paymentId;
  if (!paymentId || !mp.payments.has(paymentId)) {
    throw new Error("Pagamento automático falso não encontrado.");
  }
  mp.payments.get(paymentId).status = "approved";
  return shop.mercadoPagoWebhook({ type: "payment", data: { id: paymentId } });
}
module.exports.confirmAutomaticPayment = confirmAutomaticPayment;
