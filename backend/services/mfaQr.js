'use strict';
const QRCode=require('../vendor/QRCode'),level=require('../vendor/QRCode/QRErrorCorrectLevel');
function uri(secret,email){
 if(!/^[A-Z2-7]{32}$/.test(secret))throw Error('Invalid setup key');
 const label=encodeURIComponent('CriptoPro:'+Array.from(String(email)).slice(0,100).join(''));
 return 'otpauth://totp/'+label+'?secret='+secret+'&issuer=CriptoPro&algorithm=SHA1&digits=6&period=30';
}
function matrix(secret,email){
 const qr=new QRCode(-1,level.M);qr.addData(uri(secret,email));qr.make();
 return Array.from({length:qr.getModuleCount()},(_,y)=>Array.from({length:qr.getModuleCount()},(_,x)=>qr.isDark(y,x)?'1':'0').join(''));
}
module.exports={uri,matrix};
