(function legacyWeb({ sameSessionID, verifyPage, pump, API }) {
  const lock = Symbol.for("xipu.novadesk.legacySend");

  function webSendError(message) {
    return Object.assign(new Error(`Webpage send: ${message}`), { code: "debug_web_session_unavailable", stage: "generation" });
  }

  function owns(item, session, name, model) {
    return sameSessionID(item?.id, session.id) && item.name === name && item.model === model
      && item.contextCount === 0 && (item.prompt === undefined || item.prompt === "");
  }

  function target(session, name, model) {
    const fail = detail => { throw webSendError(`${detail} No completion was sent.`); };
    verifyPage();
    if (!session || session.name !== name || session.model !== model || session.contextCount !== 0 || session.prompt !== "") {
      fail("Select an existing dedicated conversation with the requested model, Context Count 0 and an empty system prompt.");
    }
    const composers = [...document.querySelectorAll("textarea")].filter(element => element.getClientRects().length);
    if (composers.length !== 1) fail("Open the legacy /v3/chat page with the dedicated conversation visible.");
    const composer = composers[0], root = document.querySelector("#app");
    if (!root || !root.contains(composer)) fail("The visible composer is outside the official chat app.");
    if (root.inert || window.fetch[lock]) fail("Wait for the previous webpage send to finish, or sign in again.");
    let input = composer.__vueParentComponent;
    while (input && input.type?.__name !== "ChatInput") input = input.parent;
    if (!input) {
      // The production Vue bundle omits element parent hooks but retains the mounted root vnode.
      if (!root._vnode?.component) fail("The mounted Vue app tree is unavailable; reload the legacy chat page.");
      const candidates = new Set();
      visit(root._vnode, node => {
        const component = node.component;
        if (component?.type?.__name !== "ChatInput" || component.isUnmounted) return;
        visit(component.subTree, child => { if (child.el === composer) candidates.add(component); });
      });
      if (candidates.size !== 1) fail("The visible composer could not be matched to one official ChatInput component.");
      [input] = candidates;
    }
    if (input.isUnmounted) fail("The official composer was unmounted; wait for the page to finish loading.");
    if (typeof input.vnode?.props?.onSend !== "function") fail("The official ChatInput send handler is unavailable or has changed.");
    const item = input.props?.item;
    if (!owns(item, session, name, model)) {
      fail("Select the dedicated conversation and requested model in the webpage, with Context Count 0.");
    }
    // The legacy first-message handler always renames an empty conversation.
    if (!Number.isSafeInteger(input.props.showExport) || input.props.showExport < 1 || input.props.disableClearBtn !== false) {
      fail("Load a conversation with existing messages; an empty conversation would be renamed by the webpage.");
    }
    if (composer.value !== "") fail("Clear or save the existing webpage draft first.");
    function visit(node, inspect, seen = new Set()) {
      if (!node || typeof node !== "object" || seen.has(node)) return;
      if (seen.size >= 10000) fail("The official chat page is too complex to verify.");
      seen.add(node);
      if (Array.isArray(node)) { for (const child of node) visit(child, inspect, seen); return; }
      inspect(node);
      visit(node.children, inspect, seen);
      visit(node.component?.subTree, inspect, seen);
    }
    let attachmentCounts = 0;
    visit(input.subTree, node => {
      const props = node.props;
      // ChatInput's upload badge reflects its pending attachment array, even with the dialog closed.
      if (props?.max === 15 && Number.isSafeInteger(props.value)) {
        attachmentCounts++;
        if (props.value !== 0) fail("Remove the pending webpage attachments first.");
      }
      if (props?.preset === "dialog" && props.show) fail("Close the webpage upload dialog first.");
    });
    if (attachmentCounts !== 1) fail("The webpage attachment state could not be verified.");
    let chat = input.parent;
    while (chat && chat.type?.__name !== "chat") chat = chat.parent;
    if (!chat || chat.isUnmounted) fail("The official chat component could not be verified.");
    visit(chat.subTree, node => {
      if (node.props?.loading === true) fail("Wait for the active webpage operation to finish.");
      if (node.props?.show === true) fail("Wait for webpage history to load and close open dialogs first.");
    });
    const messages = () => {
      const result = [];
      visit(chat.subTree, node => { if (node.type?.__name === "MessageGroup") result.push(node.props); });
      return result;
    };
    const existing = messages(), stop = existing.at(-1)?.onStop;
    if (existing.length !== input.props.showExport || typeof stop !== "function"
      || existing.some(message => !message?.item || message.onStop !== stop)) fail("The webpage message and stop interfaces could not be verified.");
    return { input, root, composer, send: input.vnode.props.onSend, messages, stop, previous: existing.at(-1).item };
  }

  async function send(job, initial, session, name, payload, files, signal, lang) {
    const view = target(session, name, payload.model);
    if (view.input !== initial.input || view.send !== initial.send || view.composer !== initial.composer) {
      throw webSendError("The visible conversation changed. No completion was sent.");
    }
    const expected = { text: payload.text, files, online: payload.online ? 1 : 0, thinking: payload.thinking || "minimal", sessionId: session.id, lang };
    const originalFetch = window.fetch, controller = new AbortController();
    let resolveResponse, rejectResponse, requested = false, officialFinished = false, closed = false;
    let pageSignal, officialError, detached = false;
    const responseReady = new Promise((resolve, reject) => { resolveResponse = resolve; rejectResponse = reject; });
    const interrupted = new Promise((_, reject) => {
      controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
    });
    const cancel = () => controller.abort(new Error("The school request was cancelled."));
    const timer = setTimeout(() => controller.abort(webSendError("The official page did not start the request in time.")), 10000);
    function refuse(detail) {
      const error = webSendError(detail);
      controller.abort(error);
      throw error;
    }
    function stillOwns() {
      return !view.input.isUnmounted && document.querySelector("#app") === view.root && view.root.contains(view.composer)
        && view.composer.getClientRects().length && owns(view.input.props?.item, session, name, payload.model);
    }
    async function intercepted(url, init) {
      const address = typeof url === "string" ? url : url?.url ?? url?.href;
      if (address !== API + "/api/chat/completions") {
        const method = (init?.method || url?.method || "GET").toUpperCase();
        if (!["GET", "HEAD"].includes(method) || /\/api\/chat\/completions(?:[?#]|$)/.test(address || "")) {
          refuse("The official completion destination changed.");
        }
        return originalFetch.call(window, url, init);
      }
      if (closed || requested || signal.aborted || controller.signal.aborted) refuse("A cancelled or duplicate completion was blocked.");
      try { verifyPage(); } catch (error) { controller.abort(error); throw error; }
      if (!stillOwns()) refuse("The visible conversation changed. No completion was sent.");
      let body;
      try { body = JSON.parse(init?.body); } catch { refuse("The official request format changed."); }
      if (init?.method !== "POST" || !body || typeof body !== "object" || Array.isArray(body)
        || Object.keys(body).some(key => !Object.hasOwn(expected, key) && key !== "responseId")
        || Object.entries(expected).some(([key, value]) => JSON.stringify(body[key]) !== JSON.stringify(value))) {
        refuse("The official request did not match the verified bridge request.");
      }
      requested = true;
      clearTimeout(timer);
      body.responseId = null;
      pageSignal = init.signal;
      pageSignal?.addEventListener("abort", cancel, { once: true });
      if (pageSignal?.aborted) cancel();
      controller.signal.throwIfAborted();
      try {
        const response = await originalFetch.call(window, address, { ...init, body: JSON.stringify(body), redirect: "manual", signal: controller.signal });
        if (controller.signal.aborted) {
          void response.body?.cancel().catch(() => {});
          controller.signal.throwIfAborted();
        }
        resolveResponse(response.clone());
        return response;
      } catch {
        const error = controller.signal.reason || Object.assign(new Error("The school network request failed."), { code: "school_network_error", stage: "generation" });
        rejectResponse(error);
        throw error;
      }
    }
    function restoreFetch() {
      // A handler that returned before starting fetch can still have queued a send.
      if ((!detached || requested) && window.fetch === intercepted) window.fetch = originalFetch;
    }
    view.root.inert = true;
    intercepted[lock] = true;
    window.fetch = intercepted;
    signal.addEventListener("abort", cancel, { once: true });
    const official = Promise.resolve().then(() => {
      verifyPage();
      return view.send({ ...expected, files: [...files] });
    }).then(() => {
      detached = !closed && !requested;
    }).catch(() => {
      officialError = webSendError("The official page could not complete its send flow.");
      rejectResponse(officialError);
    }).finally(() => {
      officialFinished = true;
      if (closed) restoreFetch();
    });
    try {
      await Promise.race([Promise.all([responseReady.then(response => pump(job, response, signal)), official]), interrupted]);
      if (officialError) throw officialError;
    } finally {
      closed = true;
      controller.abort();
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      pageSignal?.removeEventListener("abort", cancel);
      // A suspended Vue handler can look up fetch again after cancellation.
      if (officialFinished) restoreFetch();
      try {
        if (stillOwns()) {
          const messages = view.messages(), last = messages.at(-1);
          if (last?.loading === true && last.onStop === view.stop && messages.at(-2)?.item === view.previous
            && last.item !== view.previous && last.item?.userText === payload.text && last.item?.model === payload.model
            && last.item?.userFile === (files[0] || null)) view.stop();
        }
      } catch { /* A replaced Vue tree is no longer safe to stop. */ }
      view.root.inert = false;
    }
  }
  return { target, send };
})
