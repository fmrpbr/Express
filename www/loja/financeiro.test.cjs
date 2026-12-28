const test = require("node:test");
const assert = require("node:assert/strict");
const {financeReview,reviewAmount,commissionEstimate} = require("./financeiro");
test("frete inclui custo de retorno uma vez e cartões não incluem Pix",()=>{
  const data=Object.freeze({gross:10001,orders:2,freight:700,courier:1200,
    methods:{credit:3000,debit:2000,pix:5001},fees:100});
  assert.deepEqual(financeReview(data),{ticket:5001,freightBalance:-500,cards:5000,pix:5001});
  assert.equal(financeReview({...data,orders:0,gross:0}).ticket,null);
});
test("extrato distingue campo em branco, zero e formato inválido",()=>{
  assert.equal(reviewAmount(" "),null);
  assert.equal(reviewAmount("0"),0);
  assert.equal(reviewAmount("12,3"),1230);
  assert.equal(reviewAmount("0.01"),1);
  for(const x of ["1.000,00","-2","3e2","0,111","<b>"]) assert.ok(Number.isNaN(reviewAmount(x)));
});
test("comissão simulada arredonda centavos e respeita limites",()=>{
  assert.equal(commissionEstimate(100000,"2,99"),2990);
  assert.equal(commissionEstimate(1,"50"),1);
  assert.equal(commissionEstimate(101,"100"),101);
  assert.equal(commissionEstimate(101,"0"),0);
  assert.equal(commissionEstimate(0,""),null);
  assert.ok(Number.isNaN(commissionEstimate(101,"100,01")));
});
