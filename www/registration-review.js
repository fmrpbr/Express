(() => {
  const section = document.getElementById('simulation-view');
  const header = section.querySelector('header');
  const dialog = document.getElementById('registration-review');
  const frame = section.querySelector('iframe');
  const switchRole = section.querySelector('[data-simulation-role]');
  let exposedProfile, demoRole, session;

  function resize() {
    section.style.setProperty('--simulation-bar', header.offsetHeight + 'px');
  }
  new ResizeObserver(resize).observe(header);
  function discard() {
    if (!session) return;
    try { sessionStorage.removeItem('express-simulation:' + session); } catch {}
    session = undefined;
  }
  function launch() {
    session ||= crypto.randomUUID();
    const url = new URL('./simulacao.html', location.href);
    url.searchParams.set('perfil', demoRole);
    url.searchParams.set('sessao', session);
    switchRole.textContent = demoRole === 'store' ? 'Testar como motoboy' : 'Testar como lojista';
    frame.src = url.href;
  }
  switchRole.addEventListener('click', () => {
    demoRole = demoRole === 'store' ? 'courier' : 'store';
    launch();
  });
  section.querySelector('[data-simulation-reset]').addEventListener('click', () => {
    discard();
    launch();
  });
  dialog.addEventListener('close', () => {
    if (exposedProfile && !frame.hasAttribute('src')) launch();
  });

  window.ExpressRegistrationReview = {
    show(role) {
      if (exposedProfile === role) return;
      exposedProfile = demoRole = role;
      section.hidden = false;
      document.body.classList.add('registration-simulation');
      document.getElementById('registration-review-message').textContent =
        'Seu cadastro está em análise. Enquanto aguarda, você pode simular o painel ' +
        (role === 'store' ? 'do lojista.' : 'do motoboy.');
      dialog.showModal();
    },
    hide() {
      exposedProfile = undefined;
      if (!section.hidden) {
        section.hidden = true;
        discard();
        frame.removeAttribute('src');
      }
      document.body.classList.remove('registration-simulation');
      if (dialog.open) dialog.close();
    }
  };
})();
