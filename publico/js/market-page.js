/* Dedicated Market page chrome: reuse the dashboard's theme and login. */
(() => {
  'use strict';
  const KEY='criptopro_theme_v3',toggle=document.getElementById('smThemeToggle'),meta=document.getElementById('smThemeColor');
  if(!toggle)return;
  function sessionPresent(){
    try{return !!localStorage.getItem('token');}catch(_){return false;}
  }
  function apply(theme){
    theme=theme==='dark'?'dark':'light';
    document.documentElement.setAttribute('data-cp-theme',theme);
    document.body.classList.toggle('cp-dark',theme==='dark');
    document.body.classList.toggle('cp-light',theme==='light');
    toggle.textContent=theme==='dark'?'☀ Claro':'☾ Escuro';
    toggle.setAttribute('aria-label',theme==='dark'?'Mudar para tema claro':'Mudar para tema escuro');
    if(meta)meta.content=theme==='dark'?'#101925':'#f4f6fa';
  }
  if(!sessionPresent()){location.replace('/login.html');return;}
  let preferred='light';try{preferred=localStorage.getItem(KEY);}catch(_){}
  apply(preferred);
  toggle.addEventListener('click',()=>{
    const next=document.documentElement.getAttribute('data-cp-theme')==='dark'?'light':'dark';
    try{localStorage.setItem(KEY,next);}catch(_){}
    apply(next);
  });
  window.addEventListener('storage',e=>{
    if(e.key===KEY)apply(e.newValue);
    if((e.key==='token'||e.key===null)&&!sessionPresent())location.replace('/login.html');
  });
  window.addEventListener('pageshow',e=>{
    if(!sessionPresent()){location.replace('/login.html');return;}
    // Re-check access, account balances and any pending orders on BFCache restoration.
    if(e.persisted)location.reload();
  });
})();
