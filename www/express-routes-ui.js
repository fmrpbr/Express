(() => {
  'use strict';
  const html = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const label = {
    active: 'Ativo', paused: 'Pausado', full: 'Lotado', expired: 'Expirado', cancelled: 'Cancelado', closed: 'Encerrado',
    started: 'Contato iniciado', negotiating: 'Em negociação', agreed: 'Serviço acordado', created: 'Ordem criada',
    completed: 'Serviço concluído', awaiting: 'Aguardando confirmação', corrections: 'Correção solicitada', confirmed: 'Confirmada',
    awaiting_pickup: 'Aguardando retirada', to_pickup: 'A caminho da retirada', picked: 'Mercadoria retirada',
    to_destination: 'A caminho do destino', refused: 'Recusada', open: 'Aberta', accepted: 'Aceita', declined: 'Recusada',
    pending: 'Em análise', out: 'Ida', back: 'Volta', both: 'Ida e volta'
  };
  const transitions = {
    confirmed: ['awaiting_pickup', 'Iniciar serviço'], awaiting_pickup: ['to_pickup', 'A caminho da retirada'],
    to_pickup: ['picked', 'Já recolhi'], picked: ['to_destination', 'A caminho do destino'],
    to_destination: ['completed', 'Concluir serviço']
  };
  const dateTime = value => value ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(value) : 'A combinar';
  const hour = value => new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(value);
  const local = value => value ? new Date(value - 10800000).toISOString().slice(0, 16) : '';
  const cash = value => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);
  const norm = value => String(value || '').trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const entries = value => Object.entries(value || {});
  const named = value => entries(value).sort(([, a], [, b]) => (b.createdAt || 0) - (a.createdAt || 0));
  const btn = (action, title, id = '', primary = false) => '<button type="button" class="btn ' +
    (primary ? 'primary' : 'secondary') + '" data-express-route-action="' + html(action) + '" data-route-id="' + html(id) + '">' + html(title) + '</button>';
  const tutorial = slug => '<a class="store-text-button" href="' +
    (window.Capacitor?.isNativePlatform?.() ? 'https://www.expressentregas.com.br/' : './') +
    'ajuda/lojista/' + slug + '/" target="_blank" rel="noopener">Como funciona</a>';
  const text = (name, title, required = true, value = '', type = 'text', extra = '') => '<label>' + html(title) +
    '<input data-preserve-case name="' + name + '" type="' + type + '" value="' + html(value) + '" ' + (required ? 'required ' : '') + extra + '></label>';
  const memo = (name, title, value = '', max = 400) => '<label>' + html(title) +
    '<textarea data-preserve-case name="' + name + '" maxlength="' + max + '" rows="2">' + html(value) + '</textarea></label>';
  const select = (name, title, options, value = '') => '<label>' + html(title) + '<select name="' + name + '">' +
    options.map(([id, caption]) => '<option value="' + html(id) + '"' + (id === value ? ' selected' : '') + '>' +
      html(caption) + '</option>').join('') + '</select></label>';
  const empty = caption => '<p class="express-routes-empty">' + html(caption) + '</p>';
  const card = (title, body) => '<article class="express-routes-card"><h3>' + html(title) + '</h3>' + body + '</article>';
  let options, session, role, config, tab = '', stops = [], markets = [], locationStops = [], focused = '', gps, configLoaded, dismissedInvite;
  let catalogLoaded = false;
  let catalogCount = 0;
  let lists = {};
  let filters = {};
  const canQuote = () => config?.externalQuotes === true;
  const enabled = () => config?.enabled === true;
  const category = () => (config?.categories || []).map(item => [item, item]);
  const availableAds = (now = Date.now()) => entries(lists.catalog).filter(([, ad]) =>
    ad.status === 'active' && ad.validUntil > now && ad.departure > now);
  const active = service => ['awaiting_pickup', 'to_pickup', 'picked', 'to_destination'].includes(service?.status);
  const invite = () => new URLSearchParams(location.hash.slice(1)).get('express-invite');
  const repaint = () => options.refresh();

  function stopGps() {
    if (!gps) return;
    navigator.geolocation?.clearWatch(gps.watch);
    gps = null;
  }

  function reset() {
    for (const stop of [...stops, ...markets, ...locationStops]) stop();
    stops = []; markets = []; locationStops = [];
    stopGps();
    document.querySelector('dialog.express-routes-dialog[open]')?.close();
    lists = {}; filters = {}; focused = ''; tab = ''; config = null; configLoaded = false; session = ''; role = ''; dismissedInvite = '';
    catalogLoaded = false; catalogCount = 0;
  }

  function bind(uid, profile) {
    if (uid === session && role === profile) return;
    reset();
    if (!['store', 'courier', 'admin'].includes(profile)) return;
    role = profile; session = uid;
    const watch = (key, path, query, group = stops) => {
      group.push(options.listen('expressRoutes/' + path, data => {
        if (session !== uid) return;
        lists[key] = data || {};
        if (key === 'catalog') { catalogLoaded = true; catalogCount = availableAds().length; }
        if (key === 'services' && gps && (lists.services[gps.id]?.privacy !== gps.mode || !active(lists.services[gps.id]))) stopGps();
        repaint();
      }, query));
    };
    stops.push(options.listen('expressRoutes/config', data => {
      if (session !== uid) return;
      config = data || {};
      configLoaded = true;
      if (role === 'store' && enabled() && markets.length) { repaint(); return; }
      markets.forEach(stop => stop()); markets = [];
      catalogLoaded = false; catalogCount = 0; delete lists.catalog;
      if (role === 'store' && enabled()) watch('catalog', 'catalog', ['departure', Date.now()], markets);
      if (role === 'courier' && canQuote()) watch('board', 'quoteBoard', ['plannedAt', Date.now() - 43200000], markets);
      repaint();
    }));
    if (role === 'store') watch('quotes', 'storeQuotes/' + uid);
    if (role === 'courier') {
      watch('ads', 'ownAds/' + uid);
      watch('bids', 'courierBids/' + uid);
    }
    if (role !== 'admin') {
      watch('services', 'participantServices/' + uid);
      watch('contacts', 'participantContacts/' + uid);
    }
  }

  function showDialog(title, body, submit, submitLabel = 'Confirmar') {
    document.querySelector('dialog.express-routes-dialog[open]')?.close();
    const dialog = document.createElement('dialog');
    dialog.className = 'express-dialog express-routes-dialog';
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = '<form><h2>' + html(title) + '</h2><div class="express-routes-fields">' + body +
      '</div><p role="status"></p><div class="dialog-actions"><button class="btn secondary" type="button" data-route-close>Fechar</button>' +
      (submit ? '<button class="btn primary" type="submit">' + html(submitLabel) + '</button>' : '') + '</div></form>';
    dialog.querySelector('[data-route-close]').onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    let signature, requestId;
    if (submit) dialog.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      const form = event.target;
      const inputs = new FormData(form);
      const nextSignature = JSON.stringify([...inputs]);
      if (signature !== nextSignature) {
        signature = nextSignature;
        requestId = crypto.randomUUID();
      }
      const button = form.querySelector('[type=submit]');
      button.disabled = true;
      try {
        const result = await submit(Object.fromEntries(inputs), inputs, requestId);
        dialog.close();
        if (result?.invite) inviteDialog(result.invite);
      } catch (error) { form.querySelector('[role=status]').textContent = error.message; }
      finally { button.disabled = false; }
    };
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  function inviteDialog(token) {
    const url = new URL('https://www.expressentregas.com.br/?cadastro=lojista');
    url.hash = 'express-invite=' + token;
    const dialog = showDialog('Convite para a empresa', '<p>Compartilhe este convite somente com a empresa que confirmou o interesse.</p>' +
      '<input readonly class="express-routes-invite" aria-label="Link do convite"><button type="button" class="btn secondary" data-copy-invite>Copiar convite</button>');
    dialog.querySelector('input').value = url.href;
    dialog.querySelector('[data-copy-invite]').onclick = async () => {
      try { await navigator.clipboard.writeText(url.href); }
      catch { dialog.querySelector('input').select(); }
    };
  }

  function serviceForm(service = {}, isQuote = false) {
    const scheduled = service.plannedAt ? local(service.plannedAt) : '';
    const schedule = '<fieldset class="express-routes-schedule"><legend>Horário do serviço</legend><label><input type="radio" name="timing" value="fixed" ' +
      (!service.flexible ? 'checked' : '') + '> Horário definido</label><label><input type="radio" name="timing" value="flexible" ' +
      (service.flexible ? 'checked' : '') + '> Horário flexível</label>' +
      text('plannedAt', 'Data e hora', false, scheduled, 'datetime-local') +
      text('date', 'Data para horário flexível', false, scheduled.slice(0, 10), 'date') + '</fieldset>';
    return text('originCity', 'Cidade de origem', true, service.originCity) + text('originAddress', 'Endereço de retirada', true, service.originAddress) +
      text('destinationCity', 'Cidade de destino', true, service.destinationCity) + text('destinationAddress', 'Endereço de entrega', true, service.destinationAddress) +
      select('category', 'Tipo de serviço', category(), service.category) + schedule +
      text('object', 'Objeto transportado', false, service.object) + text('weight', 'Peso aproximado (kg)', false, service.weight, 'number', 'min="0.1" max="200" step="0.1"') +
      text('dimensions', 'Dimensões aproximadas', false, service.dimensions) + memo('notes', 'Observações', service.notes, 420) +
      (isQuote ? '' : text('finishAt', 'Previsão de conclusão', false, local(service.finishAt), 'datetime-local'));
  }

  function openQuote() {
    if (role !== 'store' || !canQuote()) return false;
    showDialog('Pedir cotação personalizada', '<p>Destino fora da tabela de preços. Solicite uma cotação personalizada aos motoboys.</p>' +
      serviceForm({}, true), (values, fields, requestId) => options.command('expressQuote', { ...values, flexible: values.timing === 'flexible' }, requestId));
    return true;
  }

  function openAd(id) {
    const ad = lists.ads?.[id] || {};
    showDialog(id ? 'Editar deslocamento' : 'Anunciar deslocamento',
      text('originCity', 'Cidade de origem', true, ad.originCity) + text('destinationCity', 'Cidade de destino', true, ad.destinationCity) +
      text('intermediate', 'Cidades intermediárias', false, ad.intermediate) +
      text('departure', 'Saída programada', true, local(ad.departure), 'datetime-local') +
      text('arrival', 'Chegada prevista', true, local(ad.arrival), 'datetime-local') +
      text('back', 'Retorno previsto', false, local(ad.back), 'datetime-local') +
      text('validUntil', 'Receber contatos até', true, local(ad.validUntil), 'datetime-local') +
      select('direction', 'Disponível na', [['out', 'Ida'], ['back', 'Volta'], ['both', 'Ida e volta']], ad.direction) +
      '<fieldset><legend>Serviços</legend>' + category().map(([item]) => '<label><input type="checkbox" name="services" value="' + html(item) + '"' +
        (ad.services?.includes(item) ? ' checked' : '') + '> ' + html(item) + '</label>').join('') + '</fieldset>' +
      text('capacity', 'Capacidade de transporte', true, ad.capacity, 'text', 'placeholder="Baú de 45 litros" maxlength="120"') +
      text('weight', 'Limite de peso', false, ad.weight) +
      text('dimensions', 'Limite de dimensões', false, ad.dimensions) +
      select('pricing', 'Modalidade de preço', [['quote', 'Sob consulta'], ['fixed', 'Valor fixo'], ['from', 'Valor a partir de']], ad.pricing) +
      text('price', 'Valor anunciado (R$)', false, ad.price || '', 'number', 'min="1" step="0.01"') +
      memo('notes', 'Observações', ad.notes, 300) +
      '<label><input type="checkbox" name="photoConsent" ' + (ad.photo ? 'checked' : '') + '> Mostrar foto do perfil, se estiver disponível.</label>' +
      '<label><input type="checkbox" name="phoneConsent" required> Autorizo enviar meu WhatsApp somente ao lojista aprovado que iniciar contato neste anúncio.</label>',
    (values, formData, requestId) => options.command('expressPublish', {
      ...values, id: id || undefined, price: Number(values.price), services: formData.getAll('services'),
      phoneConsent: values.phoneConsent === 'on', photoConsent: values.photoConsent === 'on'
    }, requestId));
  }

  function openService(source = '') {
    const [kind, id] = source.split('/');
    const contact = kind === 'contact' ? lists.contacts?.[id] : null;
    const ad = kind === 'ad' ? lists.ads?.[id] : null;
    const revision = kind === 'revision' ? lists.services?.[id] : null;
    const initial = revision || contact || ad || {};
    const say = revision?.correction ? '<p><strong>Correção solicitada</strong> ' + html(revision.correction) + '</p>' : '';
    showDialog(revision ? 'Corrigir ordem de serviço' : 'Criar ordem de serviço', say +
      (contact || revision ? '' : text('storeId', 'Código da loja cadastrada', false) +
        text('invitePhone', 'WhatsApp da empresa para convite, se ainda não cadastrada', false, '', 'tel')) +
      serviceForm(initial) + text('amount', 'Valor acordado (R$)', true, revision?.amount || '', 'number', 'min="1" step="0.01"') +
      select('paymentMethod', 'Forma de pagamento', [['pix', 'Pix'], ['cash', 'Dinheiro'], ['card', 'Cartão'], ['other', 'A combinar']], revision?.paymentMethod),
    (values, fields, requestId) => options.command('expressNewService', { ...values, flexible: values.timing === 'flexible', amount: Number(values.amount),
      ...(contact && { contactId: id }), ...(ad && { adId: id }), ...(revision && { reviseId: id }) }, requestId));
  }

  function openBid(id) {
    const bid = lists.bids?.[id] || {};
    showDialog('Enviar proposta', text('amount', 'Valor da proposta (R$)', true, bid.amount || '', 'number', 'min="1" step="0.01"') +
      text('pickupAt', 'Previsão de retirada', true, local(bid.pickupAt), 'datetime-local') +
      text('finishAt', 'Previsão de conclusão', true, local(bid.finishAt), 'datetime-local') +
      text('validUntil', 'Proposta válida até', true, local(bid.validUntil), 'datetime-local') +
      memo('conditions', 'Condições do serviço', bid.conditions), values => options.command('expressBid', { ...values, id, amount: Number(values.amount) }));
  }

  function adPrice(ad) {
    return ad.pricing === 'quote' ? 'Sob consulta' : (ad.pricing === 'from' ? 'A partir de ' : '') + cash(ad.price);
  }

  function adCourier(ad) {
    return '<p class="express-routes-person">' +
      (ad.photo ? '<img src="' + html(ad.photo) + '" alt="" width="32" height="32" loading="lazy" referrerpolicy="no-referrer">' : '') +
      '<strong>' + html(ad.courierName) + '</strong>' + (ad.rating?.count ? ' · ' + html(ad.rating.average.toFixed(1)) + ' ★' : '') + '</p>';
  }

  function adInfo(ad, expanded = false) {
    return adCourier(ad) + '<dl>' +
      '<div><dt>Saída</dt><dd>' + html(dateTime(ad.departure)) + '</dd></div><div><dt>Chegada</dt><dd>' + html(dateTime(ad.arrival)) + '</dd></div>' +
      (ad.back ? '<div><dt>Retorno</dt><dd>' + html(dateTime(ad.back)) + '</dd></div>' : '') +
      '<div><dt>Disponibilidade</dt><dd>' + html(label[ad.direction]) + '</dd></div><div><dt>Serviços</dt><dd>' + html((ad.services || []).join(', ')) +
      '</dd></div><div><dt>Valor</dt><dd>' + html(adPrice(ad)) + '</dd></div>' +
      (expanded ? '<div><dt>Capacidade</dt><dd>' + html([ad.capacity, ad.weight, ad.dimensions].filter(Boolean).join(' · ')) +
       '</dd></div><div><dt>Validade</dt><dd>' + html(dateTime(ad.validUntil)) + '</dd></div>' : '') + '</dl>' +
      (expanded && ad.intermediate ? '<p>Via ' + html(ad.intermediate) + '</p>' : '') + (expanded && ad.notes ? '<p>' + html(ad.notes) + '</p>' : '');
  }

  function statusButtons(item, id, admin = false) {
    const states = admin ? (item.status === 'active' ? [['paused', 'Bloquear']] : item.status === 'paused' ? [['active', 'Liberar'], ['cancelled', 'Cancelar anúncio']] : []) :
      item.status === 'active' ? [['paused', 'Pausar'], ['full', 'Marcar lotado'], ['closed', 'Encerrar'], ['cancelled', 'Cancelar anúncio']] :
      ['paused', 'full'].includes(item.status) ? [...(!item.moderated ? [['active', 'Reativar']] : []), ['closed', 'Encerrar'], ['cancelled', 'Cancelar anúncio']] : [];
    return states.map(([state, title]) => btn('adStatus/' + state, title, id)).join('');
  }

  function openCatalogFilters() {
    const field = (name, title, type = 'text') => text(name, title, false, filters[name], type, type === 'number' ? 'min="0" step="0.01"' : '');
    const dialog = showDialog('Filtrar deslocamentos',
      field('originCity', 'Origem') + field('destinationCity', 'Destino') + field('date', 'Data', 'date') +
      select('category', 'Serviço', [['', 'Todos'], ...category()], filters.category) +
      select('direction', 'Disponibilidade', [['', 'Todas'], ['out', 'Ida'], ['back', 'Volta']], filters.direction) +
      field('min', 'Valor mínimo', 'number') + field('max', 'Valor máximo', 'number'), values => {
        filters = Object.fromEntries(entries(values).map(([key, value]) => [key, value.trim()]));
        repaint();
      }, 'Aplicar filtros');
    dialog.addEventListener('close', () => document.querySelector('[data-express-route-action="filters"]')?.focus(), { once: true });
  }

  function offerCard(id, ad) {
    return '<article class="express-routes-card express-route-offer"><header>' +
      '<h3>' + html(ad.originCity) + ' <span>→</span> ' + html(ad.destinationCity) + '</h3>' +
      '<strong class="express-route-offer-price">' + html(adPrice(ad)) + '</strong></header>' +
      '<dl><div><dt>Saída</dt><dd>' + html(dateTime(ad.departure)) + '</dd></div>' +
      '<div><dt>Chegada prevista</dt><dd>' + html(dateTime(ad.arrival)) + '</dd></div></dl>' +
      '<p class="express-route-offer-services">' + html([label[ad.direction], ...(ad.services || [])].filter(Boolean).join(' · ')) + '</p>' +
      adCourier(ad) + '<div class="express-routes-actions">' + btn('details', 'Ver detalhes', id) +
      btn('contact', 'Contato pelo WhatsApp', id, true) + '</div></article>';
  }

  function catalog() {
    const offers = availableAds();
    const filtered = Object.values(filters).some(Boolean);
    const ads = offers.filter(([, ad]) =>
      (!filters.originCity || norm(ad.originCity).includes(norm(filters.originCity))) &&
      (!filters.destinationCity || norm(ad.destinationCity).includes(norm(filters.destinationCity))) &&
      (!filters.date || local(ad.departure).startsWith(filters.date)) && (!filters.category || ad.services.includes(filters.category)) &&
      (!filters.direction || ad.direction === 'both' || filters.direction === ad.direction) &&
      (!filters.min || ad.pricing !== 'quote' && ad.price >= Number(filters.min)) &&
      (!filters.max || ad.pricing !== 'quote' && ad.price <= Number(filters.max))).sort(([, a], [, b]) => a.departure - b.departure);
    const count = filtered ? ads.length + ' de ' + (offers.length >= 250 ? '250+' : offers.length) + ' ofertas' :
      ads.length === 1 ? '1 oferta disponível' : (ads.length >= 250 ? '250+' : ads.length) + ' ofertas disponíveis';
    const result = !catalogLoaded ? empty('Carregando ofertas…') : ads.length
      ? '<div class="express-routes-grid express-route-offers">' + ads.map(([id, ad]) => offerCard(id, ad)).join('') + '</div>'
      : empty(filtered ? 'Nenhuma oferta combina com os filtros.' : 'Nenhum deslocamento anunciado no momento.');
    return '<section aria-label="Ofertas de deslocamento"><header class="express-route-catalog-header">' +
      (catalogLoaded ? '<h2>' + html(count) + '</h2>' : '<h2>Ofertas disponíveis</h2>') +
      '<div class="express-routes-actions">' + btn('filters', 'Filtrar') + (filtered ? btn('clearFilters', 'Limpar filtros') : '') +
      '</div></header>' + result + '</section>';
  }

  function quoteList() {
    const store = role === 'store';
    const list = named(store ? lists.quotes : lists.board);
    return (store && canQuote() ? btn('quote', 'Pedir cotação personalizada', '', true) : '') +
      (list.length ? '<div class="express-routes-grid">' + list.map(([id, item]) => {
        const proposals = store ? entries(item.bids).sort(([, a], [, b]) => a.amount - b.amount).map(([uid, bid]) =>
          '<li><strong>' + html(bid.name) + ' · ' + html(cash(bid.amount)) + '</strong><p>Retirada ' + html(dateTime(bid.pickupAt)) +
          ' · conclusão ' + html(dateTime(bid.finishAt)) + '</p><p>Válida até ' + html(dateTime(bid.validUntil)) + ' · ' +
          html(label[bid.status]) + '</p>' + (bid.conditions ? '<p>' + html(bid.conditions) + '</p>' : '') +
          (item.status === 'open' && bid.status === 'pending' && bid.validUntil > Date.now() ? '<div class="express-routes-actions">' +
            btn('bidAccept', 'Aceitar proposta', id + '/' + uid, true) + btn('bidDecline', 'Recusar proposta', id + '/' + uid) + '</div>' : '') + '</li>').join('') : '';
        const ownBid = lists.bids?.[id];
        return card(item.originCity + ' → ' + item.destinationCity, '<p>' + html(item.category) + ' · ' +
          html(item.flexible ? 'Horário flexível, ' + local(item.plannedAt).slice(0, 10).split('-').reverse().join('/') : dateTime(item.plannedAt)) + '</p>' +
          (item.weight || item.dimensions ? '<p>' + html([item.weight && item.weight + ' kg', item.dimensions].filter(Boolean).join(' · ')) + '</p>' : '') +
          (proposals ? '<ul class="express-routes-proposals">' + proposals + '</ul>' : '') +
          (item.serviceId ? btn('viewService', 'Abrir ordem vinculada', item.serviceId) : '') +
          (!store && ownBid ? '<p>Sua proposta · ' + html(cash(ownBid.amount)) + ' · ' + html(label[ownBid.status]) + '</p>' : '') +
          (!store && canQuote() ? btn('bid', ownBid ? 'Revisar proposta' : 'Enviar proposta', id, true) : ''));
      }).join('') + '</div>' : empty('Nenhuma cotação personalizada nesta lista.'));
  }

  function contactList() {
    const contacts = named(lists.contacts);
    return contacts.length ? '<div class="express-routes-grid">' + contacts.map(([id, item]) => card(item.reference,
      '<p>' + html(item.originCity) + ' → ' + html(item.destinationCity) + '</p><p>' + html(role === 'store' ? item.courierName : item.storeName) +
      ' · ' + html(label[item.status]) + '</p><small>' + html(dateTime(item.createdAt)) + ' · O registro indica o início do contato.</small><div class="express-routes-actions">' +
      (item.serviceId ? btn('viewService', 'Abrir ordem', item.serviceId) : role === 'courier' && item.status !== 'closed' && enabled() ?
        btn('service', 'Criar ordem', 'contact/' + id, true) : '') +
      (!item.serviceId && item.status !== 'closed' ? btn('contactStatus/negotiating', 'Em negociação', id) +
        btn('contactStatus/agreed', 'Serviço acordado', id) + btn('contactStatus/closed', 'Encerrar negociação', id) : '') + '</div>')).join('') +
      '</div>' : empty('Os contatos iniciados no Express Rotas aparecem aqui.');
  }

  function estimateView(service) {
    const estimate = service.estimate;
    if (!active(service)) return service.finishAt ? '<p>Conclusão programada para ' + html(dateTime(service.finishAt)) + '</p>' : '';
    if (!estimate || estimate.endAt <= Date.now() || estimate.updatedAt < Date.now() - 1800000) return '<p>Previsão ainda não atualizada.</p>';
    return '<p><strong>Previsão de ' + (estimate.stage === 'pickup' ? 'retirada' : 'chegada') + ' entre ' +
      html(hour(estimate.startAt)) + ' e ' + html(hour(estimate.endAt)) + '</strong><br><small>Atualizada em ' +
      html(dateTime(estimate.updatedAt)) + (Number.isInteger(estimate.meters) ? ' · ' + (estimate.meters / 1000).toLocaleString('pt-BR', {maximumFractionDigits: 1}) + ' km de rota' : '') +
      '</small></p>';
  }

  function serviceCard(id, item) {
    const inProgress = active(item);
    const next = transitions[item.status];
    const previous = item.milestones || {};
    const place = lists.location?.[id];
    const geo = item.privacy === 'live' && inProgress && place?.expiresAt > Date.now() && Number.isFinite(place.lat) && Number.isFinite(place.lng);
    const position = geo ? '<p><a target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/?mlat=' + place.lat + '&amp;mlon=' +
      place.lng + '#map=16/' + place.lat + '/' + place.lng + '">Ver posição no mapa</a> · ' + html(dateTime(place.updatedAt)) + '</p>' : '';
    const store = role === 'store';
    let actions = '';
    if (store && item.storeId && item.status === 'awaiting') actions += btn('decide/confirmed', 'Confirmar ordem', id, true) + btn('decide/refused', 'Recusar', id) + btn('correct', 'Solicitar correção', id);
    if (!store && next) actions += btn('advance/' + next[0], next[1], id, true);
    if (!store && item.status === 'corrections') actions += btn('service', 'Corrigir ordem', 'revision/' + id);
    if (['awaiting', 'corrections', 'confirmed', 'awaiting_pickup', 'to_pickup'].includes(item.status)) actions += btn('advance/cancelled', 'Cancelar ordem', id);
    if (!store && inProgress) actions += btn('estimate', 'Atualizar previsão', id) +
      (item.privacy && item.privacy !== 'none' && Number(config?.routeDailyLimit) > 0 ? btn('estimateGps', 'Estimar com GPS', id) : '') +
      (item.privacy === 'live' && gps?.id !== id ? btn('resumeGps', 'Retomar compartilhamento', id) : '') +
      btn('privacy', 'Privacidade do GPS', id);
    if (store && inProgress && item.privacy === 'live' && !geo) actions += btn('viewService', 'Atualizar posição', id);
    if (item.status === 'completed') actions += '<button type="button" class="btn secondary" data-nav="done">Histórico e pagamentos</button>';
    return card('Ordem EXP-' + id.slice(-8).toUpperCase(), '<p><strong>' + html(label[item.status]) + '</strong> · ' + html(cash(item.amount)) + '</p>' +
      '<p>' + html(item.originAddress + ', ' + item.originCity) + ' → ' + html(item.destinationAddress + ', ' + item.destinationCity) + '</p><p>' +
      html(item.category) + ' · ' + html(dateTime(item.plannedAt)) + '</p>' + (item.conditions ? '<p>' + html(item.conditions) + '</p>' : '') +
      (item.correction ? '<p>' + html(item.correction) + '</p>' : '') + estimateView(item) +
      (inProgress && item.privacy === 'live' ? '<p>Compartilhamento em tempo real autorizado nesta ordem.</p>' + position : '') +
      '<div class="express-routes-actions">' + actions + '</div><details><summary>Histórico da ordem</summary><ul>' +
      entries(previous).sort(([, a], [, b]) => a - b).map(([status, at]) => '<li>' + html(label[status] || status) + ' · ' + html(dateTime(at)) + '</li>').join('') +
      '</ul></details>');
  }

  function serviceList() {
    const services = named(lists.services);
    return (role === 'courier' && enabled() ? btn('service', 'Criar ordem de serviço', '', true) : '') +
      (focused && lists.services?.[focused] ? '<div id="express-focused-route">' + serviceCard(focused, lists.services[focused]) + '</div>' : '') +
      (services.length ? '<div class="express-routes-grid">' + services.filter(([id]) => id !== focused).map(([id, item]) => serviceCard(id, item)).join('') +
        '</div>' : empty('As ordens de serviço aparecem aqui.'));
  }

  function adminView() {
    const overview = lists.overview;
    const totals = overview?.totals;
    return '<div class="express-routes-actions">' + btn('settings', 'Configurar Express Rotas', '', true) + btn('overview', 'Atualizar indicadores') + '</div>' +
      (totals ? '<div class="express-routes-grid">' + card('Indicadores', '<p>' + html(totals.published) + ' anúncios publicados · ' +
       html(totals.active) + ' ativos · ' + html(totals.contacts) + ' contatos</p><p>' + html(totals.confirmed) + ' ordens confirmadas · ' +
       html(totals.completed) + ' concluídas</p><p>Contatos convertidos em ordens · ' +
       (totals.contacts ? Math.round(100 * totals.converted / totals.contacts) : 0) + '%</p><p>Valores declarados · ' +
       html(cash(totals.declared)) + '</p><p>Cidades mais procuradas · ' +
       html((totals.cities || []).map(([city, hits]) => city + ' (' + hits + ')').join(', ') || 'Sem registros') + '</p>') +
       card('Ordens vinculadas', '<ul>' + (overview.services || []).map(item => '<li>' + html(item.originCity + ' → ' + item.destinationCity) + ' · ' + html(label[item.status]) +
         ' · ' + html(cash(item.amount)) + (item.occurrences ? ' · <button type="button" class="store-text-button" data-action="review-occurrence" data-id="' +
          html(item.id) + '">Consultar ocorrências (' + item.occurrences + ')</button>' : '') + '</li>').join('') + '</ul>') +
       (overview.ads || []).map(item => card(item.originCity + ' → ' + item.destinationCity, '<p>' + html(label[item.status]) +
         ' · ' + html(item.courierName) + '</p><div class="express-routes-actions">' + statusButtons(item, item.id, true) + '</div>')).join('') + '</div>' :
       empty('Abra os indicadores para consultar os anúncios e as ordens.'));
  }

  function view() {
    const tabs = role === 'store' ? [['catalog', 'Deslocamentos'], ['quotes', 'Cotações personalizadas'], ['contacts', 'Contatos'], ['services', 'Ordens de serviço']] :
      [['ads', 'Meus anúncios'], ['quotes', 'Cotações personalizadas'], ['contacts', 'Contatos'], ['services', 'Ordens de serviço']];
    if (!tab) tab = tabs[0][0];
    const heading = '<header class="store-page-heading"><div><h1>Express Rotas</h1><p>Aproveite quem já está a caminho.</p></div>' +
      tutorial('express-rotas') + '</header>';
    if (!configLoaded) return '<div class="express-routes-page">' + heading + empty('Consultando as configurações…') + '</div>';
    if (role === 'admin') return '<div class="express-routes-page">' + heading + adminView() + '</div>';
    const inviteCode = role === 'store' && invite() !== dismissedInvite && /^[a-f\d]{64}$/.test(invite() || '') ?
      '<p>Você recebeu um convite de ordem de serviço.</p>' + btn('claim', 'Validar meu convite', '', true) : '';
    const status = !enabled() && !canQuote() ? empty('Novas solicitações estão desativadas pela administração.') : '';
    const navigation = '<nav class="express-routes-tabs" aria-label="Áreas do Express Rotas">' +
      tabs.map(([id, name]) => '<button type="button" class="btn secondary" data-express-route-action="tab" aria-pressed="' +
        (tab === id) + '" data-route-id="' + id + '">' + name + '</button>').join('') + '</nav>';
    const optionsPanel = role === 'store' ? '<footer class="express-route-tools"><p class="express-routes-identity">Código da sua loja <code>' +
      html(session) + '</code></p>' + btn('simulate', 'Modo de simulação') + '</footer>' : '';
    const ads = named(lists.ads);
    const owned = (enabled() ? btn('ad', 'Anunciar deslocamento', '', true) : '') + (ads.length ?
      '<div class="express-routes-grid">' + ads.map(([id, ad]) => card(ad.originCity + ' → ' + ad.destinationCity,
        '<p>' + html(label[ad.status]) + '</p>' + adInfo(ad, true) + '<div class="express-routes-actions">' +
        (enabled() && !ad.moderated && ['active', 'paused', 'full'].includes(ad.status) ?
          btn('ad', 'Editar', id) + btn('service', 'Criar ordem', 'ad/' + id) : '') + statusButtons(ad, id) + '</div>')).join('') + '</div>' :
      empty('Seus deslocamentos publicados aparecem aqui.'));
    const content = tab === 'catalog' ? (enabled() ? catalog() : empty('Consulte suas ordens e seus contatos.')) :
      tab === 'ads' ? owned : tab === 'quotes' ? quoteList() : tab === 'contacts' ? contactList() : serviceList();
    return '<div class="express-routes-page">' + heading + status + inviteCode + navigation + content + optionsPanel + '</div>';
  }

  function openServiceDetails(id) {
    focused = id; tab = 'services';
    locationStops.forEach(stop => stop()); locationStops = [];
    if (lists.services?.[id]?.privacy === 'live') locationStops.push(options.listen('expressRoutes/live/' + id, position => {
      lists.location ||= {};
      lists.location[id] = position || null;
      repaint();
    }));
    options.navigate();
  }

  function followPosition(id, mode) {
    stopGps();
    if (!navigator.geolocation) throw new Error('GPS indisponível neste aparelho.');
    let sentAt = 0;
    let estimateAt = 0;
    let estimateStopped = false;
    const watch = navigator.geolocation.watchPosition(position => {
      const now = Date.now();
      if (document.hidden || !navigator.onLine || gps?.id !== id) return;
      const { latitude: lat, longitude: lng, accuracy } = position.coords;
      const point = { id, lat, lng, accuracy };
      if (mode === 'live' && now - sentAt >= 12000) {
        sentAt = now;
        options.command('expressPosition', point).catch(error => {
          if (!error.code?.includes('resource-exhausted')) options.toast(error.message, 'warn');
        });
      }
      if (!estimateStopped && config?.routeDailyLimit > 0 && now - estimateAt >= (config.estimateSeconds || 60) * 1000) {
        estimateAt = now;
        options.estimate(point).catch(error => {
          if (!error.code?.includes('resource-exhausted')) {
            estimateStopped = true;
            options.toast('Estimativa por GPS indisponível. Informe a previsão manualmente.', 'warn');
          }
        });
      }
    }, () => { stopGps(); options.toast('GPS indisponível. Você pode informar uma previsão manual.', 'warn'); },
    { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 });
    gps = { id, mode, watch };
  }

  function openSettings() {
    const data = lists.overview?.config || config || {};
    showDialog('Configurar Express Rotas',
      '<label><input type="checkbox" name="enabled"' + (data.enabled ? ' checked' : '') + '> Ativar Express Rotas</label>' +
      '<label><input type="checkbox" name="externalQuotes"' + (data.externalQuotes ? ' checked' : '') + '> Ativar cotações fora da tabela</label>' +
      text('maxDays', 'Validade máxima (dias)', true, data.maxDays || 30, 'number', 'min="1" max="90"') +
      text('maxAds', 'Anúncios por motoboy', true, data.maxAds || 8, 'number', 'min="1" max="30"') +
      text('estimateSeconds', 'Intervalo mínimo de estimativa (segundos)', true, data.estimateSeconds || 60, 'number', 'min="30" max="900"') +
      text('routeDailyLimit', 'Limite diário para serviço de rotas (0 desativa)', true, data.routeDailyLimit || 0, 'number', 'min="0" max="500"') +
      memo('categories', 'Categorias, uma por linha', (data.categories || ['Entrega de encomendas', 'Retirada de mercadorias', 'Transporte de documentos',
        'Pequenos volumes', 'Compras e recolhas', 'Serviços personalizados']).join('\n'), 980),
    async data => { await options.command('expressSettings', { ...data, enabled: data.enabled === 'on', externalQuotes: data.externalQuotes === 'on',
      maxDays: Number(data.maxDays), maxAds: Number(data.maxAds), estimateSeconds: Number(data.estimateSeconds),
      routeDailyLimit: Number(data.routeDailyLimit), categories: data.categories.split('\n').map(value => value.trim()).filter(Boolean) });
      delete lists.overview;
      repaint(); });
  }

  async function action(command, id) {
    const [verb, value] = command.split('/');
    const call = (name, input = {}) => options.command('express' + name, { id, ...input });
    if (verb === 'tab') { tab = id; focused = ''; repaint(); return; }
    if (verb === 'catalog') return navigateTab('catalog');
    if (verb === 'filters') return openCatalogFilters();
    if (verb === 'clearFilters') {
      filters = {}; repaint();
      document.querySelector('[data-express-route-action="filters"]')?.focus();
      return;
    }
    if (verb === 'quote') return openQuote();
    if (verb === 'ad') return openAd(id);
    if (verb === 'service') return openService(id);
    if (verb === 'bid') return openBid(id);
    if (verb === 'viewService') return openServiceDetails(id);
    if (verb === 'settings') return openSettings();
    if (verb === 'overview') { lists.overview = await call('Overview'); repaint(); return; }
    if (verb === 'details') {
      const ad = lists.catalog?.[id];
      if (ad) showDialog(ad.originCity + ' → ' + ad.destinationCity, adInfo(ad, true) + btn('contact', 'Contato pelo WhatsApp', id, true));
      return;
    }
    if (verb === 'contact') {
      const native = window.Capacitor?.isNativePlatform?.();
      const popup = native ? null : window.open('about:blank', '_blank');
      if (popup) popup.opener = null;
      try {
        const contact = await call('Contact', { category: filters.category || '' });
        const note = 'Olá! Encontrei seu anúncio de deslocamento no Express Entregas.\n\nOrigem: ' + contact.originCity + '\nDestino: ' + contact.destinationCity +
          '\nData: ' + dateTime(contact.departure) + '\nReferência: ' + contact.reference + '\n\nTenho interesse em contratar um serviço durante esse deslocamento. Podemos combinar os detalhes?';
        const href = 'https://wa.me/' + contact.phone + '?text=' + encodeURIComponent(note);
        if (popup && !popup.closed) popup.location.replace(href);
        else location.assign(href);
      } catch (error) { popup?.close(); throw error; }
      return;
    }
    if (verb === 'adStatus') { await call('AdStatus', { status: value }); if (role === 'admin') lists.overview = await call('Overview'); repaint(); return; }
    if (verb === 'contactStatus') return call('ContactStatus', { status: value });
    if (verb === 'bidAccept' || verb === 'bidDecline') {
      const [quoteId, courierId] = id.split('/');
      const bid = lists.quotes?.[quoteId]?.bids?.[courierId];
      if (!bid) return;
      const decision = verb === 'bidAccept' ? 'accept' : 'decline';
      showDialog(decision === 'accept' ? 'Aceitar proposta' : 'Recusar proposta',
        '<p>' + html(bid.name) + ' · ' + html(cash(bid.amount)) + ' · ' + html(dateTime(bid.pickupAt)) + '</p>', () =>
          call('BidDecision', { id: quoteId, courierId, decision, amount: bid.amount, bidAt: bid.createdAt }));
      return;
    }
    if (verb === 'claim') {
      const token = invite();
      const result = await call('Claim', { token });
      dismissedInvite = token;
      history.replaceState(history.state, '', location.pathname + location.search);
      openServiceDetails(result.id);
      return;
    }
    if (verb === 'decide') {
      showDialog(value === 'confirmed' ? 'Confirmar serviço' : 'Recusar serviço',
        '<p>Confira os dados acordados com o motoboy.</p>', () => call('ServiceDecision', { status: value }));
      return;
    }
    if (verb === 'correct') {
      showDialog('Solicitar correção', memo('reason', 'O que precisa ser corrigido?', '', 300), form =>
        call('ServiceDecision', { status: 'corrections', reason: form.reason }));
      return;
    }
    if (verb === 'advance') {
      const update = () => call('Advance', { status: value });
      if (value === 'cancelled') showDialog('Cancelar ordem de serviço', '<p>Confirme o cancelamento.</p>', update);
      else await update();
      return;
    }
    if (verb === 'privacy') {
      showDialog('Privacidade do GPS', '<p>Compartilhe a posição apenas durante esta ordem. O GPS em segundo plano depende do aparelho.</p>' +
        select('mode', 'Modo de compartilhamento', [['none', 'Desativado · informar por horário'], ['estimate', 'Somente estimativa'],
          ['live', 'Posição em tempo real']], lists.services?.[id]?.privacy === 'live' ? 'live' : 'estimate'),
      async form => {
        await call('Privacy', { mode: form.mode, confirmed: true });
        if (form.mode === 'live' || form.mode === 'estimate' && config?.routeDailyLimit > 0) followPosition(id, form.mode);
        else stopGps();
      });
      return;
    }
    if (verb === 'estimate') {
      showDialog('Atualizar previsão', text('minutes', 'Minutos até a próxima parada', true, 15, 'number', 'min="0" max="1440"') +
        text('margin', 'Margem de minutos', true, 15, 'number', 'min="5" max="120"'), form => call('Estimate', {
          minutes: Number(form.minutes), margin: Number(form.margin)
        }));
      return;
    }
    if (verb === 'estimateGps') {
      if (!navigator.geolocation) throw Error('GPS indisponível. Informe uma previsão manual.');
      const gpsPoint = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve,
        () => reject(Error('GPS indisponível. Informe uma previsão manual.')), { enableHighAccuracy: true, timeout: 10000 }));
      return options.estimate({ id, lat: gpsPoint.coords.latitude, lng: gpsPoint.coords.longitude, accuracy: gpsPoint.coords.accuracy });
    }
    if (verb === 'resumeGps') { followPosition(id, 'live'); repaint(); return; }
    if (verb === 'simulate') {
      const sample = await call('Simulation');
      showDialog('Simulação do Express Rotas', '<p>Exemplo com dados fictícios. Nenhuma corrida será solicitada.</p><p><strong>' +
        html(sample.orderCode) + ' · ' + html(sample.stage) + '</strong></p><p>' + html(sample.originCity + ' → ' + sample.destinationCity) +
        ' · ' + html(cash(sample.amount)) + '</p><p>Previsão ' + html(sample.window) + '</p>');
    }
  }

  document.addEventListener('click', event => {
    const trigger = event.target.closest?.('[data-express-route-action]');
    if (!trigger || !session || trigger.disabled) return;
    trigger.disabled = true;
    Promise.resolve(action(trigger.dataset.expressRouteAction, trigger.dataset.routeId || ''))
      .catch(error => options.toast(error.message || 'Não foi possível concluir esta ação.', 'warn')).finally(() => { trigger.disabled = false; });
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopGps(); });
  setInterval(() => {
    const position = lists.location?.[focused];
    const now = Date.now();
    if (position && position.expiresAt <= now) { delete lists.location[focused]; repaint(); }
    if (role === 'store' && enabled() && catalogLoaded) {
      const count = availableAds(now).length;
      if (count !== catalogCount) { catalogCount = count; repaint(); }
    }
  }, 15000);

  function navigateTab(target) {
    tab = target; focused = '';
    if (target === 'catalog') filters = {};
    options.navigate();
  }

  window.ExpressRoutesUI = {
    configure(value) { options = value; },
    bind, reset, view, openQuote, openServiceDetails,
    offerCount: () => enabled() && catalogLoaded ? catalogCount : null,
    navigateTab,
    pending() { return role === 'store' && (Object.values(lists.services || {}).filter(item => item.status === 'awaiting').length || /^[a-f\d]{64}$/.test(invite() || '')) ?
      '<div class="info">Há ordens ou convites para revisar. <button type="button" class="btn secondary tiny" data-nav="express-routes">Ver ordens de serviço</button></div>' : ''; }
  };
})();
