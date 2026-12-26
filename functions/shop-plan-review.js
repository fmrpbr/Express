"use strict";

// A simulação não participa de pedidos nem altera as permissões de acesso ao banco.
function evaluate(plan, grants, usage, ceiling, benefits) {
  const features = benefits.filter(([id]) => !plan || plan.features[id] || grants.features?.includes(id))
    .map(([id]) => id);
  const commercial = !plan?.products || grants.unlimited ? null : Math.max(plan.products, grants.products || 0);
  const limit = Math.min(commercial ?? ceiling, ceiling);
  return {
    name: plan?.name || "Acesso integral",
    commercial, limit, features,
    remaining: Math.max(0, limit - usage.products),
    excess: Math.max(0, usage.products - limit),
    missing: usage.configured.filter(id => !features.includes(id)),
  };
}
async function review({read, uid, now, root, benefits, defaults, ceiling}) {
  const [shop, products, coupons, promotions, catalog, contract, exceptions] = await Promise.all([
    read(`storefronts/${uid}`), read(`catalogs/${uid}/products`), read(`shopCoupons/${uid}`),
    read(`shopPromotions/${uid}`), read(root + "/plans"), read(root + "/stores/" + uid),
    read(root + "/grants/" + uid),
  ]);
  const active = entry => entry && entry.active !== false && (!entry.endsAt || entry.endsAt > now)
    && (!entry.maxUses || (entry.usedCount || 0) < entry.maxUses);
  const configured = {
    schedule: !!shop && shop.schedulingEnabled !== false,
    freight: !!shop?.deliveryDiscount?.type && shop.deliveryDiscount.type !== "none",
    loyalty: shop?.loyalty?.enabled === true,
    coupons: Object.values(coupons || {}).some(active),
    promos: Object.values(promotions || {}).some(active),
    combos: Object.values(promotions || {}).some(p => active(p) && p.type === "combo"),
  };
  const usage = { products:Object.keys(products || {}).length,
    configured:Object.keys(configured).filter(id => configured[id]) };
  const plans = catalog || defaults;
  const current = contract?.end && now >= contract.end ? plans.inicial : contract?.plan;
  const grants = exceptions || {};
  const assess = plan => evaluate(plan, grants, usage, ceiling, benefits);
  return { usage, ceiling, grants, current:assess(current),
    options:Object.entries(plans).map(([id,plan]) => ({id,...assess(plan)})) };
}
module.exports = {review};
