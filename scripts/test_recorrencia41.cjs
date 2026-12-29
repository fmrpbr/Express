"use strict";
// Executar apenas com credenciais e comprador de TESTE do Mercado Pago.
// Cria somente uma proposta pendente, sem cartão, sem assinatura autorizada.
const assert = require("node:assert/strict");
const {randomUUID}=require("node:crypto");
function proposal(env) {
  const {MP_TEST_TOKEN:token,MP_TEST_BUYER:email}=env;
  assert(/^TEST-[\w-]+$/.test(token||""),"Configure MP_TEST_TOKEN de sandbox.");
  assert(/^[\w.-]+@testuser\.com$/i.test(email||""),"Use comprador de teste.");
  return {reason:"Express Delivery · homologação 4.1",
    external_reference:"sandbox-"+randomUUID(),payer_email:email,
    auto_recurring:{frequency:1,frequency_type:"months",transaction_amount:29.90,currency_id:"BRL"},
    back_url:"https://www.expressentregas.com.br/loja/",status:"pending"};
}
async function run(env,request) {
  const body=proposal(env);
  const response=await request("https://api.mercadopago.com/preapproval",{
    method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),
    headers:{Authorization:"Bearer "+env.MP_TEST_TOKEN,"Content-Type":"application/json"},
    body:JSON.stringify(body)
  });
  if(!response.ok) throw Error("HTTP "+response.status);
  const result=await response.json();
  return result.status==="pending" && result.external_reference===body.external_reference &&
    result.auto_recurring?.currency_id==="BRL" && result.auto_recurring?.transaction_amount===29.9;
}
module.exports={run};
if(require.main===module)run(process.env,fetch).then(ok=>{
  if(!ok)throw Error();
  console.log("Proposta pendente de teste validada.");
}).catch(()=>{console.error("Proposta não validada. Confira as credenciais de teste e o painel antes de repetir.");process.exitCode=1;});
