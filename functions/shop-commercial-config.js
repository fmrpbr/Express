"use strict";

// Chaves centrais de ativação comercial (Express 4.0.1, homologação).
// Nesta etapa são somente leitura e todas nascem desligadas: não há ação
// de API para ligá-las, e nenhum valor gravado no banco as ativa. A
// homologação dos limites/recursos acontece apenas com commercialPlans
// nos emuladores demo (functions/index.js); fora deles a loja mantém o
// acesso integral atual. Estas chaves registram que a ativação comercial
// geral está desligada e não substituem mecanismos já homologados: a
// taxa semanal, por exemplo, continua seletiva por loja
// (expressWeeklyFees/{uid}.enabled, padrão false, com aceite da loja).
const activationDefaults = Object.freeze({
  commercialization: false,
  newTrials: false,
  restrictions: false,
  autoClose: false,
  billing: false,
  weeklyFee: false,
  delinquencySuspension: false,
  paidAI: false,
  autoCampaigns: false,
});

function commercialActivation() {
  return { ...activationDefaults };
}

module.exports = { activationDefaults, commercialActivation };
