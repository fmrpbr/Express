"use strict";

const PLATE = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;

function normalizeVehicle(input) {
  const manufacturer = typeof input?.manufacturer === "string" ? input.manufacturer.trim() : "";
  const model = typeof input?.model === "string" ? input.model.trim() : "";
  const plate = typeof input?.plate === "string" ? input.plate.trim().replace(/[- ]/g, "").toUpperCase() : "";
  if (!manufacturer || manufacturer.length > 40 || !model || model.length > 60 || !PLATE.test(plate)) return null;
  return { manufacturer, model, plate };
}

function trackingIdentification(profile) {
  const vehicle = normalizeVehicle(profile?.vehicle);
  const displayName = typeof profile?.name === "string" ? profile.name.trim().split(/\s+/, 1)[0].slice(0, 40) : "";
  return vehicle && displayName ? { displayName, ...vehicle } : null;
}

module.exports = { normalizeVehicle, trackingIdentification };
