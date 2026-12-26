'use strict';

// Deliberately fail closed. No external payment request, QR code, card checkout,
// credit or ledger entry can be generated without a reviewed production adapter
// and a verified per-user account mapping. Sandbox flags cannot enable deposits.
function realDepositStatus(){
  return {
    mode:'REAL',currency:'BRL',available:false,accountVerified:false,
    verificationStatus:'PENDING_PARTNER',
    historyAvailable:false,history:[],
    methods:[
      {id:'PIX',name:'Pix',candidate:'Transfero',enabled:false,status:'PARTNER_PENDING',
        reason:'Aguardando contratação, conta individual verificada e integração de Pix em produção.',
        fee:null,min:null,max:null,settlement:null},
      {id:'CARD',name:'Cartão de crédito',candidate:null,enabled:false,status:'PROCESSOR_PENDING',
        reason:'Aguardando aprovação de um processador para aportes com cartão destinados a criptoativos.',
        fee:null,min:null,max:null,settlement:null}
    ]
  };
}
function rejectDeposit(){
  // A request must not be treated as an order, reserve balance, or start a charge.
  return {success:false,code:'REAL_DEPOSITS_NOT_ENABLED',message:'Depósitos reais ainda não habilitados. Nenhuma cobrança ou crédito foi criado.'};
}
module.exports={realDepositStatus,rejectDeposit};
