"use strict";

// Projeção somente leitura. Não expõe cadastros, e-mails nem convites ao cliente.
const values = node => Object.values(node || {}).filter(Boolean);
function quota(used, limit) {
  return {used, limit, remaining: limit === null ? null : Math.max(0,limit-used),
    excess: limit === null ? 0 : Math.max(0,used-limit)};
}

function evaluate(plan, grants, usage, ceiling, benefits) {
  const features = benefits.filter(([id]) => !plan || plan.features[id] || grants.features?.includes(id))
    .map(([id]) => id);
  const commercial = !plan?.products || grants.unlimited ? null : Math.max(plan.products, grants.products || 0);
  const limit = Math.min(commercial ?? ceiling, ceiling);
  const products = quota(usage.activeProducts ?? usage.products, limit);
  const staff = quota(usage.staff, plan ? Math.max(plan.staff, grants.staff || 0) : null);
  const photos = quota(usage.photos, plan ? Math.max(plan.photos, grants.photos || 0) : null);
  const missing = usage.configured.filter(id => !features.includes(id));
  return {
    name: plan?.name || "Acesso integral",
    commercial, limit, features, remaining: products.remaining, excess: products.excess, missing,
    quotas: {products,staff,photos},
    withInvites: quota(usage.staff + usage.pending, staff.limit),
    compatible: !missing.length && !products.excess && !staff.excess && !photos.excess,
  };
}

async function review({read, uid, now, root, benefits, defaults, ceiling, effectiveContract, commercialPlans}) {
  const [shop, products, coupons, promotions, catalog, contract, exceptions, members, items, campaignEnd] =
    await Promise.all([
      read(`storefronts/${uid}`), read(`catalogs/${uid}/products`), read(`shopCoupons/${uid}`),
      read(`shopPromotions/${uid}`), read(root + "/plans"), read(root + "/stores/" + uid),
      read(root + "/grants/" + uid), read(`shopTeam/${uid}/members`),
      read(`catalogs/${uid}/inventory/items`), read(`shopDeliveryCampaigns/${uid}/end`),
    ]);
  const active = entry => entry.active !== false && (!entry.endsAt || entry.endsAt > now)
    && (!entry.maxUses || (entry.usedCount || 0) < entry.maxUses);
  const team = values(members).filter(m => m.status === "active" && m.uid && m.uid !== uid);
  const accounts = new Set(team.map(m => m.uid));
  const tracked = Object.keys(products || {}).filter(id => items?.[id]?.enabled === true).length;
  const configured = {
    schedule: !!shop && shop.schedulingEnabled !== false,
    freight: !!shop?.deliveryDiscount?.type && shop.deliveryDiscount.type !== "none",
    loyalty: shop?.loyalty?.enabled === true,
    coupons: values(coupons).some(active),
    promos: values(promotions).some(active),
    combos: values(promotions).some(p => active(p) && p.type === "combo"),
    stock: tracked > 0,
    campaigns: campaignEnd > now,
    colors: Boolean(shop?.accent),
    spotlight: shop?.spotlight === true,
    roles: accounts.size > 0,
    kitchen: team.some(m => m.role === "kitchen"),
  };
  const photoCounts = values(products).map(p => new Set([p.photoUrl,...(p.gallery || [])].filter(Boolean)).size);
  const photographed = photoCounts.filter(Boolean).length;
  const usage = {products:Object.keys(products || {}).length, tracked, photographed,
    photos: Math.max(0,...photoCounts), staff: accounts.size + 1,
    pending: values(members).filter(m=>m.status==="pending" && m.expires > now).length,
    configured:benefits.map(([id])=>id).filter(id=>configured[id])};
  if (commercialPlans) usage.activeProducts = values(products).filter(p => p.available !== false).length;
  const plans = catalog || defaults;
  const activeContract = effectiveContract ? effectiveContract(contract, shop?.commercialTrial) : contract;
  const current = activeContract?.end && now >= activeContract.end ? plans.inicial : activeContract?.plan;
  const grants = exceptions || {};
  const assess = plan => evaluate(plan, grants, usage, ceiling, benefits);
  const baseline = assess(current);
  const options = Object.entries(plans).map(([id,plan]) => {
    const result = assess(plan);
    return {id,...result, added:result.features.filter(k=>!baseline.features.includes(k)),
      removed:baseline.features.filter(k=>!result.features.includes(k))};
  });
  return {simulation:true, usage, ceiling, grants, current:baseline, options};
}
module.exports = {review};
