const tariffs=require('./tariffs');
const {settle,latest}=tariffs;
async function activateTariffs(db,now=Date.now()){
  // Economia: só transaciona na raiz quando há aviso de tabela/chuva
  // devido. A checagem lê só config + os avisos pontuais, sem baixar
  // o banco inteiro a cada ciclo do agendador.
  const [plans,cancellations,rain]=await Promise.all([
    db.ref('config/tariffPlans').get(),
    db.ref('config/tariffCancellations').get(),
    db.ref('config/rainPlans').get(),
  ]);
  const current=latest(plans.val()||{},cancellations.val()||{},now);
  const weather=latest(rain.val()||{}, {},now);
  const due=[];
  if(current)due.push('tariff_active_'+current[0]);
  if(weather&&(!weather[1].enabled||current))due.push('rain_active_'+weather[0]);
  if(!due.length)return null;
  const notices=await Promise.all(due.map(id=>db.ref('systemNotices/'+id).get()));
  if(notices.every(snap=>snap.exists()))return null;
  return db.ref().transaction(state=>state===null?{}:settle(state,now)||undefined,undefined,false);
}
module.exports={activateTariffs};
