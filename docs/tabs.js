// Flikhantering: Affärer, Quiz och Ordlista. Varje flik har ett <main id="view-NAMN"> och en hash i adressen.
(() => {
  const VIEWS = { home: '#idag', deals: '', news: '#nyheter', stocks: '#aktier', market: '#bors', jobs: '#jobb', quiz: '#quiz', glossary: '#ordlista', interview: '#intervju', profile: '#profil', portfolio: '#portfolj' };

  function show(view) {
    if (!(view in VIEWS)) view = 'deals';
    for (const v of Object.keys(VIEWS)) document.querySelector(`#view-${v}`).hidden = v !== view;
    document.querySelector('#filters').hidden = view !== 'deals';
    document.body.dataset.view = view; // börsrutorna visas bara på Aktier
    if (view === 'stocks' && window.onIndicesShow) window.onIndicesShow();
    if (window.updateNav) window.updateNav(view);
    document.querySelectorAll('.tab').forEach((t) => {
      const on = t.dataset.view === view;
      t.classList.toggle('active', on);
      if (on && t.scrollIntoView) t.scrollIntoView({ inline: 'center', block: 'nearest' }); // flikraden kan rullas i sidled
    });
    try { history.replaceState(null, '', VIEWS[view] || location.pathname + location.search); } catch {}
    if (view === 'home' && window.onHomeShow) window.onHomeShow();
    if (view === 'news' && window.onNewsShow) window.onNewsShow();
    if (view === 'stocks' && window.onStocksShow) window.onStocksShow();
    if (view === 'market' && window.onMarketShow) window.onMarketShow();
    if (view === 'jobs' && window.onJobsShow) window.onJobsShow();
    if (view === 'quiz' && window.onQuizShow) window.onQuizShow();
    if (view === 'glossary' && window.onGlossaryShow) window.onGlossaryShow();
    if (view === 'interview' && window.onInterviewShow) window.onInterviewShow();
    if (view === 'profile' && window.onProfileShow) window.onProfileShow();
    if (view === 'portfolio' && window.onPortfolioShow) window.onPortfolioShow();
    window.scrollTo(0, 0);
  }

  window.showView = show;

  // när den stora delen av headern har skrollats förbi visas det lilla märket i menyraden
  const header = document.querySelector('header');
  new IntersectionObserver(([e]) => header.classList.toggle('stuck', !e.isIntersecting)).observe(document.querySelector('#brandbar'));
  // loggan (stor och liten) går till startsidan
  // startsidan är Idag
  const first = () => 'home';
  const home = () => { if (window.onStocksHome) window.onStocksHome(); show(first()); };
  document.querySelector('#mark').addEventListener('click', home);
  document.querySelector('h1').addEventListener('click', home);

  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    if (t.dataset.view === 'stocks') { if (window.onStocksHome) window.onStocksHome(); return show('stocks'); }
    if (t.dataset.view === 'market' && window.onMarketHome) window.onMarketHome(); // fliken Börs går alltid till översikten
    show(t.dataset.view);
  }));
  const start = Object.keys(VIEWS).find((v) => VIEWS[v] && VIEWS[v] === location.hash && (v === 'profile' || v === 'home' || window.features.has(v)));
  // annars startsidan, men länkar till en viss affär eller ett jobb att spara öppnar sin egen flik
  show(start || (new URLSearchParams(location.search).has('deal') ? 'deals' : window.__pendingAdd ? 'jobs' : first()));
})();
