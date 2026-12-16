(function(){
  function init(){
    const nav=document.getElementById('cpMobileNav'),more=document.getElementById('cpMobileMore'),menu=document.querySelector('.header-right');
    if(!nav||!more||!menu)return;
    document.documentElement.classList.add('cp-mobile-ready');
    function close(){more.setAttribute('aria-expanded','false');menu.classList.remove('mobile-open');}
    more.addEventListener('click',()=>{
      const open=more.getAttribute('aria-expanded')!=='true';
      more.setAttribute('aria-expanded',String(open));menu.classList.toggle('mobile-open',open);
    });
    nav.querySelectorAll('a').forEach(a=>a.addEventListener('click',close));
    menu.addEventListener('click',e=>{if(e.target.closest('a,button')&&!e.target.closest('[data-install-app]'))close();});
    document.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
    document.addEventListener('click',e=>{if(!menu.contains(e.target)&&!nav.contains(e.target))close();});
    window.matchMedia('(min-width:721px)').addEventListener?.('change',close);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
