// Modal flows for House Control for webOS: light controls, About/Support info,
// Settings (appearance, Home Assistant setup, floor-plan import confirmation,
// and bundled demo reset).
import QRCode from 'qrcode';
import { api } from './api.js';
import { ABOUT, SUPPORT_INTRO, SUPPORT_LINKS } from './support.js';
import { createLightControlsPanel } from './webos-light-modal.js';
import { createHASetupForm } from './webos-setup.js';
import { createAppearanceSelector } from './webos-theme.js';
import { el, getFocusableElements } from './webos-ui.js';

/**
 * Minimal modal host: marks #app inert, traps Tab/Shift+Tab inside the dialog,
 * wires ARIA dialog attributes, supports in-place panel swaps, and restores focus.
 *
 * @param {{ app: HTMLElement | null, document?: Document }} options
 */
export function createModalHost({ app, document: doc = globalThis.document }) {
  /** @type {HTMLElement | null} */
  let backdrop = null;
  /** @type {HTMLElement | null} */
  let activePanel = null;
  /** @type {any} */
  let savedTrigger = null;
  /** @type {() => boolean} */
  let canDismiss = () => true;
  /** @type {(() => void) | null} */
  let onBack = null;
  /** @type {(() => void) | null} */
  let onClose = null;
  let titleId = 0;

  /** @param {boolean} inert */
  function setAppInert(inert) {
    if (!app) return;
    app.inert = inert;
    if (inert) app.setAttribute('aria-hidden', 'true');
    else app.removeAttribute('aria-hidden');
  }

  /** @param {KeyboardEvent} event */
  function onKeyDown(event) {
    if (!backdrop || event.key !== 'Tab') return;
    event.preventDefault();
    const list = getFocusableElements(backdrop, doc);
    if (!list.length) {
      const fallback = activePanel || backdrop;
      if (fallback.getAttribute?.('tabindex') === null) fallback.tabIndex = -1;
      fallback.focus();
      return;
    }
    const index = list.indexOf(/** @type {HTMLElement} */ (doc.activeElement));
    const next = index === -1
      ? (event.shiftKey ? list[list.length - 1] : list[0])
      : list[(index + (event.shiftKey ? -1 : 1) + list.length) % list.length];
    next.focus();
  }

  /**
   * @param {{
   *   panel: HTMLElement,
   *   backdropClass?: string,
   *   describedBy?: string,
   *   initialFocus?: HTMLElement | (() => HTMLElement | null) | null,
   *   trigger?: Element | null,
   *   canDismiss?: () => boolean,
   *   onBack?: () => void,
   *   onClose?: () => void,
   * }} options
   */
  function open({ panel, backdropClass = '', describedBy = '', initialFocus = null, trigger, canDismiss: guard, onBack: backHandler, onClose: closeHandler }) {
    if (!backdrop) {
      const active = trigger !== undefined ? trigger : doc.activeElement;
      savedTrigger = active && app?.contains(active) ? active : null;
      backdrop = doc.createElement('div');
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      setAppInert(true);
      doc.body.append(backdrop);
      doc.addEventListener('keydown', onKeyDown, true);
    } else {
      const prevClose = onClose;
      onClose = null;
      prevClose?.();
    }

    backdrop.className = backdropClass ? `modal-backdrop ${backdropClass}` : 'modal-backdrop';
    activePanel = panel;
    canDismiss = guard || (() => true);
    onBack = backHandler || null;
    onClose = closeHandler || null;
    backdrop.replaceChildren(panel);

    const heading = panel.querySelector('h1,h2,h3');
    if (heading) {
      if (!heading.id) heading.id = `webos-modal-title-${++titleId}`;
      backdrop.setAttribute('aria-labelledby', heading.id);
    } else {
      backdrop.removeAttribute('aria-labelledby');
    }
    if (describedBy) backdrop.setAttribute('aria-describedby', describedBy);
    else backdrop.removeAttribute('aria-describedby');

    const requested = typeof initialFocus === 'function' ? initialFocus() : initialFocus;
    const focusTarget = (requested && !/** @type {any} */ (requested).disabled && !requested.hidden)
      ? requested
      : getFocusableElements(backdrop, doc)[0] || panel;
    if (focusTarget === panel && panel.getAttribute?.('tabindex') === null) panel.tabIndex = -1;
    focusTarget.focus();
    return backdrop;
  }

  function close() {
    if (!backdrop) return;
    const container = backdrop;
    const trigger = savedTrigger;
    const closeHook = onClose;
    backdrop = activePanel = savedTrigger = onBack = onClose = null;
    canDismiss = () => true;
    doc.removeEventListener('keydown', onKeyDown, true);
    container.remove();
    closeHook?.();
    setAppInert(false);
    const restore = trigger && trigger.isConnected && app?.contains(trigger) && !trigger.disabled && !trigger.hidden
      ? trigger
      : getFocusableElements(app, doc)[0];
    restore?.focus();
  }

  function handleBack() {
    if (!backdrop) return false;
    if (!canDismiss()) return true;
    if (onBack) onBack();
    else close();
    return true;
  }

  return {
    get container() { return backdrop; },
    isOpen: () => Boolean(backdrop),
    open,
    close,
    handleBack,
  };
}

/**
 * @typedef {object} ModalControllerDeps
 * @property {HTMLElement | null} app
 * @property {{ save: (input: any) => Promise<any>, clear: () => Promise<any> }} credentials
 * @property {(name: string, size?: number) => any} icon
 * @property {(label: string, name: string | null, action: () => void, cls?: string) => HTMLButtonElement} button
 * @property {(id: string) => any} getLightState
 * @property {(id: string) => string} roomName
 * @property {() => string} appVersion
 * @property {() => import('./webos-theme.js').AppearanceMode} getAppearanceMode
 * @property {(mode: import('./webos-theme.js').AppearanceMode) => void} onAppearanceChange
 * @property {(action: any) => Promise<void> | void} command
 * @property {(message: string) => void} toast
 * @property {() => Promise<void>} rebootHome
 */

/** @param {string} value @param {number} size */
export function qr(value, size) {
  const c = el('canvas', 'info-qr');
  c.setAttribute('aria-hidden', 'true');
  QRCode.toCanvas(c, value, { width: size, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#0a0e1a', light: '#ffffff' } }).catch(() => c.remove());
  return c;
}

/** @param {ModalControllerDeps} deps */
export function createModalController(deps) {
  const { app, credentials, icon, button, getLightState, roomName, appVersion, getAppearanceMode, onAppearanceChange, command, toast, rebootHome } = deps;
  const host = createModalHost({ app, document });

  /** @type {{ id: string, sync: (next?: any) => void } | null} */
  let activeLightModal = null;
  let settingsRequest = 0;

  function closeModal() {
    host.close();
  }

  /** @param {{ id: string, name: string, room: string }} device */
  function openLightModal(device) {
    if (host.isOpen()) return;
    const { panel, sync } = createLightControlsPanel({
      device,
      getState: () => getLightState(device.id),
      roomName: roomName(device.room),
      onAction: command,
      onClose: closeModal,
      createIcon: name => icon(name),
    });
    activeLightModal = { id: device.id, sync };
    host.open({
      panel,
      backdropClass: 'light-modal-backdrop',
      initialFocus: () => /** @type {HTMLElement | null} */ (
        panel.querySelector('.light-power:not(:disabled), .light-step:not(:disabled), .light-preset:not(:disabled), .color-swatch:not(:disabled)')
        || panel.querySelector('button:not(:disabled)')
      ),
      onClose: () => { activeLightModal = null; },
    });
  }

  /** @param {'about' | 'support'} kind */
  function openInfo(kind) {
    const panel = el('section', 'sync-panel info-panel' + (kind === 'support' ? ' wide' : ''));
    const backButton = button('Back', 'ArrowLeft', () => { openSettings(); }, 'back-button');
    panel.append(backButton);
    if (kind === 'about') {
      const version = appVersion();
      panel.append(el('h2', '', ABOUT.app), el('p', 'sync-description', (version ? 'Version ' + version + ' · ' : '') + ABOUT.author + ' · ' + ABOUT.upstream));
      const links = el('ul', 'about-links');
      for (const l of ABOUT.links) {
        const li = el('li');
        li.append(el('span', '', l.label), el('span', 'about-link', l.url.replace(/^https:\/\//, '')));
        links.append(li);
      }
      const source = el('div', 'sync-content');
      const text = el('div');
      text.append(el('h3', '', 'Source code'), el('span', 'about-link', ABOUT.source.replace(/^https:\/\//, '')), el('p', 'sync-note', 'Scan to open the project on your phone.'));
      source.append(qr(ABOUT.source, 220), text);
      panel.append(links, source);
    } else {
      panel.append(el('h2', '', 'Support House Control for webOS'), el('p', 'sync-description', SUPPORT_INTRO));
      const grid = el('div', 'donations');
      for (const d of SUPPORT_LINKS) {
        const card = el('section', 'donation');
        card.tabIndex = 0;
        card.setAttribute('aria-label', `${d.title}: ${d.detail}. ${d.url}`);
        card.append(el('h3', '', d.title), el('p', 'donation-network', d.detail), qr(d.url, 220), el('code', 'donation-address', d.url.replace(/^https:\/\//, '')));
        grid.append(card);
      }
      panel.append(grid);
    }
    host.open({ panel, initialFocus: backButton });
  }

  /** @param {boolean} enabled */
  async function switchDemo(enabled) {
    await credentials.clear();
    await api('/api/demo', { enabled });
    await rebootHome();
  }

  async function openSettings() {
    const requestId = ++settingsRequest;
    const trigger = host.isOpen() ? undefined : document.activeElement;
    const panel = el('section', 'sync-panel');
    const message = el('p', 'sync-note');
    message.setAttribute('role', 'status');
    const haStatus = await api('/api/webos/ha/status');
    if (requestId !== settingsRequest) return;
    panel.append(
      el('h2', '', 'House Control for webOS'),
      el('p', 'sync-description', 'Import your floor plan and connect directly to Home Assistant on your local network.'),
    );
    const version = appVersion();
    if (version) panel.append(el('p', 'sync-note app-version', `Version ${version}`));
    const appearance = createAppearanceSelector({ mode: getAppearanceMode(), onChange: onAppearanceChange });
    panel.append(el('p', 'sync-note', 'Appearance'), appearance.element);
    if (haStatus.connected || haStatus.reconnecting) {
      panel.append(el('p', 'sync-state', haStatus.connected ? 'Home Assistant connected · ' + haStatus.url : 'Home Assistant offline · reconnecting automatically'));
      panel.append(button('Disconnect Home Assistant', 'Power', async () => {
        try { await api('/api/webos/ha/disconnect', {}); await credentials.clear(); await rebootHome(); }
        catch (error) { message.textContent = error.message; }
      }, 'secondary'));
    } else {
      panel.append(createHASetupForm({
        async connect(input) {
          const connection = await api('/api/webos/ha/connect', input);
          if (!connection.connected) throw new Error('Return to the app to complete setup.');
          try { await credentials.save(input); return { persisted: true }; }
          catch { return { persisted: false }; }
        },
        async onConnected({ persisted }) {
          await rebootHome();
          toast(persisted ? 'Connected. Credentials saved securely.' : 'Connected for this session. Protected storage unavailable.');
        },
      }));
    }
    /** @type {HTMLElement | null} */
    let connections = null;
    const file = el('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.setAttribute('aria-label', 'Import floor plan JSON');
    file.onchange = async () => {
      const selected = file.files?.[0];
      if (!selected || file.disabled) return;
      file.value = '';
      file.disabled = true;
      message.textContent = '';
      try {
        if (selected.size > 512 * 1024) throw new Error('Floor plan must be 512 KiB or less.');
        const payload = JSON.parse(await selected.text());
        const plan = payload?.plan ?? payload;
        const preview = await api('/api/webos/plan/preview', { plan });
        if (host.container === connections) confirmImport(plan, preview.plan.name);
      } catch (error) {
        message.textContent = error.message;
      } finally {
        file.disabled = false;
        if (host.container === connections && panel.isConnected) file.focus();
      }
    };

    /** @param {import('./webos.js').RawPlan} payload @param {string} name */
    function confirmImport(payload, name) {
      const confirmation = el('section', 'sync-panel');
      confirmation.tabIndex = -1;
      const description = el('p', 'sync-description', `Replace the current floor plan with “${name}”?`);
      description.id = 'webos-import-description';
      description.style.overflowWrap = 'anywhere';
      confirmation.style.maxHeight = '90vh';
      confirmation.style.overflow = 'auto';
      const actions = el('div', 'import-row');
      let submitting = false;

      function returnToConnections() {
        if (host.container !== connections) return;
        host.open({ panel, initialFocus: file });
      }

      const cancel = button('Cancel', 'ArrowLeft', returnToConnections, 'secondary');
      const replace = button('Replace floor plan', 'Check', async () => {
        if (submitting || host.container !== connections || !confirmation.isConnected) return;
        submitting = true;
        cancel.disabled = replace.disabled = true;
        confirmation.focus();
        try {
          await api('/api/import', { plan: payload, confirm: true });
        } catch (error) {
          submitting = false;
          cancel.disabled = replace.disabled = false;
          message.textContent = error.message;
          if (host.container === connections) returnToConnections();
          return;
        }
        await rebootHome();
      }, 'primary');

      actions.append(cancel, replace);
      confirmation.append(el('h2', '', 'Replace floor plan'), description, actions);
      host.open({
        panel: confirmation,
        describedBy: description.id,
        initialFocus: cancel,
        canDismiss: () => !submitting,
        onBack: returnToConnections,
      });
    }

    panel.append(
      el('p', 'sync-note', 'Import floor plan JSON'), file, message,
      button('Back to home', 'ArrowLeft', closeModal, 'secondary'),
      button('Reset bundled demo', 'RefreshCw', () => switchDemo(true).catch(error => { message.textContent = error.message; }), 'secondary'),
      button('About', 'Info', () => openInfo('about'), 'secondary'),
      button('Support', 'HandHeart', () => openInfo('support'), 'secondary'),
    );
    connections = host.open({
      panel,
      trigger,
      initialFocus: () => /** @type {HTMLElement | null} */ (panel.querySelector('button')),
    });
  }

  return {
    get modal() { return host.container; },
    syncActiveLight(lights) { if (activeLightModal) activeLightModal.sync(lights[activeLightModal.id]); },
    closeModal,
    handleBack: () => host.handleBack(),
    openLightModal,
    openInfo,
    openSettings,
  };
}
