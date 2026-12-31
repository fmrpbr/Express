"use strict";

const { cityId, configure } = require("./cities");
const PILOT = "aracruz";
const PILOT_CITY = { id: PILOT, name: "Aracruz", uf: "ES", enabled: true };

function cities(state) {
  return state.config?.cities || { [PILOT]: PILOT_CITY };
}

function cityForOrder(order) {
  return order?.operationCityId || PILOT;
}

function cityForProfile(profile) {
  return profile?.cityId || PILOT;
}

function approvedIn(profile, city) {
  if (!profile || (profile.accessStatus && profile.accessStatus !== "approved")) return false;
  return profile.cityMemberships ? profile.cityMemberships[city] === "approved" : cityForProfile(profile) === city;
}

function courierCity(state, uid) {
  return state.courierPresence?.[uid]?.activeCityId || cityForProfile(state.profiles?.couriers?.[uid]);
}

function canManage(state, uid, isAdmin, city) {
  return isAdmin || state.cityManagers?.[uid]?.[city] === true;
}

function projectProfile(state, uid, kind, entry, put) {
  const { pix, vehicle, cityMemberships, legalAcceptance, legal, registrationPix, identificationCheckedBy, birthDate, cnh, motofreteCourseDeclared, ...profile } = entry;
  for (const city of new Set([cityForProfile(entry), ...Object.keys(cityMemberships || {})])) {
    const status = entry.cityMemberships?.[city] || entry.accessStatus || "approved";
    put(state, `cityOperations/${city}/${kind}/${uid}`, {
      ...profile, accessStatus: status, cityId: city,
    });
  }
}

function resolveDestination(state, operationCity, name) {
  const configured = cities(state);
  const destination = Object.values(configured).find(city => cityId(city.name) === cityId(name));
  if (!destination || destination.enabled !== true) return null;
  if (destination.id === operationCity) return destination;
  return configured[operationCity]?.destinations?.[destination.id] === true ? destination : null;
}

function activeRates(state, id, now) {
  const plans = Object.values(state.cityTariffProposals?.[id] || {}).filter(plan => plan.status === "authorized" && plan.effectiveAt <= now);
  plans.sort((left, right) => right.effectiveAt - left.effectiveAt);
  return plans[0]?.rates || cities(state)[id]?.rates;
}

function saveCities(state, configured, put) {
  put(state, 'config/cities', configured);
  put(state, 'cityDirectory', Object.fromEntries(Object.entries(configured).map(([id, city]) => [id, {
    id, name: city.name, uf: city.uf, enabled: city.enabled === true, destinations: Object.keys(city.destinations || {}),
  }])));
}

const actions = new Set(["saveCityConfig", "setCityEnabled", "setCityManager", "switchCourierCity", "requestCourierCity", "proposeCityTariff", "reviewCityTariff", "addStoreUnit", "setStoreUnitAccess", "reviewPilotMigration"]);

function dispatch(state, uid, profile, isAdmin, action, input, context, { fail, put, key, courierSlots }) {
  const { now, newId, requestId } = context;
  const city = key(input.cityId || cityId(input.name), "Cidade");
  const configured = cities(state);
  const current = configured[city];
  if (action === 'reviewPilotMigration') {
    fail(isAdmin && city === PILOT,'Acesso de administrador geral necessário.','permission-denied');
    const matches = profile => profile?.cityId === city || cityId(profile?.city) === city || /\baracruz\b/i.test(String(profile?.address||''));
    const result = {ok:true, cityId:city, stores:0, couriers:0, orders:0, profilesToReview:0, ordersToReview:0};
    const verifiedStores = new Set();
    for (const kind of ['stores','couriers']) for (const [id, profile] of Object.entries(state.profiles?.[kind]||{})) {
      if (profile.cityId && profile.cityId !== city) continue;
      if (!matches(profile)) { result.profilesToReview++; continue; }
      if (kind === 'stores') verifiedStores.add(id);
      result[kind]++;
      if (input.apply === true) {
        const entry = { ...profile, cityId:city, city:PILOT_CITY.name, cityMemberships:profile.cityMemberships||{[city]:profile.accessStatus||'approved'} };
        put(state,`profiles/${kind}/${id}`,entry);
        projectProfile(state,id,kind,entry,put);
      }
    }
    for (const [id, order] of Object.entries(state.orders||{})) {
      if (order.operationCityId && order.operationCityId !== city) continue;
      if (order.operationCityId !== city && !verifiedStores.has(order.storeId)) { result.ordersToReview++; continue; }
      result.orders++;
      if (input.apply === true) {
        order.operationCityId = city;
        const { trackingToken, ...scoped } = order;
        put(state,`cityOperations/${city}/orders/${id}`,scoped);
      }
    }
    if (input.apply === true) put(state, `adminEvents/${uid}_${requestId}`, {action,cityId:city,actorUid:uid,at:now,result});
    return result;
  }
  if (action === 'addStoreUnit' || action === 'setStoreUnitAccess') {
    const owner = action === 'addStoreUnit' ? uid : key(input.uid, 'Lojista');
    const id = action === 'addStoreUnit' ? newId : key(input.unitId, 'Unidade');
    const path = `storeUnits/${owner}/${id}`;
    let entry;
    if (action === 'addStoreUnit') {
      fail(profile?.role === 'store' && current?.enabled === true, 'Escolha uma cidade aberta para cadastrar sua unidade.', 'permission-denied');
      fail(Object.keys(state.storeUnits?.[owner] || {}).length < 30, 'Limite de unidades atingido.');
      const field = (name, limit) => {
        const value = typeof input[name] === 'string' ? input[name].trim() : '';
        fail(value && value.length <= limit, 'Preencha os dados da unidade.', 'invalid-argument');
        return value;
      };
      const phone = String(input.phone || '').replace(/\D/g, '');
      const whatsapp = phone.length <= 11 ? '55'+phone : phone;
      fail(/^55[1-9]{2}[2-9]\d{7,8}$/.test(whatsapp), 'Informe um WhatsApp com DDD válido.');
      const neighborhood = field('neighborhood',100);
      entry = { owner, id, cityId:city, city:current.name, status:'pending', name:field('name',80), responsibleName:field('responsibleName',100),
        neighborhood, phone:whatsapp, address:[field('street',120),field('number',20),neighborhood,current.name,current.uf].filter(Boolean).join(', '), createdAt:now };
    } else {
      fail(canManage(state,uid,isAdmin,city),'Acesso à administração desta cidade necessário.','permission-denied');
      const unit = state.storeUnits?.[owner]?.[id];
      fail(unit?.cityId === city && unit.status === input.expectedStatus && ['approved','rejected','blocked'].includes(input.status),'Confira a situação da unidade.');
      entry = { ...unit, status:input.status, reviewedBy:uid, reviewedAt:now };
    }
    put(state,path,entry);
    put(state,`cityOperations/${city}/units/${id}`,entry);
    const available = Object.values(state.storeUnits?.[owner] || {}).some(unit => unit.cityId === city && unit.status === 'approved');
    put(state,`storeApprovedCities/${owner}/${city}`,available ? true : null);
    return { ok:true, cityId:city, unitId:id };
  }
  if (action === "switchCourierCity" || action === "requestCourierCity") {
    fail(profile?.role === "courier" && current?.enabled === true, "Cidade indisponível para este motoboy.", "permission-denied");
    if (action === "requestCourierCity") {
      const { role, ...entry } = profile;
      const cityMemberships = { ...(entry.cityMemberships || { [cityForProfile(entry)]: entry.accessStatus || "approved" }) };
      fail(!cityMemberships[city] || cityMemberships[city] === "rejected", "Já existe uma solicitação ou acesso para esta cidade.");
      cityMemberships[city] = "pending";
      const next = { ...entry, cityMemberships };
      put(state, `profiles/couriers/${uid}`, next);
      projectProfile(state, uid, "couriers", next, put);
    } else {
      fail(approvedIn(profile, city), "Aguarde a aprovação nesta cidade.", "permission-denied");
      fail(!courierSlots(state, uid).length, "Conclua suas corridas e reservas antes de trocar de cidade.");
      put(state, `courierPresence/${uid}/activeCityId`, city);
      put(state, `courierPresence/${uid}/availableForWork`, false);
    }
    return { ok: true, cityId: city };
  }
  if (action === "proposeCityTariff") {
    fail(current && canManage(state, uid, isAdmin, city), "Acesso administrativo à cidade necessário.", "permission-denied");
    fail(Number.isSafeInteger(input.effectiveAt) && input.effectiveAt > now, "Escolha um horário futuro para a tarifa.");
    let validated;
    try { validated = configure({ ...input, cityId: city, name: current.name, timezone: current.timezone }, current, now).city.rates; }
    catch (error) { fail(false, error.message, "invalid-argument"); }
    const Tariffs = require('./tariffs');
    const before = activeRates(state, city, now) || (city === PILOT ? Tariffs.resolve(state.config, now, require('./default-rates.json')) : null);
    const rates = { ...validated, ...(before ? { rainSede: before.rainSede || 0, bag: before.bag || 0, bankService: before.bankService || 0,
      cardMinimum: before.cardMinimum || 0, lateMinimum: before.lateMinimum || validated.lateMinimum } : {}) };
    put(state, `cityTariffProposals/${city}/${newId}`, { rates, status: "pending", effectiveAt: input.effectiveAt, proposedAt: now, proposedBy: uid });
  } else {
    fail(isAdmin, "Acesso de administrador geral necessário.", "permission-denied");
    if (action === "saveCityConfig") {
      const uf = String(input.uf || "ES").trim().toUpperCase();
      fail(/^[A-Z]{2}$/.test(uf), "Informe a UF.", "invalid-argument");
      let validated;
      try { validated = configure({ ...input, cityId: city }, current, now).city; }
      catch (error) { fail(false, error.message, "invalid-argument"); }
      const { rates, ...cityEntry } = validated;
      saveCities(state, { ...configured, [city]: { ...cityEntry, uf, rates: current?.rates || (city === PILOT ? null : rates),
        destinations: Object.fromEntries((Array.isArray(input.destinations) ? input.destinations : []).filter(id => id !== city && configured[id]).map(id => [id, true])) } }, put);
      if (!current?.rates && city !== PILOT) put(state, `cityPricing/${city}/base`, rates);
    } else if (action === "setCityEnabled") {
      fail(current && typeof input.enabled === "boolean", "Cidade inválida.");
      saveCities(state, { ...configured, [city]: { ...current, enabled: input.enabled } }, put);
    } else if (action === "setCityManager") {
      const target = key(input.uid, "Conta");
      fail(current && typeof input.enabled === "boolean", "Cidade inválida.");
      put(state, `cityManagers/${target}/${city}`, input.enabled ? true : null);
    } else {
      const proposalId = key(input.proposalId, "Proposta");
      const proposal = state.cityTariffProposals?.[city]?.[proposalId];
      fail(current && proposal?.status === "pending" && typeof input.approved === "boolean", "A proposta já foi revisada ou não está disponível.");
      const effectiveAt = input.effectiveAt || proposal.effectiveAt;
      if (input.approved) fail(Number.isSafeInteger(effectiveAt) && effectiveAt > now && !Object.values(state.cityTariffProposals[city]).some(item => item.status === "authorized" && item.effectiveAt === effectiveAt), "Informe uma data futura sem outro reajuste aprovado.");
      put(state, `cityTariffProposals/${city}/${proposalId}`, { ...proposal, status: input.approved ? "authorized" : "returned", effectiveAt, reviewedBy: uid, reviewedAt: now });
      if (input.approved) put(state, `cityPricing/${city}/plans/${proposalId}`, { rates:proposal.rates, effectiveAt });
    }
  }
  put(state, `adminEvents/${uid}_${requestId}`, { action, cityId: city, actorUid: uid, at: now });
  return { ok: true, cityId: city, ...(action === "proposeCityTariff" ? { proposalId: newId } : {}) };
}

module.exports = { PILOT, cities, cityForOrder, cityForProfile, approvedIn, courierCity, canManage, projectProfile, resolveDestination, activeRates, actions, dispatch };
