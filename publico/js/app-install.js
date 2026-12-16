/* Instalação PWA: não exige permissão de notificação nem cacheia dados da conta. */
(function(){
  let deferredPrompt=null;
  const display=window.matchMedia('(display-mode: standalone)');
  const installed=()=>display.matches||navigator.standalone===true;
  function update(){
    document.querySelectorAll('[data-install-app]').forEach(btn=>{btn.hidden=installed();});
  }
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();deferredPrompt=event;update();
  });
  window.addEventListener('appinstalled',()=>{deferredPrompt=null;update();});
  if(display.addEventListener)display.addEventListener('change',update);
  function instructions(){
    const old=document.getElementById('cpInstallDialog');if(old){old.showModal();return;}
    const dialog=document.createElement('dialog');dialog.id='cpInstallDialog';dialog.className='cp-install-dialog';
    const title=document.createElement('h2');title.textContent='Instalar CriptoPro';
    const text=document.createElement('p');
    const ua=navigator.userAgent||'';
    text.textContent=/iPhone|iPad|iPod/i.test(ua)?'No Safari, toque em Compartilhar e depois em Adicionar à Tela de Início. Abra o CriptoPro pelo novo ícone.':
      /Android/i.test(ua)?'No Chrome, abra o menu de três pontos e escolha Instalar app ou Adicionar à tela inicial. Abra o CriptoPro pelo novo ícone.':
      'No Chrome ou Edge, procure o ícone de instalação na barra de endereço ou a opção Instalar CriptoPro no menu do navegador.';
    const close=document.createElement('button');close.type='button';close.textContent='Entendi';close.addEventListener('click',()=>dialog.close());
    dialog.setAttribute('aria-label','Como instalar CriptoPro');dialog.append(title,text,close);document.body.append(dialog);
    if(typeof dialog.showModal==='function')dialog.showModal();else{window.alert(text.textContent);dialog.remove();}
  }
  async function install(){
    if(installed())return;
    if(!deferredPrompt){instructions();return;}
    const prompt=deferredPrompt;deferredPrompt=null;
    try{await prompt.prompt();await prompt.userChoice;}catch(_){instructions();}
    update();
  }
  function ready(){
    document.querySelectorAll('[data-install-app]').forEach(btn=>btn.addEventListener('click',install));update();
    if(window.isSecureContext&&'serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}).catch(error=>console.warn('CriptoPro: instalação indisponível',error.name));
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready);else ready();
})();
