(() => {
  const overlay = document.getElementById('order-sheet-overlay');
  const form = document.getElementById('mobile-order-form');
  const panels = [...form.querySelectorAll('[data-order-panel]')];
  const body = form.querySelector('.sheet-body');
  const previous = form.querySelector('[data-order-previous]');
  const next = form.querySelector('[data-order-next]');
  const submit = document.getElementById('btn-submit-order');
  const title = document.getElementById('sheet-title-text');
  const extras = document.getElementById('order-service-options');
  const narrow = matchMedia('(max-width: 759px)');
  const screen = document.querySelector('.app');
  let step = 0;
  let opener;
  let validateAddress;
  const visual = window.visualViewport;
  const editable = 'textarea, input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]):not([type=date])';
  let viewportWidth = 0, viewportHeight = 0, pendingLayout = 0;
  function visibleHeight() { return visual?.height || window.innerHeight; }
  function syncKeyboard() {
    pendingLayout = 0;
    if (!overlay.classList.contains('active')) return;
    const field = document.activeElement;
    const editing = field?.matches(editable) && form.contains(field) && !field.readOnly;
    const width = window.innerWidth;
    const height = visibleHeight();
    if (Math.abs(width - viewportWidth) > 32 || !editing) { viewportWidth = width; viewportHeight = height; }
    const keyboard = editing && (narrow.matches || document.documentElement.classList.contains('native-app')) &&
      Math.max(viewportHeight, window.innerHeight) - height > 110;
    overlay.toggleAttribute('data-keyboard-open', Boolean(keyboard));
    if (!keyboard) return;
    overlay.style.setProperty('--order-keyboard-height', height + 'px');
    overlay.style.setProperty('--order-keyboard-top', (visual?.offsetTop || 0) + 'px');
    const viewport = body.getBoundingClientRect(), box = field.getBoundingClientRect();
    if (box.bottom > viewport.bottom - 14) body.scrollTop += box.bottom - viewport.bottom + 14;
    else if (box.top < viewport.top + 12) body.scrollTop -= viewport.top - box.top + 12;
  }
  function queueKeyboardLayout() {
    if (!pendingLayout && overlay.classList.contains('active')) pendingLayout = requestAnimationFrame(syncKeyboard);
  }
  visual?.addEventListener('resize', queueKeyboardLayout);
  visual?.addEventListener('scroll', queueKeyboardLayout);
  window.addEventListener('resize', queueKeyboardLayout);
  form.addEventListener('focusin', queueKeyboardLayout);
  form.addEventListener('focusout', queueKeyboardLayout);

  function sync() {
    const staged = narrow.matches;
    panels.forEach((panel, index) => { panel.hidden = staged && index !== step; });
    previous.hidden = !staged || step === 0;
    next.hidden = !staged || step !== 0;
    submit.hidden = (staged && step === 0) || form.dataset.ihubReview === 'true';
  }

  function showStep(index, focus = true) {
    step = index;
    sync();
    body.scrollTop = 0;
    if (focus) panels[index].querySelector('h2').focus({ preventScroll: true });
  }

  function advance() {
    const invalid = [...panels[0].querySelectorAll('input, select, textarea')].find(field =>
      field.willValidate && field.getClientRects().length > 0 && !field.validity.valid
    );
    if (invalid) {
      invalid.reportValidity();
      return;
    }
    if (validateAddress && !validateAddress()) return;
    showStep(1);
  }

  previous.addEventListener('click', () => showStep(0));
  next.addEventListener('click', advance);
  narrow.addEventListener('change', sync);
  form.addEventListener('keydown', event => {
    if (narrow.matches && step === 0 && event.key === 'Enter' && !event.isComposing && event.target.matches('input:not([type="checkbox"])')) {
      event.preventDefault();
      advance();
    }
  });
  form.addEventListener('invalid', event => {
    const detail = event.target.closest('details');
    if (detail) detail.open = true;
    const index = panels.indexOf(event.target.closest('[data-order-panel]'));
    if (narrow.matches && index >= 0 && panels[index].hidden) showStep(index, false);
  }, true);
  overlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') window.__expressUI.closeSheet();
  });

  window.ExpressOrderRequest = {
    showAddress() { if (step !== 0) showStep(0, false); },
    open(checkAddress) {
      opener = document.activeElement;
      validateAddress = checkAddress;
      panels[0].querySelector('h2').textContent = form.dataset.mode === 'quote' ? 'Local do serviço' : 'Cliente e endereço';
      extras.open = Boolean(form.elements.manualOrigin?.value || form.elements.notes.value || form.elements.fragile.checked || form.elements.importantNotes.checked || form.elements.bag.checked || form.elements.bank.checked);
      screen.inert = true;
      overlay.classList.add('active');
      showStep(0, false);
      title.focus({ preventScroll: true });
      syncKeyboard();
    },
    close() {
      overlay.classList.remove('active');
      overlay.removeAttribute('data-keyboard-open');
      screen.inert = false;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    },
  };
})();
