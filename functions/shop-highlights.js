"use strict";

const {defaults} = require("./shop-subscriptions");

// Destaques efetivos: limite do plano (featured/highlights) ampliado pela
// exceção individual do administrador. Sem contrato, acesso integral atual
// (piloto). Contrato vencido cai para o Inicial, mas a exceção continua
// liberando. Plano legado sem featured usa o padrão do plano conhecido.
module.exports = function highlights(record, now, grants) {
  const expired = Boolean(record?.end && record.end <= now);
  const planId = !record ? "piloto" : expired ? "inicial" : record.planId;
  const plan = expired ? defaults.inicial
    : record?.plan || defaults[record?.planId] || null;
  const fallbackPlan = defaults[planId] || null;
  const allowed = (key, fallback) => grants?.features?.includes(key) ||
    (!expired && plan?.features?.[key] !== undefined
      ? plan.features[key] === true
      : fallbackPlan?.features?.[key] !== undefined && record
        ? fallbackPlan.features[key] === true : fallback);
  const full = planId === "premium" || planId === "piloto";
  const planFeatured = plan?.featured ?? plan?.highlights ??
    fallbackPlan?.featured ?? (planId === "piloto" ? 10 : 2);
  const grantFeatured = grants?.featured ?? grants?.highlights ?? 0;
  const limit = Math.max(planFeatured, grantFeatured || 0);
  return {
    limit,
    featured: limit,
    highlights: limit,
    rotate: allowed("spotlight", full),
    campaigns: allowed("campaigns", full),
    reports: allowed("reports", full || planId === "profissional"),
  };
};
