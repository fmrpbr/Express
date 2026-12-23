"use strict";

const City = require("./city-access");

function needsCapacityCheck(before, after) {
  return ["availableForWork", "activeCityId", "busy", "activeCount", "occupiedSlots"]
    .some(key => before?.[key] !== after?.[key]);
}

function queueLowAvailability(state, now) {
  const cityConfig = City.cities(state);
  const couriers = new Map();
  const availability = new Map();
  let changed = false;
  for (const [uid, profile] of Object.entries(state.profiles?.couriers || {})) {
    const city = City.courierCity(state, uid);
    if (cityConfig[city]?.enabled !== true || !City.approvedIn(profile, city) || profile.deletionPending) continue;
    if (!couriers.has(city)) couriers.set(city, []);
    couriers.get(city).push(uid);
    const presence = state.courierPresence?.[uid];
    if (presence && !presence.activeCityId && city !== City.PILOT) {
      presence.activeCityId = city;
      changed = true;
    }
    if (presence?.availableForWork === true && presence.busy !== true &&
        !(Number(presence.activeCount) > 0) && !(Number(presence.occupiedSlots) > 0)) {
      availability.set(city, (availability.get(city) || 0) + 1);
    }
  }

  const notices = state.lowCourierAvailability || {};
  for (const city of new Set([...couriers.keys(), ...Object.keys(notices)])) {
    if (availability.get(city) !== 1) {
      if (notices[city]) { delete notices[city]; changed = true; }
      continue;
    }
    if (notices[city]) continue;

    const eventId = "low_courier_" + city + "_" + now;
    notices[city] = eventId;
    state.pushUpdates ||= {};
    state.pushUpdates[eventId] = {
      action: "low-courier-availability", city, cityName: cityConfig[city].name,
      recipients: couriers.get(city), createdAt: now, expiresAt: now + 180000
    };
    changed = true;
  }
  if (changed) state.lowCourierAvailability = notices;
  return changed;
}

module.exports = { needsCapacityCheck, queueLowAvailability };
