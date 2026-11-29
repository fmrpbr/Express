(() => {
  'use strict';

  const official = '5527997042327';
  const labels = { store: 'Lojista', courier: 'Motoboy', admin: 'Administrador', manager: 'Gerente municipal' };
  const greetings = {
    store: 'Olá! Sou lojista do Express Entregas e preciso de ajuda.',
    courier: 'Olá! Sou motoboy do Express Entregas e preciso de ajuda.',
    general: 'Olá! Preciso de ajuda com o Express Entregas.'
  };
  let settings = {};
  let getContext = () => ({});
  let refresh;
  let active;

  function contact(cityId) {
    const global = settings.whatsapp || {};
    const local = Object.hasOwn(settings.cities || {}, cityId) ? settings.cities[cityId] : {};
    return {
      enabled: global.enabled !== false,
      phone: local.phone || global.phone || official,
      hours: local.hours || global.hours || ''
    };
  }

  function formatPhone(phone) {
    return phone.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');
  }

  function clean(value, max) {
    return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  }

  function message({ role, name, city, orderCode } = {}) {
    const kind = role === 'store' || role === 'courier' ? role : 'general';
    const greeting = settings.whatsapp?.greetings?.[kind] || greetings[kind];
    const details = [];
    if (Object.hasOwn(labels, role) && (kind === 'general' || greeting !== greetings[kind])) details.push('Perfil: ' + labels[role]);
    if (clean(name, 100)) details.push((role === 'store' ? 'Estabelecimento: ' : 'Nome: ') + clean(name, 100));
    if (clean(city, 100)) details.push('Cidade: ' + clean(city, 100));
    if (typeof orderCode === 'string' && /^[A-Za-z0-9_-]{1,50}$/.test(orderCode)) details.push('Corrida: ' + orderCode);
    return [greeting, details.join('\n')].filter(Boolean).join('\n\n');
  }

  function show(title, body, className) {
    const dialog = document.createElement('dialog');
    dialog.className = 'express-support-dialog ' + className;
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = '<header><h2></h2><button type="button" data-support-close aria-label="Fechar">×</button></header>' + body;
    dialog.querySelector('h2').textContent = title;
    dialog.querySelector('[data-support-close]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  function updateContact() {
    if (!active?.dialog.open) return;
    const { dialog, context, draft, link } = active;
    const { enabled, phone, hours } = contact(context.cityId);
    if (!active.edited) draft.value = message(context);
    dialog.querySelector('[data-support-number]').textContent = enabled ? 'WhatsApp ' + formatPhone(phone) : 'Atendimento por WhatsApp indisponível.';
    dialog.querySelector('[data-support-hours]').textContent = enabled && hours ? hours : '';
    draft.disabled = !enabled;
    link.hidden = !enabled;
    if (enabled) {
      const url = new URL('https://wa.me/' + phone);
      url.searchParams.set('text', draft.value);
      link.href = url.href;
    } else link.removeAttribute('href');
  }

  function open(trigger) {
    if (active?.dialog.open) return;
    const context = getContext(trigger) || {};
    trigger.closest('#store-menu, #store-account')?.close();
    const dialog = show('Ajuda e Suporte',
      '<p data-support-number role="status"></p><p data-support-hours></p>' +
      '<label for="express-support-message">Mensagem para a equipe</label>' +
      '<textarea id="express-support-message" rows="5" maxlength="1200" data-preserve-case></textarea>' +
      '<p class="support-hint">Você pode editar a mensagem antes de abrir o WhatsApp.</p>' +
      '<a class="support-primary" target="_blank" rel="noopener noreferrer">Abrir WhatsApp</a>', 'support-contact');
    const draft = dialog.querySelector('textarea');
    const link = dialog.querySelector('a');
    active = { context, dialog, draft, link, edited: false };
    draft.addEventListener('input', () => { active.edited = true; updateContact(); });
    link.addEventListener('click', event => {
      if (window.Capacitor?.isNativePlatform?.() && link.hasAttribute('href')) {
        event.preventDefault();
        window.location.assign(link.href);
      }
    });
    dialog.addEventListener('close', () => { if (active?.dialog === dialog) active = null; }, { once: true });
    updateContact();
    if (refresh) void refresh();
  }

  function setSettings(value) {
    settings = value || {};
    updateContact();
  }

  document.addEventListener('click', event => {
    const trigger = event.target.closest?.('[data-help-support]');
    if (trigger) { event.preventDefault(); open(trigger); }
  });

  function configure({ context, refreshSettings } = {}) {
    if (context) getContext = context;
    refresh = refreshSettings;
  }

  function connectPublicPage() {
    const config = window.EXPRESS_FIREBASE_CONFIG;
    if (!config?.databaseURL) return;
    const endpoint = new URL('/support/settings.json', config.databaseURL);
    if (config.useEmulators === true && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
      endpoint.protocol = 'http:';
      endpoint.host = '127.0.0.1:9000';
      endpoint.searchParams.set('ns', config.projectId + '-default-rtdb');
    }
    let pending;
    const load = () => pending ||= fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(5000) })
      .then(response => response.ok ? response.json().then(setSettings) : undefined).catch(() => {}).finally(() => { pending = null; });
    configure({ refreshSettings: load });
    void load();
  }

  function edit(options) {
    if (document.querySelector('dialog.support-editor[open]')) return;
    const global = options.action === 'saveGlobal';
    const adminCity = options.action === 'saveCity';
    const current = settings.whatsapp || {};
    const revision = settings.revision || 0;
    const cityField = '<div class="support-field"><label for="express-support-city">Cidade</label><select id="express-support-city" name="cityId" required></select></div>';
    const phoneField = '<label>WhatsApp<input name="phone" type="tel" maxlength="28" placeholder="(27) 99704-2327" ' + (global ? 'required' : '') + '></label>';
    const hoursField = '<label>Horário de atendimento<input name="hours" maxlength="160" placeholder="Ex. Seg. a sex., 8h às 18h" data-preserve-case></label>';
    const check = (name, label) => '<label class="support-check"><input name="' + name + '" type="checkbox"> ' + label + '</label>';
    const customMessages = [['store', 'lojista'], ['courier', 'motoboy'], ['general', 'geral']].map(([name, label]) =>
      '<label>Mensagem inicial, ' + label + '<textarea name="' + name + 'Greeting" rows="2" maxlength="320" data-preserve-case></textarea></label>').join('');
    const dialog = show(global ? 'WhatsApp oficial' : 'Atendimento por cidade',
      '<form>' + (global ? check('enabled', 'Ativar WhatsApp de suporte') : cityField) + phoneField +
      (!global ? '<small>Deixe o número vazio para usar o WhatsApp oficial.</small>' : '') +
      (global || adminCity ? hoursField : '') + (global ? customMessages : '') +
      (adminCity ? check('allowManager', 'Permitir que os gerentes desta cidade alterem o número local') : '') +
      '<p data-support-feedback role="status"></p><button type="submit" class="support-primary">Salvar</button></form>', 'support-editor');
    const form = dialog.querySelector('form');
    const fields = form.elements;
    const feedback = dialog.querySelector('[data-support-feedback]');
    function fillCity() {
      const id = fields.cityId.value;
      const city = settings.cities?.[id] || {};
      fields.phone.value = city.phone ? formatPhone(city.phone) : '';
      if (adminCity) {
        fields.hours.value = city.hours || '';
        fields.allowManager.checked = options.permissions[id] === true;
      }
    }
    if (global) {
      fields.phone.value = formatPhone(current.phone || official);
      fields.enabled.checked = current.enabled !== false;
      fields.hours.value = current.hours || '';
      for (const kind of Object.keys(greetings)) fields[kind + 'Greeting'].value = current.greetings?.[kind] || greetings[kind];
    } else {
      fields.cityId.replaceChildren(...options.cities.map(city => new Option(city.name, city.id)));
      if (options.cityId) fields.cityId.value = options.cityId;
      fillCity();
      fields.cityId.onchange = fillCity;
    }
    form.onsubmit = async event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      if (global) data.enabled = fields.enabled.checked;
      if (adminCity) data.allowManager = fields.allowManager.checked;
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      feedback.textContent = 'Salvando…';
      try {
        await options.save({ ...data, action: options.action, expectedRevision: revision });
        dialog.close();
      } catch (error) {
        feedback.textContent = error.message || 'Não foi possível salvar.';
      } finally { button.disabled = false; }
    };
  }

  window.ExpressSupport = { configure, setSettings, contact, formatPhone, connectPublicPage, edit };
  if (document.documentElement.hasAttribute('data-support-public')) connectPublicPage();
})();
