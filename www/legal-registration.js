(() => {
  const dialog = document.getElementById('legal-registration');
  const form = dialog.querySelector('form');
  const heading = dialog.querySelector('h2');
  const reader = dialog.querySelector('.legal-reader');
  const feedback = dialog.querySelector('[data-legal-feedback]');
  const confirm = dialog.querySelector('[value="accept"]');
  const tabs = [...dialog.querySelectorAll('[data-legal-tab]')];
  let documents;
  let ready = false;
  let selected = 0;
  let loading;

  async function loadDocuments() {
    const response = await fetch('./legal-release.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('Versão indisponível');
    const release = await response.json();
    return Promise.all(tabs.map(async tab => {
      const document = release[tab.dataset.legalTab];
      const source = await fetch(document.path, { cache: 'no-store' });
      if (!source.ok) throw new Error('Documento indisponível');
      const html = (await source.text()).replace(/\r\n/g, '\n');
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(html));
      const sha256 = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
      const article = new DOMParser().parseFromString(html, 'text/html').querySelector('article');
      if (sha256 !== document.sha256 || !article) throw new Error('Documento divergente');
      return { ...document, article };
    }));
  }

  function select(index) {
    selected = index;
    tabs.forEach((tab, position) => tab.setAttribute('aria-pressed', String(position === index)));
    if (!documents) return;
    const article = documents[index].article.cloneNode(true);
    for (const link of article.querySelectorAll('a')) {
      const absolute = new URL(link.getAttribute('href'), new URL(documents[index].path, location.href));
      link.href = absolute.href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    reader.replaceChildren(article);
    reader.scrollTop = 0;
  }

  function updateConfirm() {
    confirm.disabled = !ready || !form.elements.terms.checked || !form.elements.privacy.checked;
  }
  form.addEventListener('change', updateConfirm);
  tabs.forEach((tab, index) => tab.addEventListener('click', () => select(index)));

  window.ExpressLegalRegistration = {
    confirm() {
      if (dialog.open) return Promise.resolve(null);
      ready = false;
      documents = null;
      dialog.returnValue = '';
      form.reset();
      updateConfirm();
      select(0);
      reader.textContent = 'Carregando os documentos…';
      feedback.textContent = '';
      dialog.showModal();
      heading.focus();
      return new Promise(resolve => {
        dialog.addEventListener('close', () => {
          if (!ready || dialog.returnValue !== 'accept' || confirm.disabled) return resolve(null);
          const [terms, privacy] = documents.map(({ version, sha256 }) => ({ version, sha256 }));
          const channel = window.Capacitor?.isNativePlatform?.() ? 'android' :
            matchMedia('(display-mode: standalone)').matches || navigator.standalone ? 'pwa' : 'web';
          resolve({ terms, privacy, channel, termsAccepted: true, privacyAcknowledged: true });
        }, { once: true });
        const request = loading = loadDocuments();
        request.then(loaded => {
          if (!dialog.open || loading !== request) return;
          documents = loaded;
          ready = true;
          select(selected);
          updateConfirm();
        }).catch(() => {
          if (!dialog.open || loading !== request) return;
          reader.textContent = '';
          feedback.textContent = 'Não foi possível carregar os documentos. Volte e tente novamente.';
        });
      });
    }
  };
})();
