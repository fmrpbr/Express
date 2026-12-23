"use strict";
const { randomBytes, createHash } = require("node:crypto");
const { applyCommand, DomainError } = require("./domain");

const MAX_BATCH_SIZE = 24;
const BATCH_WINDOW_MS = 12;
const POSITION_WAIT_MS = 2000;

function createCommandHandler(db, clock = Date.now, updatePosition) {
  const pending = [];
  let timer, flushing = false, latestOrderWrite;

  async function commit(operations) {
    let outcomes;
    const apply = current => {
      let state = current || {};
      let changed = false;
      // Recompute every outcome when Firebase retries against a newer snapshot.
      outcomes = operations.map(({ auth, command, context }) => {
        try {
          const result = applyCommand(state, auth, command, context);
          state = result.state;
          changed = true;
          return { value: result.result };
        } catch (error) {
          return { error };
        }
      });
      if (changed) return state;
    };

    // On a cold connection the SDK can first provide null for an existing database.
    let transaction = await db.ref().transaction(current => {
      outcomes = undefined;
      return current === null ? {} : apply(current);
    }, undefined, false);
    if (!outcomes) transaction = await db.ref().transaction(apply, undefined, false);

    if (!outcomes || (!transaction.committed && outcomes.some(outcome => !outcome.error))) {
      throw new DomainError("unavailable", "A gravação não foi confirmada. Tente novamente.");
    }
    return outcomes;
  }

  async function flush() {
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (flushing || !pending.length) return;
    flushing = true;
    const batch = pending.splice(0, MAX_BATCH_SIZE);
    try {
      const outcomes = await commit(batch.map(item => item.operation));
      batch.forEach(({ resolve, reject }, index) => {
        const outcome = outcomes[index];
        if (outcome.error) reject(outcome.error);
        else resolve(outcome.value);
      });
    } catch (error) {
      batch.forEach(item => item.reject(error));
    } finally {
      flushing = false;
      if (pending.length) void flush();
    }
  }

  return async (auth, command, trustedIhub, accountDeletionPhase) => {
    if (!command || typeof command !== "object") throw new DomainError("invalid-argument", "Operação inválida.");
    const payload = JSON.stringify(command);
    if (Buffer.byteLength(payload) > 12000) throw new DomainError("invalid-argument", "Operação inválida.");
    const context = {
      now: clock(), newId: db.ref("orders").push().key,
      token: randomBytes(32).toString("hex"),
      fingerprint: createHash("sha256").update(payload).digest("hex"), trustedIhub, accountDeletionPhase
    };
    if (command.action === "location" && updatePosition) {
      // Give a pending order batch a head start without indefinitely delaying GPS.
      const orderWrite = latestOrderWrite;
      if (orderWrite) await new Promise(resolve => {
        const timeout = setTimeout(resolve, POSITION_WAIT_MS);
        const done = () => { clearTimeout(timeout); resolve(); };
        orderWrite.then(done, done);
      });
      return updatePosition(auth, command, context);
    }
    const operation = { auth, command, context };
    if (command.action === "accept" || (command.action === "saveOrder" && !command.orderId)) {
      const response = new Promise((resolve, reject) => {
        pending.push({ operation, resolve, reject });
        if (flushing) return;
        if (pending.length >= MAX_BATCH_SIZE) void flush();
        else if (!timer) timer = setTimeout(flush, BATCH_WINDOW_MS);
      });
      latestOrderWrite = response;
      const settled = () => { if (latestOrderWrite === response) latestOrderWrite = undefined; };
      response.then(settled, settled);
      return response;
    }
    const [outcome] = await commit([operation]);
    if (outcome.error) throw outcome.error;
    return outcome.value;
  };
}
module.exports = { createCommandHandler };
