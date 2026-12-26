'use strict';
const {settleReturns}=require('./domain');
async function releaseDueReturns(db,now=Date.now()){
 // Economia: lê só returnTimers; sem retorno vencido, nenhuma
 // transação na raiz (que baixaria o banco inteiro).
 const timers=(await db.ref('returnTimers').get()).val()||{};
 if(!Object.values(timers).some(timer=>timer&&timer.until<=now))return null;
 return db.ref().transaction(state=>state===null?{}:settleReturns(state,now)||undefined,undefined,false);
}
module.exports={releaseDueReturns};
