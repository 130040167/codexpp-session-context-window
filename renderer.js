codexPlus.extension({ inject: { sessionContext: { required: false }, 'codexpp.usage': { required: false } }, apply(ctx) {
  const api = ctx.get('sessionContext');
  if (!api) return;
  const zh = () => (ctx.locale.current || document.documentElement.lang || 'en').startsWith('zh');
  const t = (cn, en) => zh() ? cn : en;
  const format = (value) => new Intl.NumberFormat(zh() ? 'zh-CN' : 'en-US').format(value);
  const compact = (value) => {
    if (value < 1000) return String(value);
    const fraction = String(value % 1000).padStart(3, '0').replace(/0+$/, '');
    return `${Math.trunc(value / 1000)}${fraction ? `.${fraction}` : ''}K`;
  };
  const parseWindow = (text) => {
    const match = /^(\d+)(?:\.(\d+))?\s*([km])?$/i.exec(text.trim());
    if (!match) return null;
    const places = match[3]?.toLowerCase() === 'm' ? 6 : match[3] ? 3 : 0;
    const fraction = (match[2] ?? '').replace(/0+$/, '');
    if (fraction.length > places) return null;
    const value = Number(match[1]) * 10 ** places + Number(fraction.padEnd(places, '0'));
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  };
  const nativeAction = '[data-cx-context-target="native"]';
  const native = `[data-codex-composer-root] span:is([role="img"],${nativeAction}):is([aria-label^="上下文用量"],[aria-label^="Context usage"],[aria-label^="Context window"],[aria-label^="Context used"])`;
  const statuslineSelector = '#codex-plus-usage-statusline';
  const status = `${statuslineSelector} [data-usage="context"]`;
  const statusAction = '[data-cx-context-target="status"]';
  const targets = `${nativeAction},${statusAction}`;
  const isPickerSelection = (target) => target.closest?.('[role="menuitemradio"]')
    && document.querySelector('[data-model-picker-view]');
  let panel = null;
  let anchor = null;
  let updatePanel = null;
  let observedStatusline = null;
  const make = (tag, name = '', text) => {
    const node = document.createElement(tag);
    node.dataset.codexPlusExt = 'session-context-window';
    node.className = name;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const close = () => {
    if (!panel) return;
    panel.remove(); panel = null; updatePanel = null;
    if (anchor?.isConnected) anchor.focus({ preventScroll: true });
    anchor = null;
  };
  const open = (button) => {
    let selected = api.read();
    if (!selected) return;
    close(); anchor = button;
    const dialog = panel = make('dialog', 'cx-context-panel');
    dialog.id = 'cx-context-panel'; dialog.setAttribute('aria-labelledby', 'cx-context-heading');
    const form = make('form', 'cx-context-form');
    const header = make('div', 'cx-context-head');
    const heading = make('h2', '', t('上下文窗口', 'Context window')); heading.id = 'cx-context-heading';
    const reset = make('button', 'cx-context-reset'); reset.type = 'button';
    reset.title = t('恢复默认', 'Reset to default'); reset.setAttribute('aria-label', reset.title);
    reset.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 1 2.6 6.4M3 6v6h6"/></svg>';
    header.append(heading, reset);
    const input = make('input', 'cx-context-input min-w-0 border text-default outline-none placeholder:text-tertiary aria-invalid:border-text-danger aria-invalid:ring-2 aria-invalid:ring-text-danger/20 disabled:cursor-not-allowed disabled:text-secondary w-full h-9 rounded-md bg-primary-soft px-2.5 text-sm focus:border-ring disabled:bg-text/5 border-primary-outline');
    input.id = 'cx-context-window'; input.type = 'text'; input.spellcheck = false; input.autocomplete = 'off';
    input.setAttribute('aria-label', t('上下文窗口大小（tokens）', 'Context window size (tokens)'));
    input.setAttribute('aria-describedby', 'cx-context-default cx-context-error');
    const defaults = make('div', 'cx-context-default'); defaults.id = 'cx-context-default';
    const defaultValue = make('span');
    const scope = make('span', '', t('仅对本会话中的此模型生效', 'This chat and model only'));
    scope.id = 'cx-context-scope';
    defaults.append(defaultValue, ' · ', scope);
    const error = make('div', 'cx-context-error'); error.setAttribute('role', 'alert'); error.hidden = true;
    error.id = 'cx-context-error';
    const footer = make('div', 'cx-context-footer');
    const buttonStyle = 'no-drag cursor-interaction disabled:cursor-default focus:outline-hidden disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-ring whitespace-nowrap border rounded-button-action border-default px-4 py-1.5 text-base leading-[18px]';
    const dismiss = make('button', `${buttonStyle} bg-primary-soft-alpha hover:bg-primary-ghost-hover`, t('关闭', 'Close')); dismiss.type = 'button'; dismiss.onclick = close;
    const save = make('button', `${buttonStyle} bg-primary-solid not-disabled:hover:bg-text/80 text-primary-solid`); save.type = 'submit'; footer.append(dismiss, save);
    let verified = false;
    let draft = 'initial';
    const sync = (busy) => {
      input.disabled = !selected.threadId || busy;
      save.disabled = input.disabled || !verified;
      save.textContent = busy ? t('应用中…', 'Applying…') : t('应用', 'Apply');
      reset.disabled = save.disabled;
    };
    const showError = (reason) => {
      error.textContent = String(reason?.message || reason);
      error.hidden = false;
    };
    const updateSelection = (latest) => {
      if (!latest || latest.threadId !== selected.threadId || latest.model !== selected.model) { close(); return; }
      selected = latest;
      if (draft !== 'custom') {
        const value = compact(draft === 'default' ? latest.defaultWindow : latest.config.model_context_window);
        if (input.value !== value) {
          input.value = value;
          if (document.activeElement === input) input.select();
        }
      }
      const defaultWindow = compact(latest.defaultWindow);
      if (input.placeholder !== defaultWindow) input.placeholder = defaultWindow;
      const text = t(`默认 ${defaultWindow}`, `Default ${defaultWindow}`);
      if (defaultValue.textContent !== text) {
        defaultValue.textContent = text;
        defaultValue.title = `${format(latest.defaultWindow)} tokens`;
      }
    };
    const apply = async (value) => {
      sync(true); error.hidden = true;
      try {
        const result = await api.set(selected.threadId, selected.model, value);
        if (result?.status === 'deferred') ctx.toast(t('已保存，下次发送前应用。', 'Saved. Applies before the next message.'));
        if (panel !== dialog) return;
        draft = 'initial';
        updateSelection(api.read());
        if (panel !== dialog) return;
        sync(false);
        input.focus();
        input.select();
      }
      catch (reason) { if (panel === dialog) { showError(reason); sync(false); } }
    };
    input.oninput = () => {
      draft = 'custom';
      input.removeAttribute('aria-invalid');
      if (verified) error.hidden = true;
    };
    reset.onclick = () => {
      draft = 'default';
      updateSelection(selected);
      input.removeAttribute('aria-invalid');
      error.hidden = true;
      input.focus();
      input.select();
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      if (save.disabled) return;
      const value = parseWindow(input.value);
      if (value !== null) { void apply(draft === 'default' || value === selected.defaultWindow ? null : value); return; }
      input.setAttribute('aria-invalid', 'true');
      showError(t('请输入正整数 token 数，或使用 K、M，例如 400K 或 1.2M。', 'Enter a positive token count, or use K or M (for example, 400K or 1.2M).'));
      input.focus();
    };
    updateSelection(selected);
    sync(false);
    form.append(header, make('div', 'cx-context-model', selected.label), input, defaults, error, footer);
    dialog.append(form); document.body.append(dialog); dialog.showModal();
    if (input.disabled) dismiss.focus(); else { input.focus(); input.select(); }
    dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
    dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
    void api.refresh().then((latest) => {
      if (panel !== dialog) return;
      updateSelection(latest);
      if (panel !== dialog) return;
      verified = true;
      updatePanel = updateSelection;
      if (!selected.threadId) defaults.append(t(' · 首条消息发出后可修改', ' · Editable after the first message'));
      sync(false);
    }).catch((reason) => {
      if (panel !== dialog) return;
      defaultValue.textContent = t('未能读取默认窗口', 'Default window unavailable');
      showError(reason);
    });
  };
  const restoreNative = (ring) => {
    ring.removeAttribute('data-cx-context-target');
    ring.setAttribute('role', 'img');
    ring.removeAttribute('tabindex');
    ring.removeAttribute('aria-haspopup');
  };
  const paint = () => {
    const current = api.read();
    for (const ring of document.querySelectorAll(nativeAction)) {
      if (!current || !ring.matches(native)) restoreNative(ring);
    }
    if (current) for (const ring of document.querySelectorAll(native)) {
      if (!ring.getClientRects().length) continue;
      // Keep Codex's own trigger, SVG and tooltip handlers on the same node.
      if (!ring.matches(nativeAction)) {
        ring.dataset.cxContextTarget = 'native';
        ring.tabIndex = 0;
        ring.setAttribute('aria-haspopup', 'dialog');
      }
      if (ring.getAttribute('role') !== 'button') ring.setAttribute('role', 'button');
    }
    // The shared scan skips extension DOM. The statusline updates its title when usage changes.
    const statusline = current ? document.querySelector(statuslineSelector) : null;
    if (statusline !== observedStatusline) {
      usageObserver.disconnect();
      observedStatusline = statusline;
      if (statusline) usageObserver.observe(statusline, { attributes: true, attributeFilter: ['title'] });
    }
    // The configured window can change before a turn reports usage under the new window.
    const usage = current?.threadId ? ctx.get('codexpp.usage')?.cached(current.threadId) : null;
    const observed = usage?.modelContextWindow;
    const percent = usage?.context == null ? null : Math.round(usage.context);
    for (const button of document.querySelectorAll(statusAction)) {
      if (!current || !button.previousElementSibling?.matches(status)) button.remove();
    }
    if (current) for (const target of document.querySelectorAll(status)) {
      let button = target.nextElementSibling?.matches(statusAction) ? target.nextElementSibling : null;
      if (!button && !target.getClientRects().length) continue;
      if (!button) {
        button = make('button', 'cx-context-target'); button.type = 'button';
        button.dataset.cxContextTarget = 'status';
        button.setAttribute('aria-haspopup', 'dialog');
        const ring = make('span', 'cx-context-ring'); ring.setAttribute('aria-hidden', 'true'); button.append(ring);
        button.append(make('span', 'cx-context-value'));
        target.after(button);
      }
      // No title here: inherit the original full tooltip from the status line.
      const text = observed > 0 ? `${percent === null ? '' : `${percent}% · `}${compact(observed)}` : '--';
      const label = `${t('上下文设置', 'Context settings')} · ${text}`;
      if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
      const fill = `${percent ?? 0}%`;
      if (button.style.getPropertyValue('--cx-context-fill') !== fill) button.style.setProperty('--cx-context-fill', fill);
      const value = button.querySelector('.cx-context-value');
      if (value && value.textContent !== text) value.textContent = text;
    }
    if (panel) {
      if (!anchor.isConnected || !anchor.matches(targets)) close();
      else updatePanel?.(current);
    }
  };
  const usageObserver = new MutationObserver(paint);
  ctx.effect(() => {
    const style = make('style'); style.id = 'codex-plus-ext-session-context-window-style';
    style.textContent = `
      ${status}:has(+ ${statusAction}){display:none!important}
      ${nativeAction}{cursor:pointer;border-radius:4px;min-inline-size:20px;min-block-size:20px}
      .cx-context-target{display:inline-flex;align-items:center;justify-content:center;gap:4px;border:0;background:none;color:var(--color-token-text-secondary,var(--codex-plus-muted));min-width:20px;height:20px;padding:0 3px;border-radius:5px;font:inherit;cursor:pointer;white-space:nowrap}
      .cx-context-target[data-cx-context-target="status"]{height:17px;min-width:77px;padding:0 2px;font-variant-numeric:tabular-nums}
      ${nativeAction}:hover,.cx-context-target:hover,.cx-context-reset:hover,.cx-context-cancel:hover{background:var(--color-token-bg-tertiary,var(--codex-plus-bg-hover,rgba(127,127,127,.14)))}
      .cx-context-ring{display:block;flex:0 0 12px;width:12px;height:12px;border-radius:50%;background:conic-gradient(currentColor var(--cx-context-fill),color-mix(in srgb,currentColor 28%,transparent) 0);mask:radial-gradient(transparent 48%,#000 54%)}
      #cx-context-panel{position:fixed;inset:0;margin:auto;box-sizing:border-box;width:min(420px,92vw);height:fit-content;max-height:calc(100vh - 24px);padding:0;border:0;border-radius:var(--radius-3xl,25px);color:var(--color-text,var(--color-token-text-primary));background:color-mix(in oklab,var(--color-surface-elevated-secondary,var(--codex-plus-bg-elevated)) 90%,transparent);box-shadow:0 0 0 .5px var(--color-border,var(--codex-plus-border)),var(--shadow-lg,0 4px 8px -2px #0002);backdrop-filter:blur(24px);font:inherit;overflow:auto}
      .cx-context-panel::backdrop{background:rgba(0,0,0,.20)}
      .cx-context-form{display:grid;gap:8px;padding:20px;font-size:13px}
      .cx-context-head,.cx-context-footer{display:flex;align-items:center;gap:12px;min-width:0}
      .cx-context-head{justify-content:space-between}.cx-context-head h2{margin:0;font-size:20px;line-height:28px;font-weight:600}
      .cx-context-model,.cx-context-default{color:var(--color-text-secondary,var(--codex-plus-muted));margin:0;overflow-wrap:anywhere}
      .cx-context-default{font-size:12px}.cx-context-model{margin-top:4px}
      .cx-context-input{font-variant-numeric:tabular-nums}
      .cx-context-footer{justify-content:flex-end;margin-top:4px;flex-wrap:wrap}
      .cx-context-reset{width:24px;height:24px;display:grid;place-items:center;padding:0;border:0;border-radius:4px;background:none;color:inherit;cursor:pointer}.cx-context-reset svg{width:16px;height:16px}
      ${nativeAction}:focus-visible,.cx-context-reset:focus-visible,.cx-context-target:focus-visible{outline:2px solid var(--color-ring,currentColor);outline-offset:1px}
      .cx-context-reset:disabled{opacity:.4;cursor:default}.cx-context-error{color:var(--color-text-danger,#d63939);overflow-wrap:anywhere}
    `;
    document.head.append(style);
    return () => {
      usageObserver.disconnect();
      close();
      document.querySelectorAll(nativeAction).forEach(restoreNative);
      document.querySelectorAll(statusAction).forEach((button) => button.remove());
      style.remove();
    };
  });
  ctx.listen(document, 'click', (event) => {
    const button = event.target.closest?.(targets);
    if (button) { event.preventDefault(); open(button); }
  }, true);
  let cancelSelectionPaint;
  const afterPickerSelection = () => {
    cancelSelectionPaint?.();
    // The model options can be in a separate portal. Native commit and ring remount
    // are not necessarily in the same frame, so repaint after the picker closes.
    let remaining = 10;
    const renderSelection = () => {
      paint();
      if (--remaining) cancelSelectionPaint = ctx.setTimeout(renderSelection, 100);
    };
    cancelSelectionPaint = ctx.setTimeout(renderSelection, 0);
  };
  ctx.listen(window, 'pointerdown', (event) => {
    if (isPickerSelection(event.target)) afterPickerSelection();
  }, true);
  ctx.listen(window, 'keydown', (event) => {
    if (!panel?.contains(event.target)) {
      if ((event.key === 'Enter' || event.key === ' ') && event.target.matches?.(nativeAction)) {
        event.preventDefault();
        if (event.key === 'Enter' && !event.repeat) open(event.target);
        return;
      }
      if ((event.key === 'Enter' || event.key === ' ') && isPickerSelection(event.target)) afterPickerSelection();
      return;
    }
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); close(); }
  }, true);
  ctx.listen(window, 'keyup', (event) => {
    if (event.key === ' ' && event.target.matches?.(nativeAction)) {
      event.preventDefault();
      open(event.target);
    }
  }, true);
  ctx.listen(window, 'focus', () => { void api.refresh().then(paint).catch((reason) => ctx.fail(reason)); });
  ctx.on('sessionContext/changed', paint);
  ctx.onScan(paint, { phase: 'light' });
  paint();
} });
