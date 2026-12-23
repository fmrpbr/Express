'use strict';

const { createHash } = require('node:crypto');

function addressKey(customer) {
  const parts = [customer.client, customer.clientStreet, customer.clientNumber,
    customer.clientNeighborhood, customer.city, customer.clientReference].map(value =>
    String(value || '').normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase());
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function findPhoneCustomer(state, uid, addressId, phone) {
  let found = '';
  const digits = String(phone || '').replace(/\D/g, '');
  const requested = [10, 11].includes(digits.length) ? '55' + digits : digits;
  for (const [key, entry] of Object.entries(state.storeCustomers?.[uid] || {})) {
    if (requested && key !== requested) continue;
    const address = { client: entry.name, clientStreet: entry.street, clientNumber: entry.number,
      clientNeighborhood: entry.neighborhood, city: entry.city, clientReference: entry.reference };
    if (addressKey(address) !== addressId) continue;
    if (found) return null;
    found = key;
  }
  return found;
}

function record(state, uid, id, order, previous, now, put) {
  const addressId = addressKey(order);
  const directory = state.storeCustomersByAddress?.[uid];
  if (previous?.client) {
    const oldAddress = addressKey(previous);
    if (oldAddress === addressId) return false;
    if (directory?.[oldAddress]?.orders?.[id]) {
      put(state, `storeCustomersByAddress/${uid}/${oldAddress}/orders/${id}`, null);
    }
  }
  if (directory?.[addressId]) return true;
  // The existing phone-based directory still handles requests with a phone.
  if (order.phone) return false;
  const matchesPhone = findPhoneCustomer(state, uid, addressId) !== "";
  put(state, `storeCustomersByAddress/${uid}/${addressId}`, {
    name: order.client, street: order.clientStreet, number: order.clientNumber,
    neighborhood: order.clientNeighborhood, city: order.city, reference: order.clientReference,
    createdAt: now, updatedAt: now, ...(!matchesPhone && { orders: { [id]: true } })
  });
  return matchesPhone;
}

function merge(state, uid, id, order, now, put, fail) {
  fail(order?.storeId === uid && order.client && !order.externalOrder, 'Cadastro de cliente indisponível.', 'not-found');
  const addressId = addressKey(order);
  const customer = state.storeCustomersByAddress?.[uid]?.[addressId];
  fail(customer, 'O cadastro encontrado não está mais disponível.', 'not-found');
  const phoneKey = findPhoneCustomer(state, uid, addressId, order.phone);
  fail(!customer.phoneCustomerKey || !phoneKey || customer.phoneCustomerKey === phoneKey,
    'Os cadastros têm telefones diferentes. Confira os dados antes de unificar.');
  put(state, `storeCustomersByAddress/${uid}/${addressId}`, {
    ...customer, updatedAt: now, orders: { ...customer.orders, [id]: true }, ...(phoneKey && { phoneCustomerKey: phoneKey })
  });
}

module.exports = { record, merge };
