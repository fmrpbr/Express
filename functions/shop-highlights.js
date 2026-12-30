"use strict";

// Acesso integral no piloto. Preserva exceções concedidas pelo administrador.
module.exports = function highlights(record, now, grants) {
  const expired = record?.end && record.end <= now;
  const plan = !record ? "piloto" : expired ? "inicial" : record.planId;
  const allowed = (key, fallback) => grants?.features?.includes(key) ||
    (!expired && record?.plan?.features?.[key] !== undefined
      ? record.plan.features[key] === true : fallback);
  const full = plan === "premium" || plan === "piloto";
  return {
    limit: ({inicial:2, profissional:5, premium:10, piloto:10})[plan] || 2,
    rotate: allowed("spotlight",full),
    campaigns: allowed("campaigns",full),
    reports: allowed("reports",full || plan === "profissional"),
  };
};
