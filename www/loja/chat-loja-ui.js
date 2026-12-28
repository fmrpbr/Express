"use strict";
/* Chat da loja — interface do assistente dentro da página pública da
 * loja aprovada (?loja=<slug>). Conversa guiada com botões tocáveis e
 * texto livre conferido contra o catálogo real (chat-loja.js).
 *
 * Não é o Muse completo do aplicativo: é o assistente desta loja,
 * para ver o cardápio, montar o pedido, escolher entrega ou retirada e pagamento, e
 * acompanhar. O botão "Pedir pelo Muse" continua na página.
 *
 * Só aparece em loja real aprovada (ponte em loja.js): na demonstração
 * sem slug não há chat, para nunca misturar dado de exemplo com real.
 * Pedido só depois do "sim" explícito, cotado no servidor (quoteCart)
 * e criado com channel "loja-chat" + requestId idempotente. */
(function () {
  if (typeof document === "undefined") return;
  const Chat = window.ChatLoja;
  const Modo = window.LojaModo;
  if (!Chat || !Modo) return;
  const bridge = () => window.ExpressLojaChatBridge || {};
  /* Avatar aprovado (boné de lanchonete), WebP 192px otimizado e
   * embutido: sem requisição extra e sem arquivo binário no repo. */
  const AVATAR = "data:image/webp;base64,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";

  const S = {
    store: null, open: false, greeted: false, busy: false,
    step: "menu", cart: [], building: null,
    customer: { name: "", phone: "", street: "", number: "",
      complement: "", reference: "" },
    neighborhood: "", zone: "", coupon: "", notes: "",
    fulfillment: "delivery", paymentMethod: "pix", installments: 1, changeForCents: 0,
    lastPaymentMethod: null,
    addressId: null, addressLabel: "Casa", addressMakePrimary: false,
    consent: { reuse: false, storeOffers: false, expressOffers: false,
      crossStore: false },
    crossWasGranted: false, savedAddresses: [], suggestedAddresses: [],
    scheduledFor: null, quote: null, lastRequest: null,
    order: null, // {code, phone, since, seenIds}
    notice: { since: null, seen: new Set(), ackPending: [], timer: null,
      terminal: false, orderCode: null, trackingShownFor: null,
      awaitingPix: false },
  };

  /* ---------- DOM ---------- */
  const fab = document.createElement("button");
  fab.type = "button";
  fab.id = "chat-loja-fab";
  fab.className = "chat-fab";
  fab.hidden = true;
  fab.setAttribute("aria-label", "Abrir o chat da loja para pedir conversando");
  fab.setAttribute("aria-expanded", "false");
  fab.setAttribute("aria-controls", "chat-loja-panel");
  fab.innerHTML = '<img src="' + AVATAR + '" alt="" width="64" height="64">' +
    '<span class="chat-fab-label">Pedir no chat</span>';

  const panel = document.createElement("section");
  panel.id = "chat-loja-panel";
  panel.className = "chat-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Chat da loja");
  panel.innerHTML =
    '<div class="chat-head">' +
      '<img src="' + AVATAR + '" alt="" width="44" height="44" class="chat-head-avatar">' +
      '<div class="chat-head-text"><strong id="chat-loja-title">Assistente da loja</strong>' +
      '<small id="chat-loja-subtitle">Peça conversando, pagando direto para a loja</small></div>' +
      '<button type="button" class="icon-btn chat-close" aria-label="Fechar o chat">×</button>' +
    "</div>" +
    '<div class="chat-messages" id="chat-loja-messages" role="log" aria-live="polite" aria-label="Conversa com o assistente da loja"></div>' +
    '<div class="chat-chips" id="chat-loja-chips" role="group" aria-label="Opções rápidas"></div>' +
    '<form class="chat-form" id="chat-loja-form">' +
      '<label class="sr-only" for="chat-loja-input">Escreva sua mensagem</label>' +
      '<input id="chat-loja-input" type="text" autocomplete="off" placeholder="Escreva aqui… ex.: quero um açaí">' +
      '<button type="submit" class="chat-send">Enviar</button>' +
    "</form>" +
    '<p class="chat-fine">Assistente desta loja na Express: monta seu pedido com o ' +
    "cardápio real, confirma entrega ou retirada, pagamento e total com você. " +
    "Com o chat aberto, aviso aqui quando o pedido mudar de status. " +
    "Para pedir pelo Muse do aplicativo, use o botão “Pedir pelo Muse” na página.</p>";

  (document.querySelector(".catalog-tools") || document.body).append(fab);
  document.body.append(panel);
  const messagesEl = panel.querySelector("#chat-loja-messages");
  const chipsEl = panel.querySelector("#chat-loja-chips");
  const formEl = panel.querySelector("#chat-loja-form");
  const inputEl = panel.querySelector("#chat-loja-input");

  const scrollDown = () => { messagesEl.scrollTop = messagesEl.scrollHeight; };
  function addMsg(role, text) {
    const div = document.createElement("div");
    div.className = `chat-msg ${role}`;
    div.textContent = text;
    messagesEl.appendChild(div);
    scrollDown();
    return div;
  }
  const bot = (text) => addMsg("bot", text);
  const user = (text) => addMsg("user", text);

  function setChips(chips) {
    chipsEl.innerHTML = "";
    for (const chip of chips || []) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chat-chip" + (chip.primary ? " primary" : "") +
        (chip.selected ? " selected" : "");
      btn.textContent = chip.label;
      btn.disabled = Boolean(chip.disabled) || S.busy;
      if (chip.selected !== undefined) {
        btn.setAttribute("aria-pressed", String(Boolean(chip.selected)));
      }
      btn.addEventListener("click", () => {
        if (S.busy) return;
        if (!chip.keepLabel) user(chip.label);
        chip.onClick();
      });
      chipsEl.appendChild(btn);
    }
    scrollDown();
  }
  function setBusy(busy) {
    S.busy = busy;
    inputEl.disabled = busy;
    formEl.querySelector(".chat-send").disabled = busy;
    chipsEl.querySelectorAll("button").forEach((b) => { b.disabled = busy; });
  }
  function ask(text, chips, placeholder, inputMode) {
    if (text) bot(text);
    setChips(chips);
    inputEl.placeholder = placeholder || "Escreva aqui…";
    if (inputMode) inputEl.setAttribute("inputmode", inputMode);
    else inputEl.removeAttribute("inputmode");
  }

  const storeState = () => Chat.storeChatState(S.store);
  const products = () => Chat.catalogWithCombos(S.store);
  const categories = () => Chat.categoriesWithCombos(S.store);
  const cartCount = () => S.cart.reduce((sum, line) => sum + line.qty, 0);
  const cartPreviewCents = () => S.cart.reduce((sum, line) => {
    const product = products().find((p) => String(p.id) === line.productId);
    return sum + (product ? Chat.linePreviewCents(product, line.options, line.qty) : 0);
  }, 0);
  function cartText() {
    if (!S.cart.length) return "Sua sacola está vazia.";
    const lines = S.cart.map((line, index) => {
      const product = products().find((p) => String(p.id) === line.productId);
      const names = product ? Chat.optionNames(product, line.options) : [];
      const price = product
        ? Chat.money(Chat.linePreviewCents(product, line.options, line.qty)) : "";
      return `${index + 1}. ${line.qty}x ${product?.name || "Item"}` +
        `${names.length ? ` (${names.join(", ")})` : ""} — ${price}`;
    });
    return `Sua sacola:\n${lines.join("\n")}\nProdutos (prévia): ` +
      `${Chat.money(cartPreviewCents())}. Entrega ou retirada, forma de ` +
      "pagamento, taxa e total que valem eu confirmo com o servidor " +
      "antes de fechar.";
  }
  const menuChips = () => {
    const state = storeState();
    const chips = [];
    if (state.canBrowse) {
      chips.push({ label: "Ver cardápio", primary: true, onClick: showCategories });
      chips.push({ label: "Buscar produto", onClick: () => {
        S.step = "search";
        ask("O que você procura? Escreva o nome, ex.: açaí, marmita, lanche.",
          [{ label: "Ver cardápio", onClick: showCategories }],
          "Buscar no cardápio…");
      } });
    }
    if (S.cart.length) {
      chips.push({ label: `Sacola (${cartCount()})`, onClick: showCart });
      chips.push({ label: "Finalizar pedido", onClick: startCheckout });
    }
    chips.push({ label: "Acompanhar pedido", onClick: startTrack });
    return chips;
  };
  function backToMenu(text) {
    S.step = "menu";
    ask(text, menuChips(), "Escreva aqui… ex.: quero um açaí");
  }

  /* ---------- Cardápio / busca / montagem ---------- */
  function showCategories() {
    S.step = "menu";
    if (!products().length) {
      backToMenu(Chat.storeBlockMessage(storeState()) ||
        "O cardápio ainda está vazio por aqui.");
      return;
    }
    const chips = categories()
      .filter((cat) => products().some((p) => String(p.categoryId) === String(cat.id)))
      .map((cat) => ({ label: cat.name, onClick: () => showProducts(cat) }));
    chips.push({ label: "Ver tudo", onClick: () => showProducts(null) });
    if (S.cart.length) chips.push({ label: `Sacola (${cartCount()})`, onClick: showCart });
    ask("Escolha uma categoria ou escreva o que você quer pedir:", chips,
      "Escreva aqui… ex.: quero 2 açaí");
  }
  function productChip(product, qty) {
    return {
      label: `${product.name} — ${Chat.priceLabel(product)}`,
      onClick: () => startBuilding(product, qty || 1),
    };
  }
  function showProducts(category) {
    S.step = "menu";
    const list = products().filter((p) =>
      !category || String(p.categoryId) === String(category.id));
    const chips = list.slice(0, 24).map((p) => productChip(p, 1));
    chips.push({ label: "Categorias", onClick: showCategories });
    if (S.cart.length) chips.push({ label: `Sacola (${cartCount()})`, onClick: showCart });
    ask(category ? `${category.name}: toque num item para montar, ou escreva o nome.`
      : "Cardápio da loja: toque num item para montar, ou escreva o nome.",
      chips, "Escreva o nome do item…");
  }
  function handleProductText(text) {
    const result = Chat.matchProducts(products(), categories(), text);
    if (result.kind === "none") {
      ask(`Não encontrei “${text}” no cardápio de ${S.store.name}. ` +
        "Não vou inventar item: veja o cardápio ou tente outro nome.",
        menuChips(), "Escreva o nome do item…");
      return;
    }
    if (result.kind === "many") {
      S.step = "menu";
      ask("Achei mais de uma opção parecida. Qual você quer?",
        [...result.matches.map((p) => productChip(p, result.qty)),
          { label: "Ver cardápio", onClick: showCategories }],
        "Escreva o nome do item…");
      return;
    }
    startBuilding(result.matches[0], result.qty);
  }
  function startBuilding(product, qty) {
    const groups = product.optionGroups || [];
    for (const group of groups) {
      const available = (group.options || []).filter((o) => o.available !== false);
      if ((Number(group.min) || 0) > available.length) {
        backToMenu(`“${product.name}” está sem opção suficiente em ` +
          `“${group.name}” agora e não dá para montar. Escolha outro item.`);
        return;
      }
    }
    S.building = { product, qty: qty || 1, groupIndex: 0, selections: {} };
    bot(`${product.name} — ${Chat.priceLabel(product)}` +
      `${product.description ? `\n${product.description}` : ""}`);
    if (!groups.length) { askQty(); return; }
    askGroup();
  }
  function askGroup() {
    const { product, groupIndex, selections } = S.building;
    const group = product.optionGroups[groupIndex];
    S.step = "building";
    const selected = selections[group.id] || [];
    const chips = (group.options || [])
      .filter((o) => o.available !== false)
      .map((option) => ({
        label: `${option.name}${option.priceCents
          ? ` + ${Chat.money(option.priceCents)}` : " (grátis)"}`,
        selected: selected.includes(option.id),
        keepLabel: true,
        onClick: () => {
          const result = Chat.toggleOption(group, selections[group.id] || [], option.id);
          selections[group.id] = result.selected;
          if (result.message) bot(result.message);
          askGroup();
        },
      }));
    const valid = Chat.validGroupSelection(group, selected).ok;
    chips.push({
      label: groupIndex + 1 < product.optionGroups.length ? "Continuar" : "Continuar",
      primary: true, disabled: !valid,
      onClick: () => {
        const check = Chat.validGroupSelection(group, selections[group.id] || []);
        if (!check.ok) { bot(check.message); askGroup(); return; }
        S.building.groupIndex += 1;
        if (S.building.groupIndex < product.optionGroups.length) askGroup();
        else askQty();
      },
    });
    chips.push({ label: "Cancelar item", onClick: () => {
      S.building = null; backToMenu("Item cancelado. O que mais você quer?");
    } });
    const announce = S.building.announcedGroup !== groupIndex;
    S.building.announcedGroup = groupIndex;
    ask(announce
      ? `${group.name} — ${Chat.groupRule(group)}. Toque para escolher` +
        `${(Number(group.max) || 1) > 1 ? " (pode tocar em mais de uma)" : ""}:`
      : null,
      chips, "Ou escreva a opção…");
  }
  function askQty() {
    S.step = "qty";
    const chips = [1, 2, 3, 4].map((qty) => ({
      label: `${qty}`, primary: qty === S.building.qty,
      onClick: () => { S.building.qty = qty; finishBuilding(); },
    }));
    chips.push({ label: "Cancelar item", onClick: () => {
      S.building = null; backToMenu("Item cancelado. O que mais você quer?");
    } });
    ask(`Quantos “${S.building.product.name}” você quer?`, chips,
      "Quantidade… ex.: 2", "numeric");
  }
  function finishBuilding() {
    const { product, qty, selections } = S.building;
    const options = [];
    for (const group of product.optionGroups || []) {
      for (const optionId of selections[group.id] || []) {
        options.push({ groupId: group.id, optionId });
      }
    }
    S.cart.push({ productId: String(product.id), qty, options, note: "" });
    S.building = null;
    S.step = "menu";
    bot(`Adicionei ${qty}x ${product.name} na sacola.`);
    showCart(true);
  }
  function showCart(afterAdd) {
    S.step = "cart";
    if (!S.cart.length) { backToMenu("Sua sacola está vazia. Quer ver o cardápio?"); return; }
    const chips = [
      { label: "Finalizar pedido", primary: true, onClick: startCheckout },
      { label: "Adicionar mais itens", onClick: showCategories },
      ...S.cart.map((line, index) => ({
        label: `Remover ${index + 1}`,
        onClick: () => { S.cart.splice(index, 1); showCart(); },
      })),
      { label: "Limpar sacola", onClick: () => {
        S.cart = []; backToMenu("Sacola limpa. Quer ver o cardápio?");
      } },
    ];
    ask(cartText() + (afterAdd ? "\nQuer finalizar ou adicionar mais?" : ""),
      chips, "Escreva aqui… ex.: finalizar");
  }

  /* ---------- Fechamento ---------- */
  const storedToken = (keyName) => {
    try { return localStorage.getItem(keyName) || ""; } catch { return ""; }
  };
  async function loadSavedForChat() {
    S.savedAddresses = []; S.suggestedAddresses = [];
    const slug = S.store?.slug;
    if (!slug) return;
    const token = storedToken(`express-delivery-cliente-${slug}`);
    const expressToken = storedToken("express-delivery-cliente-express");
    try {
      if (token) {
        const result = await callShop("customerProfile",
          { slug, customerToken: token, expressToken });
        if (result?.profile) {
          S.customerToken = token;
          S.loyalty = result.loyalty || null;
          S.customer.name = result.crossStore?.name || result.profile.name || S.customer.name;
          S.customer.phone = result.profile.phone || S.customer.phone;
          S.savedAddresses = result.profile.addresses || [];
          S.consent = {
            reuse: result.profile.consents?.reuse?.granted === true,
            storeOffers: result.profile.consents?.storeOffers?.granted === true,
            expressOffers: result.expressOffers?.granted === true,
            crossStore: result.crossStore?.granted === true,
          };
          S.crossWasGranted = S.consent.crossStore;
          S.consentChosen = true;
          S.suggestedAddresses = result.crossStore?.addresses || [];
          return;
        }
      }
      try {
        const raw = localStorage.getItem(
          `express-delivery-consentimento-${slug}`);
        const choice = raw ? JSON.parse(raw) : null;
        if (choice && typeof choice === "object") {
          S.consent = { reuse: choice.reuse === true,
            storeOffers: choice.storeOffers === true,
            expressOffers: choice.expressOffers === true,
            crossStore: false };
          S.crossWasGranted = S.consent.crossStore;
          S.consentChosen = true;
        }
      } catch { /* sem registro local */ }
      if (expressToken) {
        const suggestion = await callShop("crossStoreSuggestion",
          { slug, expressToken });
        if (suggestion?.available) {
          S.customer.name = suggestion.name || S.customer.name;
          S.customer.phone = suggestion.phone || S.customer.phone;
          S.suggestedAddresses = suggestion.addresses || [];
          S.consent.crossStore = true;
          S.crossWasGranted = true;
        }
      }
    } catch { /* sem perfil guardado: fechamento manual normal */ }
  }
  function useSavedAddress(address) {
    S.customer.street = address.street || "";
    S.customer.number = address.number || "";
    S.customer.complement = address.complement || "";
    S.customer.reference = address.reference || "";
    S.neighborhood = address.neighborhood || "";
    S.addressId = address.id || null;
    S.addressLabel = address.label || "Outro";
    S.addressMakePrimary = address.isPrimary === true;
    const areas = S.store.areas || [];
    if (address.zone && areas.some((a) => a.zone === address.zone)) {
      S.zone = address.zone;
      askCoupon();
    } else askZone();
  }
  async function startCheckout() {
    const state = storeState();
    if (!S.cart.length) { backToMenu("Sua sacola está vazia. Escolha um item do cardápio primeiro."); return; }
    if (!state.canOrderNow && !state.canSchedule) {
      backToMenu(Chat.storeBlockMessage(state) +
        " Sua sacola fica guardada aqui no chat.");
      return;
    }
    if (state.scheduleOnly) {
      bot(Chat.storeBlockMessage(state));
    }
    await loadSavedForChat();
    if (Chat.pickupOf(S.store).enabled) { askFulfillment(); return; }
    S.fulfillment = "delivery";
    continueDeliveryCheckout();
  }
  function askFulfillment() {
    const pickup = Chat.pickupOf(S.store);
    S.step = "fulfillment";
    ask("Você quer entrega ou retirada no local?" +
      (pickup.instructions ? `\nRetirada: ${pickup.instructions}` : "") +
      (pickup.minutes ? ` Fica pronto em ~${pickup.minutes} min.` : ""),
      [{ label: "Entrega", primary: S.fulfillment !== "pickup", onClick: () => {
          S.fulfillment = "delivery"; continueDeliveryCheckout();
        } },
       { label: "Retirada no local", primary: S.fulfillment === "pickup",
         onClick: () => {
           S.fulfillment = "pickup";
           if (S.customer.name && Chat.validPhone(S.customer.phone)) askNotes();
           else askName();
         } },
       ...abortChips()],
      "Entrega ou retirada…");
  }
  function continueDeliveryCheckout() {
    const ownKeys = new Set(S.savedAddresses.map((a) =>
      [a.street, a.number, a.neighborhood].join("|").toLowerCase()));
    const suggested = S.suggestedAddresses.filter((a) =>
      !ownKeys.has([a.street, a.number, a.neighborhood].join("|").toLowerCase()));
    const choices = [
      ...S.savedAddresses.map((a) => ({ address: a, tag: "guardado nesta loja" })),
      ...suggested.map((a) => ({ address: a, tag: "sugerido pela Express, com sua permissão" })),
    ];
    if (choices.length && S.customer.name && Chat.validPhone(S.customer.phone)) {
      S.step = "savedAddress";
      ask("Você tem endereço guardado. Quer entregar em um deles? Dá para corrigir depois, e a taxa é recalculada pelo bairro confirmado.",
        [...choices.map(({ address, tag }) => ({
          label: `${Modo.addressSummary(address)}${address.isPrimary ? " · principal" : ""} (${tag})`,
          primary: address.isPrimary === true,
          onClick: () => useSavedAddress(address),
        })),
        { label: "Usar minha localização", onClick: useMyLocation },
        { label: "Outro endereço", onClick: () => askName() },
        ...abortChips()],
        "Escolha um endereço ou outro…");
      return;
    }
    const c = S.customer;
    if (c.name && Chat.validPhone(c.phone) && c.street && c.number && S.neighborhood && S.zone) {
      S.step = "checkoutReuse";
      ask(`Entrego para ${c.name}, ${c.street}, ${c.number} — ${S.neighborhood} ` +
        `(${S.zone}). Uso esses dados de novo?`,
        [{ label: "Usar estes dados", primary: true, onClick: askCoupon },
         { label: "Alterar dados", onClick: () => askName() }],
        "Sim ou alterar…");
      return;
    }
    askName();
  }
  const abortChips = () => [{ label: "Voltar à sacola", onClick: () => showCart() }];
  function askName() {
    S.step = "name";
    ask("Para fechar, qual é o seu nome?", abortChips(), "Seu nome…", "text");
  }
  function askPhone() {
    S.step = "phone";
    ask("Seu WhatsApp com DDD (para acompanhar o pedido):", abortChips(),
      "(27) 99999-0000", "tel");
  }
  function askAddress() {
    S.step = "address";
    ask("Endereço de entrega: rua e número (ex.: Rua das Flores, 10). Se quiser, toque em Usar minha localização: peço a permissão só agora e vira uma sugestão para você conferir — a coordenada não é guardada.",
      [{ label: "Usar minha localização", onClick: useMyLocation },
        ...abortChips()], "Rua e número…");
  }
  async function useMyLocation() {
    if (!navigator.geolocation) {
      bot("Localização indisponível neste aparelho. Me diga rua e número manualmente — funciona igual.");
      askAddress(); return;
    }
    bot("Pedindo sua localização… você pode negar e preencher manualmente.");
    let position;
    try {
      position = await new Promise((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject,
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }));
    } catch (error) {
      bot(error?.code === 1
        ? "Você negou a localização — sem problema. Me diga rua e número manualmente."
        : "Não consegui obter sua localização agora. Me diga rua e número manualmente.");
      askAddress(); return;
    }
    try {
      const { latitude, longitude } = position.coords;
      const response = await fetch(
        "https://nominatim.openstreetmap.org/reverse?format=jsonv2" +
        `&lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}` +
        "&zoom=18&addressdetails=1",
        { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("reverse");
      const suggestion = Modo.gpsSuggestionFromNominatim(await response.json());
      if (!suggestion?.street || !suggestion?.neighborhood) {
        throw new Error("sem sugestão");
      }
      S.step = "gpsConfirm";
      ask(`Sugestão pela sua localização: ${suggestion.display} (© OpenStreetMap). O GPS pode errar — confira. Uso esse endereço? A coordenada não foi guardada e a taxa é recalculada pelo bairro confirmado.`,
        [{ label: "Usar esta sugestão", primary: true, onClick: () => {
            S.customer.street = suggestion.street;
            S.customer.number = suggestion.number || "";
            S.neighborhood = suggestion.neighborhood;
            S.addressId = null;
            if (!S.customer.number) { askAddressNumber(); return; }
            const zone = Modo.matchZoneForNeighborhood(suggestion.neighborhood,
              (S.store.areas || []).map((a) => a.zone));
            if (zone) { S.zone = zone; askComplement(); } else askZone();
          } },
         { label: "Corrigir manualmente", onClick: () => askAddress() },
         ...abortChips()],
        "Usar ou corrigir…");
    } catch {
      bot("Obtive a localização, mas não consegui transformar em rua/bairro agora. Me diga manualmente — a coordenada não foi guardada.");
      askAddress();
    }
  }
  function askAddressNumber() {
    S.step = "addressNumber";
    ask(`Qual é o número em ${S.customer.street}?`, abortChips(), "Número…");
  }
  function askNeighborhood() {
    S.step = "neighborhood";
    ask("Qual é o bairro da entrega?", abortChips(), "Bairro… ex.: Guanabara");
  }
  function askZone() {
    S.step = "zone";
    const chips = (S.store.areas || []).map((area) => ({
      label: `${area.zone} — ${area.deliveryFeeCents === 0 ? "Entrega grátis" : Chat.money(area.deliveryFeeCents)}`,
      primary: area.zone === S.zone,
      onClick: () => { S.zone = area.zone; askComplement(); },
    }));
    chips.push(...abortChips());
    ask(`Região de entrega de ${S.neighborhood} (taxa vigente do servidor):`,
      chips, "Escreva a região…");
  }
  function askComplement() {
    S.step = "complement";
    ask("Complemento ou referência? (apto, bloco, perto de…) Se não tiver, toque em Pular.",
      [{ label: "Pular", onClick: () => { S.customer.complement = ""; askAddressLabel(); } },
        ...abortChips()],
      "Complemento/referência…");
  }
  function askAddressLabel() {
    if (S.addressId) { askNotes(); return; }
    S.step = "addressLabel";
    ask("Como você quer chamar este endereço, se permitir guardar? (Casa, Trabalho ou Outro — pode escrever outro nome)",
      [...["Casa", "Trabalho", "Outro"].map((label) => ({
        label, primary: label === S.addressLabel,
        onClick: () => { S.addressLabel = label; askMakePrimary(); },
      })), ...abortChips()],
      "Casa, trabalho ou outro nome…");
  }
  function askMakePrimary() {
    S.step = "makePrimary";
    ask(`“${S.addressLabel}” deve ser seu endereço principal (o que vem preenchido)? Só vale se você permitir guardar.`,
      [{ label: "Sim, principal", primary: true,
          onClick: () => { S.addressMakePrimary = true; askNotes(); } },
       { label: "Não", onClick: () => { S.addressMakePrimary = false; askNotes(); } },
       ...abortChips()],
      "Sim ou não…");
  }
  function askPayment() {
    const methods = Chat.paymentMethodsOf(S.store);
    if (!methods.length) {
      backToMenu("Esta loja ainda não configurou forma de pagamento.");
      return;
    }
    if (!methods.some((m) => m.method === S.paymentMethod)) {
      S.paymentMethod = methods[0].method;
    }
    S.step = "payment";
    ask("Como você quer pagar? Confira as formas disponíveis da loja. " +
      "O Pix manual exige conferência da loja; no Pix automático ou cartão " +
      "a taxa do Mercado Pago, se houver, aparece no resumo.",
      [...methods.map((m) => ({
        label: `${m.label}${m.method === "cash" ? "" : " — pagar agora online"} · ${Chat.paymentFeeText(m)}`,
        primary: m.method === S.paymentMethod,
        onClick: () => {
          S.paymentMethod = m.method;
          if (m.method === "credit") askInstallments(m);
          else if (m.method === "cash") askChange();
          else askConsents();
        },
      })), ...abortChips()],
      "Escolha a forma de pagamento…");
  }
  function askChange() {
    S.step = "change";
    ask("Precisa de troco? Se sim, para quanto? (ex.: 50) Se não, toque em Sem troco.",
      [{ label: "Sem troco", primary: true, onClick: () => {
        S.changeForCents = 0; askConsents();
      } }, ...abortChips()],
      "Troco para quanto?…");
  }
  function askInstallments(method) {
    const max = method?.maxInstallments || 1;
    if (max <= 1) { S.installments = 1; askConsents(); return; }
    S.step = "installments";
    ask("Em quantas parcelas no cartão? A taxa muda conforme as parcelas e entra no resumo.",
      [...Array.from({ length: max }, (_, i) => i + 1).map((n) => ({
        label: `${n}x · ${Chat.paymentFeeText(method, n)}`,
        primary: n === S.installments,
        onClick: () => { S.installments = n; askConsents(); },
      })), ...abortChips()],
      "Quantas parcelas?…");
  }
  function askConsents() {
    // Cliente unificado na plataforma: consentimentos só no Meu perfil.
    // O chat não pergunta nem envia customerConsent; o servidor só
    // reaproveita a escolha já feita no perfil/conta Express.
    doQuote();
  }
  function askNotes() {
    S.step = "notes";
    ask("Alguma observação para a loja? (ex.: sem cebola) Se não tiver, toque em Pular.",
      [{ label: "Pular", onClick: () => { S.notes = ""; askCoupon(); } },
        ...abortChips()],
      "Observação…");
  }
  function askCoupon() {
    S.step = "coupon";
    const loyaltyNote = S.loyalty?.benefits?.length
      ? " Você tem benefício de fidelidade nesta loja: ele entra automaticamente no fechamento (não acumula com cupom nem com promoção; com promoção no pedido, fica guardado)."
      : S.store?.loyalty?.enabled
        ? " Se tiver código de fidelidade (FID-...), pode escrever aqui também."
        : "";
    ask(`Tem cupom de desconto? Escreva o código ou toque em Pular.${loyaltyNote}`,
      [{ label: "Pular", primary: true, onClick: () => { S.coupon = ""; askWhen(); } },
        ...abortChips()],
      "Cupom… ex.: BEMVINDO10");
  }
  function askWhen() {
    const state = storeState();
    S.step = "when";
    const chips = [];
    if (state.canOrderNow) {
      chips.push({ label: "O quanto antes", primary: true, onClick: () => {
        S.scheduledFor = null; askPayment();
      } });
    }
    if (state.canSchedule) {
      chips.push({ label: "Agendar para depois", primary: !state.canOrderNow,
        onClick: askScheduleTime });
    }
    chips.push(...abortChips());
    ask(state.scheduleOnly
      ? "Como a loja está fechada agora, escolha o horário do agendamento:"
      : S.fulfillment === "pickup" ? "Quando você quer retirar?"
      : "Quando você quer receber?", chips, "Agora ou agendar…");
  }
  function datetimeCard(label, onConfirm) {
    const card = document.createElement("div");
    card.className = "chat-card";
    const lead = S.store?.scheduling?.leadMinutes ?? 60;
    const maxDays = S.store?.scheduling?.maxDays ?? 7;
    const toLocal = (ms) => {
      const d = new Date(ms);
      const pad = (n) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
        `T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    card.innerHTML = `<label>${label}<input type="datetime-local"></label>`;
    const input = card.querySelector("input");
    input.min = toLocal(Date.now() + lead * 60000);
    input.max = toLocal(Date.now() + maxDays * 86400000);
    input.value = input.min;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chat-chip primary";
    btn.textContent = "Usar este horário";
    btn.addEventListener("click", () => {
      const ms = new Date(input.value).getTime();
      if (!Number.isFinite(ms)) { bot("Escolha uma data e hora válidas."); return; }
      user(new Date(ms).toLocaleString("pt-BR",
        { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }));
      onConfirm(ms);
    });
    card.appendChild(btn);
    messagesEl.appendChild(card);
    scrollDown();
    return input;
  }
  function askScheduleTime() {
    S.step = "scheduleTime";
    const lead = S.store?.scheduling?.leadMinutes ?? 60;
    bot(`Escolha a data e a hora (pelo menos ${lead} minutos de antecedência, ` +
      "dentro dos horários da loja), ou escreva “amanhã 19h”.");
    datetimeCard(S.fulfillment === "pickup"
      ? "Data e hora da retirada" : "Data e hora da entrega", (ms) => {
      S.scheduledFor = ms; askPayment();
    });
    setChips(abortChips());
    inputEl.placeholder = "Ex.: amanhã 19h";
  }

  async function callShop(action, input) {
    const fn = bridge().callShop;
    if (!fn) throw new Error("Serviço indisponível neste endereço agora.");
    return fn(action, input);
  }
  async function doQuote() {
    setBusy(true);
    bot("Conferindo itens, taxa e total no servidor…");
    try {
      const quote = await callShop("quoteCart", Chat.buildQuoteInput({
        slug: S.store.slug, cart: S.cart, neighborhood: S.neighborhood,
        zone: S.zone, couponCode: S.coupon, scheduledFor: S.scheduledFor,
        customerToken: S.customerToken || "",
        fulfillment: S.fulfillment, paymentMethod: S.paymentMethod,
        installments: S.installments, changeForCents: S.changeForCents,
      }));
      S.quote = quote;
      setBusy(false);
      if (!quote.canOrder) {
        S.step = "menu";
        ask(`Ainda não dá para fechar assim:\n${(quote.warnings || []).join("\n")}`,
          [{ label: "Ver sacola", primary: true, onClick: () => showCart() },
           { label: "Agendar para depois", onClick: askScheduleTime },
           { label: "Adicionar itens", onClick: showCategories }],
          "Escreva aqui…");
        return;
      }
      S.step = "confirm";
      const c = S.customer;
      const method = quote.payment || Chat.paymentMethodsOf(S.store)
        .find((m) => m.method === S.paymentMethod);
      const payLine = `Pagamento: ${method?.label || S.paymentMethod}` +
        (S.paymentMethod === "credit" ? ` em ${S.installments}x` : "") +
        ` (${Chat.paymentFeeText(method || {}, S.installments)})` +
        (quote.paymentFeeCents
          ? ` · taxa de processamento ${Chat.money(quote.paymentFeeCents)}` : "") +
        (S.paymentMethod === "cash" && S.changeForCents
          ? ` · troco para ${Chat.money(S.changeForCents)}` : "") +
        (S.paymentMethod === "credit"
          ? "\nO cartão é preenchido depois, no formulário seguro do Mercado Pago. Nunca escreva número ou código do cartão aqui no chat."
          : "");
      const whereLine = S.fulfillment === "pickup"
        ? `Retirada no local para: ${c.name}.` +
          (Chat.pickupOf(S.store).instructions
            ? ` ${Chat.pickupOf(S.store).instructions}` : "")
        : `Entregar para: ${c.name}, ${c.street}, ` +
          `${c.number}${c.complement ? ` — ${c.complement}` : ""}, ` +
          `${S.neighborhood} (${S.zone}).`;
      ask(`${quote.summaryMessage}\n${whereLine}\n${payLine}` +
        `\nPosso confirmar o pedido assim? Só crio depois do seu “sim”.`,
        [{ label: "Sim, confirmar pedido", primary: true, onClick: doCreate },
         { label: "Não, quero mudar", onClick: () => showCart() }],
        "Responda sim para confirmar…");
    } catch (error) {
      setBusy(false);
      S.step = "coupon";
      ask(error?.message || "Não consegui cotar agora. Confira os dados e tente de novo — nenhum pedido foi criado.",
        [{ label: "Tentar de novo", primary: true, onClick: doQuote },
         { label: "Sem cupom", onClick: () => { S.coupon = ""; doQuote(); } },
         { label: "Voltar à sacola", onClick: () => showCart() }],
        "Escreva aqui…");
    }
  }
  async function doCreate() {
    setBusy(true);
    bot("Criando seu pedido…");
    const sansId = Chat.buildCreateInput({
      slug: S.store.slug, requestId: "", cart: S.cart, customer: S.customer,
      neighborhood: S.neighborhood, zone: S.zone, couponCode: S.coupon,
      customerToken: S.customerToken || "",
      scheduledFor: S.scheduledFor, notes: S.notes,
      fulfillment: S.fulfillment, paymentMethod: S.paymentMethod,
      installments: S.installments, changeForCents: S.changeForCents,
      addressId: S.addressId, addressLabel: S.addressLabel,
      addressMakePrimary: S.addressMakePrimary,
      consent: null,
    });
    if (S.quote?.payment) sansId.expectedPaymentProvider = S.quote.payment.provider ?? null;
    S.lastRequest = Modo.requestIdFor(sansId, S.lastRequest,
      () => (bridge().newRequestId ? bridge().newRequestId() : `chat-${Date.now()}`));
    try {
      const order = await callShop("createOrder",
        { ...sansId, requestId: S.lastRequest.requestId,
          expressToken: storedToken("express-delivery-cliente-express") });
      setBusy(false);
      if (!order?.code) throw new Error(order?.message || "O pedido não pôde ser criado agora.");
      S.order = { code: order.code, phone: S.customer.phone.replace(/\D/g, "") };
      S.consentChosen = true;
      rememberOrder();
      try {
        if (order.customerProfile?.customerToken) {
          localStorage.setItem(`express-delivery-cliente-${S.store.slug}`,
            order.customerProfile.customerToken);
        }
        if (order.customerProfile?.crossStore?.expressToken) {
          localStorage.setItem("express-delivery-cliente-express",
            order.customerProfile.crossStore.expressToken);
          S.crossWasGranted = true;
        }
        if (order.customerProfile?.crossStore?.revoked) {
          localStorage.removeItem("express-delivery-cliente-express");
          S.crossWasGranted = false;
        }
      } catch { /* sem storage: código+telefone continua valendo */ }
      S.cart = [];
      S.step = "menu";
      S.lastPaymentMethod = order.payment?.method || S.paymentMethod;
      bot(`Pedido criado: ${order.code} ✓\n${order.summaryMessage || ""}`);
      syncNotice(order);
      bot("Enquanto este chat estiver aberto, eu aviso aqui quando o " +
        "pedido mudar de status. Se fechar a página, volte e toque " +
        "em Acompanhar pedido.");
      if (order.pix?.brCode && S.lastPaymentMethod === "pix") showPix(order);
      else if (S.lastPaymentMethod === "credit" && order.card?.publicKey) {
        bot("Agora preencha o cartão no formulário seguro do Mercado Pago. " +
          "Não escreva número ou código do cartão aqui no chat.");
        const open = bridge().showCardPayment;
        if (open) {
          setOpen(false);
          open(order, S.order);
        } else {
          bot("Abra o acompanhamento do pedido na página da loja para pagar com cartão.");
        }
        afterOrderChips(order, false);
      } else {
        const instruction = Chat.customerPaymentInstruction(order);
        if (instruction) bot(instruction);
        if (order.fulfillment === "pickup" && order.pickupInstructions) {
          bot(`Retirada: ${order.pickupInstructions}`);
        }
        afterOrderChips(order, false);
      }
    } catch (error) {
      setBusy(false);
      // Retry reusa o mesmo requestId: não duplica o pedido.
      ask(error?.message || "Não foi possível criar o pedido agora. Nada foi cobrado; tente de novo.",
        [{ label: "Tentar de novo", primary: true, onClick: doCreate },
         { label: "Voltar à sacola", onClick: () => showCart() }],
        "Escreva aqui…");
    }
  }
  function showPix(order) {
    S.notice.awaitingPix = true;
    const automatico = order.pix.provider === "mercadopago";
    bot(`Pague o Pix ${automatico ? "automático" : "manual"} para a loja (${order.pix.receiverName}), ` +
      `valor exato de ${Chat.money(order.pix.amountCents ?? order.totalCents)}. ` +
      "Confira o recebedor no seu banco antes de confirmar." +
      (automatico
        ? "\nDepois de pagar, não precisa avisar nem enviar " +
          "comprovante: a confirmação é automática e eu aviso aqui " +
          "\u201cPagamento confirmado\u201d em segundos, com este chat aberto. " +
          "Se fechar a página, volte e toque em Acompanhar pedido."
        : "\nDepois de pagar, informe a loja e aguarde a conferência bancária. Seu aviso não confirma o pagamento nem libera o pedido."));
    const card = document.createElement("div");
    card.className = "chat-card";
    card.innerHTML = '<label>Pix copia-e-cola<input readonly></label>';
    const input = card.querySelector("input");
    input.value = order.pix.brCode;
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "chat-chip primary";
    copy.textContent = "Copiar Pix copia-e-cola";
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(order.pix.brCode);
        bot("Pix copiado ✓ Cole no app do seu banco e confira recebedor e valor. " + (automatico ? "A confirmação é automática." : "A loja precisa conferir o crédito antes de liberar o pedido."));
      } catch {
        input.select();
        bot("Selecione e copie o código acima e cole no app do seu banco. " + (automatico ? "A confirmação é automática." : "A loja precisa conferir o crédito antes de liberar o pedido."));
      }
    });
    card.appendChild(copy);
    messagesEl.appendChild(card);
    scrollDown();
    afterOrderChips(order, true);
  }
  function afterOrderChips(order, awaitingPix) {
    const chips = [];
    if (awaitingPix) {
      chips.push({ label: order?.pix?.provider === "manual" ? "Já paguei · avisar a loja" : "Já paguei · verificar", primary: true, onClick: reportPaid });
    }
    chips.push({ label: "Acompanhar pedido", onClick: () => refreshStatus() });
    if (order?.review?.canReview) {
      chips.push({ label: "Avaliar pedido", primary: true,
        onClick: () => showReview(order) });
    }
    if (order?.scheduledFor) {
      chips.push({ label: "Remarcar", onClick: askReschedule });
      chips.push({ label: "Cancelar agendamento", onClick: askCancel });
    }
    if ("Notification" in window && Notification.permission === "default") {
      chips.push({ label: "Ativar avisos neste aparelho",
        onClick: requestNoticePermission });
    }
    chips.push({ label: "Fazer novo pedido", onClick: showCategories });
    setChips(chips);
    inputEl.placeholder = awaitingPix
      ? "Escreva aqui… ex.: já paguei" : "Escreva aqui…";
  }

  /* Link de rastreio clicável na conversa quando já há corrida: o
   * cliente acompanha sem precisar pedir ao lojista. Só URL oficial
   * validada (Modo.trackingUrlOf); nada é enviado automaticamente. */
  function showTracking(order) {
    const url = Modo.trackingUrlOf(order);
    if (!url) return;
    const card = document.createElement("div");
    card.className = "chat-card";
    const text = document.createElement("p");
    text.textContent = `Corrida ${order.delivery?.orderCode || ""} · ` +
      `${Modo.deliveryStatusLabel(order.delivery)}. Toque para acompanhar a entrega:`;
    const link = document.createElement("a");
    link.className = "chat-chip primary chat-tracking-link";
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = "Acompanhar entrega no rastreio";
    card.append(text, link);
    messagesEl.appendChild(card);
    scrollDown();
  }

  /* Avaliação pós-entrega/retirada no chat: mesmo formulário da
   * tela de acompanhamento (avaliacao.js), código+telefone da
   * sessão, uma única vez por pedido. */
  function showReview(order) {
    if (!order?.review?.canReview && !order?.review?.submitted) return;
    const known = recallOrder();
    const card = document.createElement("div");
    card.className = "chat-card";
    messagesEl.appendChild(card);
    window.LojaAvaliacao?.mountTrack(card, order, {
      callShop, channel: Chat.CHANNEL,
      code: known?.code || order.code, phone: known?.phone || "",
      toast: (msg) => bot(msg),
    });
    scrollDown();
  }

  /* ---------- Acompanhamento / remarcar / cancelar ---------- */
  function rememberOrder() {
    try {
      sessionStorage.setItem(`express-loja-chat-${S.store.slug}`,
        JSON.stringify(S.order));
    } catch { /* sessão sem armazenamento: acompanhamento manual continua */ }
  }
  function recallOrder() {
    if (S.order) return S.order;
    try {
      const raw = sessionStorage.getItem(`express-loja-chat-${S.store.slug}`);
      if (raw) S.order = JSON.parse(raw);
    } catch { /* ignora */ }
    return S.order;
  }

  /* ---------- Avisos de status com o chat aberto ----------
   * Verificação periódica (orderUpdates com marco since) enquanto o
   * painel está aberto: Pagamento confirmado, preparo, pronto, aceite,
   * coleta, chegada registrada e entrega aparecem na conversa sem o
   * cliente perguntar. Para ao entregar/cancelar, ao fechar o chat
   * ou quando uma folha (checkout/montagem/login) cobre a página.
   * Não é push: com a página fechada nada chega por aqui; a
   * notificação do navegador só aparece com permissão do cliente e
   * a aba em segundo plano. Aviso já mostrado nunca repete (ids
   * vistos guardados na sessão) e o servidor registra a consulta e
   * os avisos vistos para o dashboard do lojista. */
  function persistNotice() {
    if (!S.order?.code) return;
    S.order.since = S.notice.since;
    S.order.seenIds = [...S.notice.seen].slice(-30);
    S.order.awaitingPix = S.notice.awaitingPix === true;
    rememberOrder();
  }
  function restoreNotice() {
    const known = recallOrder();
    if (!known?.code) return;
    if (S.notice.orderCode !== known.code) {
      S.notice = { since: known.since || null,
        seen: new Set(known.seenIds || []), ackPending: [],
        timer: null, terminal: false, orderCode: known.code,
        trackingShownFor: null,
        awaitingPix: known.awaitingPix === true };
    }
  }
  /* Estado já mostrado na conversa (criação, "acompanhar", "já
   * paguei") vira marco: o polling só traz o que mudar depois. */
  function syncNotice(order) {
    if (!order?.updates) return;
    restoreNotice();
    S.notice.since = order.updates.nextSince || S.notice.since;
    for (const event of order.updates.events || []) S.notice.seen.add(event.id);
    if (order.updates.latest?.id) {
      S.notice.seen.add(order.updates.latest.id);
      S.notice.ackPending = [order.updates.latest.id];
    }
    S.notice.terminal = order.updates.terminal === true;
    S.notice.awaitingPix = Chat.awaitingPixStatus(order.status);
    persistNotice();
    if (S.notice.terminal) stopNoticePolling(true);
    else if (S.notice.awaitingPix && S.open) {
      // Aguardando Pix: encurta a espera já agendada (5 s visível).
      scheduleNotice(Chat.noticePollDelay(
        { awaitingPix: true, hidden: document.hidden }));
    } else startNoticePolling();
  }
  function scheduleNotice(delay) {
    if (S.notice.timer) clearTimeout(S.notice.timer);
    S.notice.timer = setTimeout(pollNotices, delay);
  }
  function startNoticePolling() {
    restoreNotice();
    if (!Chat.shouldPollNotices(
      { open: S.open, order: S.order, terminal: S.notice.terminal })) return;
    if (!S.notice.timer) scheduleNotice(Chat.noticePollDelay(
      { awaitingPix: S.notice.awaitingPix, hidden: document.hidden }));
  }
  function stopNoticePolling(ack) {
    if (S.notice.timer) { clearTimeout(S.notice.timer); S.notice.timer = null; }
    // Confirma os avisos já mostrados para o dashboard registrar o
    // último visto, mesmo fechando o chat ou no evento final.
    if (ack && S.order?.code && S.notice.ackPending.length) {
      const input = Chat.buildUpdatesInput(
        S.order, S.notice.since, S.notice.ackPending);
      S.notice.ackPending = [];
      callShop("orderUpdates", input).catch(() => { /* best-effort */ });
    }
  }
  function browserNotify(event) {
    if (!("Notification" in window) ||
        Notification.permission !== "granted" || !document.hidden) return;
    try {
      const note = Chat.noticeNotification(event, S.store?.name);
      const notification = new Notification(note.title,
        { body: note.body, tag: note.tag });
      notification.onclick = () => { window.focus(); setOpen(true); };
    } catch { /* navegador sem notificação: aviso já está no chat */ }
  }
  async function pollNotices() {
    S.notice.timer = null;
    restoreNotice();
    if (!Chat.shouldPollNotices(
      { open: S.open, order: S.order, terminal: S.notice.terminal })) return;
    if (S.busy) {
      scheduleNotice(Chat.noticePollDelay(
        { awaitingPix: S.notice.awaitingPix, hidden: document.hidden }));
      return;
    }
    const baseline = !S.notice.since;
    try {
      const result = await callShop("orderUpdates", Chat.buildUpdatesInput(
        S.order, S.notice.since, S.notice.ackPending));
      S.notice.ackPending = [];
      const fresh = Chat.newNoticeEvents(result.events, [...S.notice.seen]);
      for (const event of fresh) S.notice.seen.add(event.id);
      S.notice.since = result.nextSince || S.notice.since;
      S.notice.terminal = result.terminal === true;
      S.notice.awaitingPix = Chat.awaitingPixStatus(result.status);
      persistNotice();
      // Primeira verificação sem marco (sessão antiga): só fixa o
      // ponto de partida, sem despejar o histórico na conversa.
      if (!baseline) {
        for (const event of fresh) {
          bot(Chat.noticeText(event, S.order.code));
          browserNotify(event);
          if (event.trackingUrl &&
              S.notice.trackingShownFor !== S.order.code) {
            S.notice.trackingShownFor = S.order.code;
            showTracking({ delivery: { ...(result.delivery || {}),
              trackingUrl: event.trackingUrl } });
          }
        }
        if (fresh.length) {
          S.notice.ackPending = fresh.map((event) => event.id);
        }
      }
      if (S.notice.terminal) {
        stopNoticePolling(true);
        if (result.review?.canReview) {
          showReview({ code: result.code, storeName: result.storeName,
            review: result.review });
        }
        return;
      }
      scheduleNotice(Chat.noticePollDelay(
        { awaitingPix: S.notice.awaitingPix, hidden: document.hidden }));
    } catch {
      // Falha de rede não encerra o acompanhamento: tenta de novo
      // com espera maior, sem repetir aviso já mostrado.
      if (S.open) scheduleNotice(Chat.NOTICE_RETRY_MS);
    }
  }
  async function requestNoticePermission() {
    if (!("Notification" in window)) {
      bot("Este navegador não mostra notificações. Com o chat aberto, eu aviso aqui na conversa mesmo assim.");
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      bot(permission === "granted"
        ? "Avisos ativados ✓ Com esta página aberta (mesmo em outra aba), eu aviso quando o pedido mudar: pagamento confirmado, preparo, motoboy, coleta, chegada e entrega. Com a página fechada não chega aviso por aqui."
        : "Sem problema: com o chat aberto, eu aviso aqui na conversa quando o pedido mudar.");
    } catch {
      bot("Não consegui ativar as notificações agora. Com o chat aberto, eu aviso aqui na conversa.");
    }
  }
  function startTrack() {
    const known = recallOrder();
    if (known?.code && known?.phone) { refreshStatus(); return; }
    S.step = "trackCode";
    ask("Qual é o código do pedido? (está na confirmação, ex.: R7GD2FHU)",
      menuChips(), "Código do pedido…");
  }
  async function refreshStatus() {
    const known = recallOrder();
    if (!known) { startTrack(); return; }
    setBusy(true);
    try {
      restoreNotice();
      const order = await callShop("orderStatus",
        { ...known, channel: Chat.CHANNEL,
          ...(S.notice.ackPending.length
            ? { ackEventIds: S.notice.ackPending } : {}) });
      S.notice.ackPending = [];
      setBusy(false);
      S.step = "menu";
      syncNotice(order);
      S.lastPaymentMethod = order.payment?.method || S.lastPaymentMethod;
      bot(order.statusMessage || order.message || `Pedido ${order.code}: ${order.status}`);
      if (order.payment?.method && order.payment.method !== "pix" &&
          !["paid", "confirmed", "received"].includes(order.payment.status) &&
          order.status !== "completed") {
        const instruction = Chat.customerPaymentInstruction(order);
        if (instruction) bot(instruction);
      }
      if (order.fulfillment === "pickup" && order.pickupInstructions &&
          order.status === "ready") {
        bot(`Retirada: ${order.pickupInstructions}`);
      }
      showTracking(order);
      if (order.review?.canReview || order.review?.submitted) {
        showReview(order);
      }
      const awaiting = ["awaiting_payment", "awaiting_confirmation"].includes(order.status);
      if (awaiting && order.pix?.brCode && order.status === "awaiting_payment") {
        showPix(order);
      } else afterOrderChips(order, false);
    } catch (error) {
      setBusy(false);
      S.order = null;
      ask(error?.message || "Não encontrei esse pedido com esse telefone. Confira o código e o WhatsApp usado no pedido.",
        [{ label: "Tentar de novo", primary: true, onClick: startTrack },
         { label: "Ver cardápio", onClick: showCategories }],
        "Escreva aqui…");
    }
  }
  async function reportPaid() {
    const known = recallOrder();
    if (!known) { startTrack(); return; }
    if (S.lastPaymentMethod && S.lastPaymentMethod !== "pix") {
      bot("Este pedido é pago na entrega ou retirada — não precisa " +
        "avisar pagamento por aqui. A loja confirma o recebimento lá.");
      afterOrderChips(null, false);
      return;
    }
    setBusy(true);
    try {
      const order = await callShop("reportPaid", known);
      setBusy(false);
      syncNotice(order);
      bot(order.pixStatus === "confirmed"
        ? Chat.noticeText({ type: "pix_confirmed" }, order.code)
        : order.pix?.provider === "mercadopago"
          ? "Registrado ✓ A confirmação é automática: assim que o " +
            "pagamento cair, eu aviso aqui \u201cPagamento confirmado\u201d, sem " +
            "precisar atualizar. " + (order.statusMessage || "")
          : "Registrado ✓ A loja vai conferir o Pix na conta dela e confirmar. " +
            (order.statusMessage || ""));
      afterOrderChips(order, false);
    } catch (error) {
      setBusy(false);
      ask(error?.message || "Não foi possível avisar a loja agora. Guarde o código do pedido e tente de novo.",
        [{ label: "Tentar de novo", primary: true, onClick: reportPaid },
         { label: "Acompanhar pedido", onClick: refreshStatus }],
        "Escreva aqui…");
    }
  }
  function askReschedule() {
    if (!recallOrder()) { startTrack(); return; }
    S.step = "rescheduleTime";
    bot("Para quando você quer remarcar? Escolha a data e a hora, ou escreva “amanhã 19h”.");
    datetimeCard("Novo horário da entrega", (ms) => doReschedule(ms));
    setChips([{ label: "Voltar", onClick: refreshStatus }]);
    inputEl.placeholder = "Ex.: amanhã 19h";
  }
  async function doReschedule(ms) {
    setBusy(true);
    try {
      const order = await callShop("rescheduleOrder",
        { ...recallOrder(), scheduledFor: ms });
      setBusy(false);
      bot(`Agendamento remarcado ✓ ${order.statusMessage || ""}`);
      afterOrderChips(order, false);
    } catch (error) {
      setBusy(false);
      ask(error?.message || "Não foi possível remarcar agora.",
        [{ label: "Escolher outro horário", primary: true, onClick: askReschedule },
         { label: "Acompanhar pedido", onClick: refreshStatus }],
        "Escreva aqui…");
    }
  }
  function askCancel() {
    if (!recallOrder()) { startTrack(); return; }
    S.step = "cancelConfirm";
    ask("Cancelar este pedido agendado? Se o Pix já foi confirmado, a loja devolve direto para você.",
      [{ label: "Sim, cancelar pedido", primary: true, onClick: doCancel },
       { label: "Não, manter pedido", onClick: refreshStatus }],
      "Sim ou não…");
  }
  async function doCancel() {
    setBusy(true);
    try {
      const order = await callShop("cancelScheduled", recallOrder());
      setBusy(false);
      bot(order.statusMessage || "Pedido agendado cancelado.");
      S.notice.terminal = true;
      stopNoticePolling(true);
      S.order = null;
      backToMenu("Quer fazer um novo pedido?");
    } catch (error) {
      setBusy(false);
      ask(error?.message || "Não foi possível cancelar por aqui. Fale com a loja.",
        [{ label: "Acompanhar pedido", primary: true, onClick: refreshStatus }],
        "Escreva aqui…");
    }
  }

  /* ---------- Texto livre ---------- */
  function handleText(raw) {
    const text = String(raw || "").trim();
    if (!text || S.busy) return;
    user(text);
    const intent = Chat.parseIntent(text);
    switch (S.step) {
      case "name":
        if (text.length < 2) { askName(); bot("Me diga seu nome para eu identificar o pedido."); return; }
        S.customer.name = text; askPhone(); return;
      case "phone":
        if (!Chat.validPhone(text)) {
          bot("Confira o WhatsApp com DDD (10 ou 11 dígitos)."); askPhone(); return;
        }
        S.customer.phone = text.replace(/\D/g, "");
        if (S.fulfillment === "pickup") askNotes(); else askAddress();
        return;
      case "address": {
        const parsed = Chat.parseAddress(text);
        if (!parsed) {
          bot("Preciso da rua e do número juntos, ex.: Rua das Flores, 10.");
          askAddress(); return;
        }
        S.customer.street = parsed.street;
        S.customer.number = parsed.number;
        askNeighborhood(); return;
      }
      case "neighborhood":
        S.neighborhood = text; askZone(); return;
      case "zone": {
        const area = (S.store.areas || []).find((a) =>
          Chat.normalize(a.zone) === Chat.normalize(text) ||
          Chat.normalize(a.zone).includes(Chat.normalize(text)));
        if (!area) { bot("Escolha uma das regiões tocando num botão:"); askZone(); return; }
        S.zone = area.zone; askComplement(); return;
      }
      case "complement":
        S.customer.complement = Chat.isSkip(text) ? "" : text; askAddressLabel(); return;
      case "addressNumber":
        S.customer.number = text;
        if (Modo.matchZoneForNeighborhood(S.neighborhood,
            (S.store.areas || []).map((a) => a.zone))) {
          S.zone = Modo.matchZoneForNeighborhood(S.neighborhood,
            (S.store.areas || []).map((a) => a.zone));
          askComplement();
        } else askZone();
        return;
      case "addressLabel":
        S.addressLabel = text.slice(0, 30); askMakePrimary(); return;
      case "makePrimary":
        S.addressMakePrimary = Chat.isYes(text); askNotes(); return;
      case "consents":
        askConsents(); return;
      case "savedAddress":
      case "gpsConfirm":
        bot("Toque numa das opções acima para continuar."); return;
      case "notes":
        S.notes = Chat.isSkip(text) ? "" : text; askCoupon(); return;
      case "coupon":
        S.coupon = Chat.isSkip(text) ? "" : text.toUpperCase(); askWhen(); return;
      case "fulfillment": {
        const found = Chat.parseFulfillment(text, S.store);
        if (found === "pickup") {
          S.fulfillment = "pickup";
          if (S.customer.name && Chat.validPhone(S.customer.phone)) askNotes();
          else askName();
          return;
        }
        if (found === "delivery") {
          S.fulfillment = "delivery"; continueDeliveryCheckout(); return;
        }
        bot("Toque em Entrega ou Retirada no local para continuar.");
        askFulfillment(); return;
      }
      case "payment": {
        const found = Chat.parsePaymentMethod(text, S.store);
        if (!found) {
          bot("Escolha uma forma de pagamento tocando num botão: " +
            Chat.paymentMethodsOf(S.store).map((m) => m.label).join(", ") + ".");
          askPayment(); return;
        }
        S.paymentMethod = found;
        if (found === "credit") {
          askInstallments(Chat.paymentMethodsOf(S.store)
            .find((m) => m.method === "credit"));
        } else if (found === "cash") askChange();
        else askConsents();
        return;
      }
      case "change": {
        if (Chat.isSkip(text) || /sem troco|nao precisa|não precisa/.test(Chat.normalize(text))) {
          S.changeForCents = 0; askConsents(); return;
        }
        const cents = Chat.parseMoneyText(text);
        if (cents) { S.changeForCents = cents; askConsents(); return; }
        bot("Escreva o valor do troco (ex.: 50) ou toque em Sem troco.");
        askChange(); return;
      }
      case "installments": {
        const n = Number(text.replace(/\D/g, ""));
        const method = Chat.paymentMethodsOf(S.store)
          .find((m) => m.method === "credit");
        if (n >= 1 && n <= (method?.maxInstallments || 1)) {
          S.installments = n; askConsents(); return;
        }
        bot("Toque numa opção de parcelas para continuar.");
        askInstallments(method); return;
      }
      case "when":
        if (/\bagendar|depois\b/.test(Chat.normalize(text))) { askScheduleTime(); return; }
        if (storeState().canOrderNow) { S.scheduledFor = null; askPayment(); return; }
        askScheduleTime(); return;
      case "scheduleTime": {
        const ms = Chat.parseScheduleText(text);
        if (!ms) { bot("Não entendi o horário. Use o seletor acima ou escreva “amanhã 19h”."); return; }
        S.scheduledFor = ms; askPayment(); return;
      }
      case "rescheduleTime": {
        const ms = Chat.parseScheduleText(text);
        if (!ms) { bot("Não entendi o horário. Use o seletor acima ou escreva “amanhã 19h”."); return; }
        doReschedule(ms); return;
      }
      case "confirm":
        if (Chat.isYes(text)) { doCreate(); return; }
        if (Chat.isNo(text)) { showCart(); return; }
        bot("Para eu criar o pedido, preciso do seu “sim” explícito. " +
          "Se algo estiver errado, toque em “Não, quero mudar”.");
        return;
      case "cancelConfirm":
        if (Chat.isYes(text)) { doCancel(); return; }
        refreshStatus(); return;
      case "checkoutReuse":
        if (Chat.isYes(text)) { askCoupon(); return; }
        askName(); return;
      case "trackCode":
        S.order = { code: text.toUpperCase().replace(/[^A-Z0-9]/g, ""), phone: "" };
        S.step = "trackPhone";
        ask("E o WhatsApp usado no pedido (com DDD)?", menuChips(), "(27) 99999-0000", "tel");
        return;
      case "trackPhone":
        if (!Chat.validPhone(text)) { bot("Confira o WhatsApp com DDD."); return; }
        S.order.phone = text.replace(/\D/g, "");
        rememberOrder();
        refreshStatus(); return;
      case "building": {
        const group = S.building.product.optionGroups[S.building.groupIndex];
        const option = Chat.matchOption(group, text);
        if (option) {
          const result = Chat.toggleOption(group,
            S.building.selections[group.id] || [], option.id);
          S.building.selections[group.id] = result.selected;
          if (result.message) bot(result.message);
          askGroup(); return;
        }
        if (intent === "yes" || ["continuar", "pronto", "ok"].includes(Chat.normalize(text))) {
          const check = Chat.validGroupSelection(group,
            S.building.selections[group.id] || []);
          if (!check.ok) { bot(check.message); askGroup(); return; }
          S.building.groupIndex += 1;
          if (S.building.groupIndex < S.building.product.optionGroups.length) askGroup();
          else askQty();
          return;
        }
        bot(`Toque numa opção de “${group.name}” ou escreva o nome dela.`);
        return;
      }
      case "qty": {
        const qty = Number(text.replace(/\D/g, ""));
        if (qty >= 1 && qty <= 20) { S.building.qty = qty; finishBuilding(); return; }
        bot("Me diga a quantidade (1 a 20) ou toque num número."); return;
      }
      default:
        break;
    }
    // Passos de navegação (menu/cart/search): intenções e busca.
    if (intent === "menu" || intent === "categories") { showCategories(); return; }
    if (intent === "cart") { showCart(); return; }
    if (intent === "checkout") { startCheckout(); return; }
    if (intent === "clear-cart") {
      S.cart = []; backToMenu("Sacola limpa. Quer ver o cardápio?"); return;
    }
    if (intent === "paid") { reportPaid(); return; }
    if (intent === "review") { refreshStatus(); return; }
    if (intent === "track") { startTrack(); return; }
    if (intent === "reschedule") { askReschedule(); return; }
    if (intent === "cancel") { askCancel(); return; }
    if (intent === "schedule") {
      if (!S.cart.length) {
        backToMenu("Monte sua sacola primeiro e, no fechamento, você agenda o horário.");
      } else startCheckout();
      return;
    }
    if (intent === "hours") {
      const hours = Modo.hoursSummary(S.store.hours);
      backToMenu(hours ? `Horários de ${S.store.name}: ${hours}.`
        : `${S.store.name} ainda não configurou os horários de funcionamento.`);
      return;
    }
    if (intent === "delivery") {
      const areas = (S.store.areas || [])
        .map((a) => `${a.zone}: ${a.deliveryFeeCents === 0 ? "grátis" : Chat.money(a.deliveryFeeCents)}`).join(" · ");
      const pickup = Chat.pickupOf(S.store);
      const payments = Chat.paymentMethodsOf(S.store)
        .map((m) => `${m.label} (${Chat.paymentFeeText(m)})`).join(" · ");
      backToMenu([
        areas ? `Entrega (taxas vigentes do servidor): ${areas}.` : "",
        pickup.enabled
          ? `Retirada no local sem taxa${pickup.minutes ? `, pronto em ~${pickup.minutes} min` : ""}.` : "",
        payments ? `Pagamento: ${payments}.` : "",
        "O total que vale eu confirmo na cotação, antes de fechar.",
      ].filter(Boolean).join("\n"));
      return;
    }
    if (intent === "help" || intent === "greeting") { greet(false); return; }
    if (intent === "search") {
      const term = text.replace(/^(buscar|procurar|pesquisar)\s+/i, "");
      if (term && Chat.normalize(term) !== Chat.normalize(text)) {
        handleProductText(term); return;
      }
      S.step = "search";
      ask("O que você procura?", menuChips(), "Buscar no cardápio…");
      return;
    }
    if (!products().length) {
      backToMenu(Chat.storeBlockMessage(storeState()));
      return;
    }
    handleProductText(text);
  }

  function greet(first) {
    const state = storeState();
    const block = Chat.storeBlockMessage(state);
    const intro = first
      ? `Oi! Sou o assistente de ${S.store.name} aqui na Express. ` +
        "Posso mostrar o cardápio, montar seu pedido conversando " +
        "(entrega ou retirada, quando a loja oferece), confirmar o " +
        "pagamento e acompanhar o pedido."
      : `Oi! Aqui é o assistente de ${S.store.name}. ` +
        "Escreva o que você quer pedir ou toque numa opção.";
    backToMenu(block ? `${intro}\n${block}` : intro);
  }

  /* ---------- Abrir/fechar e visibilidade ---------- */
  function setOpen(open) {
    S.open = open;
    panel.hidden = !open;
    fab.setAttribute("aria-expanded", String(open));
    if (open) {
      if (!S.greeted) { S.greeted = true; greet(true); }
      startNoticePolling();
      if (window.matchMedia("(pointer: fine)").matches) inputEl.focus();
    } else {
      stopNoticePolling(true);
      fab.focus();
    }
  }
  document.addEventListener("visibilitychange", () => {
    // Voltou do app do banco com o chat aberto aguardando Pix:
    // verifica já, sem esperar o próximo ciclo.
    if (!document.hidden && S.open && S.notice.awaitingPix &&
        !S.notice.terminal && !S.busy) scheduleNotice(0);
  });
  fab.addEventListener("click", () => setOpen(!S.open));
  panel.querySelector(".chat-close").addEventListener("click", () => setOpen(false));
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.stopPropagation(); setOpen(false); }
  });
  formEl.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = inputEl.value;
    inputEl.value = "";
    handleText(value);
  });

  /* Não cobrir sacola/checkout/montagem/login: some com folha aberta e
   * sobe acima da barra da sacola quando ela está visível. */
  function syncVisibility() {
    const sheetOpen = ["#checkout", "#builder", "#login-screen"]
      .some((sel) => { const el = document.querySelector(sel); return el && !el.hidden; });
    const cartBar = document.querySelector("#cart-bar");
    fab.classList.toggle("above-cart", Boolean(cartBar && !cartBar.hidden));
    panel.classList.toggle("above-cart", Boolean(cartBar && !cartBar.hidden));
    fab.hidden = !S.store || sheetOpen;
    if (sheetOpen && S.open) { panel.hidden = true; S.open = false;
      stopNoticePolling(true);
      fab.setAttribute("aria-expanded", "false"); }
  }
  const observer = new MutationObserver(syncVisibility);
  for (const sel of ["#checkout", "#builder", "#login-screen", "#cart-bar"]) {
    const el = document.querySelector(sel);
    if (el) observer.observe(el, { attributes: true, attributeFilter: ["hidden"] });
  }

  function setStore(store) {
    if (!store?.slug) {
      S.store = null;
      fab.hidden = true;
      panel.hidden = true;
      S.open = false;
      return;
    }
    if (S.store?.slug !== store.slug) {
      stopNoticePolling(false);
      S.cart = []; S.building = null; S.greeted = false; S.order = null;
      S.notice = { since: null, seen: new Set(), ackPending: [], timer: null,
        terminal: false, orderCode: null, trackingShownFor: null,
        awaitingPix: false };
      messagesEl.innerHTML = "";
    }
    S.store = store;
    panel.querySelector("#chat-loja-title").textContent =
      `Assistente · ${store.name}`;
    const state = storeState();
    panel.querySelector("#chat-loja-subtitle").textContent = state.canOrderNow
      ? "Loja aberta · peça conversando, pagando direto para a loja"
      : state.scheduleOnly
        ? "Loja fechada agora · dá para agendar pelo chat"
        : "Peça conversando, pagando direto para a loja";
    fab.setAttribute("aria-label",
      `Abrir o chat de ${store.name} para pedir conversando`);
    syncVisibility();
  }

  window.ExpressLojaChat = { setStore };
  const initial = bridge().getStore ? bridge().getStore() : null;
  if (initial) setStore(initial);
  syncVisibility();
  /* Rede de segurança: a loja real carrega de forma assíncrona; se a
   * entrega direta falhar, conferir a ponte por alguns segundos para o
   * botão nunca ficar invisível numa loja aprovada. */
  if (!S.store) {
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      const store = bridge().getStore ? bridge().getStore() : null;
      if (store) { setStore(store); clearInterval(timer); }
      else if (tries >= 40) clearInterval(timer);
    }, 500);
  }
})();
