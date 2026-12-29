// Modal flows for House Control for webOS: light controls, About/Support info,
// Settings (appearance, Home Assistant setup, floor-plan import confirmation,
// and bundled demo reset).
import { api } from './api.js';
import { ABOUT, SUPPORT_INTRO, SUPPORT_LINKS } from './support.js';
import { createLightControlsPanel } from './webos-light-modal.js';
import { createHASetupForm } from './webos-setup.js';
import { createAppearanceSelector } from './webos-theme.js';
import { el } from './webos-ui.js';

const FOCUSABLE =
  'a[href],area[href],button:not(:disabled),input:not(:disabled):not([type="hidden"]),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])';

/** @param {ParentNode | null | undefined} root */
function focusables(root) {
  if (!root) return [];
  return /** @type {HTMLElement[]} */ ([...root.querySelectorAll(FOCUSABLE)]).filter((node) => {
    if (/** @type {any} */ (node).disabled || node.hidden || node.closest('[hidden],[inert]')) return false;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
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

/** @type {Promise<any> | null} */
let qrModulePromise = null;

function loadQRCode() {
  qrModulePromise ??= import('qrcode').then(mod => mod.default ?? mod).catch(error => {
    qrModulePromise = null;
    throw error;
  });
  return qrModulePromise;
}

/** @param {string} value @param {number} size */
function qr(value, size) {
  const c = el('canvas', 'info-qr');
  c.setAttribute('aria-hidden', 'true');
  loadQRCode()
    .then(QRCode => {
      if (!c.isConnected) return;
      return QRCode.toCanvas(c, value, { width: size, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#0a0e1a', light: '#ffffff' } });
    })
    .catch(() => c.remove());
  return c;
}

/** @param {ModalControllerDeps} deps */
export function createModalController(deps) {
  const { app, credentials, icon, button, getLightState, roomName, appVersion, getAppearanceMode, onAppearanceChange, command, toast, rebootHome } = deps;

  /** @type {HTMLElement | null} */
  let modal = null;
  /** @type {any} */
  let lastFocus = null;
  /** @type {{ id: string, sync: (next?: any) => void } | null} */
  let activeLightModal = null;
  /** @type {() => boolean} */
  let canDismiss = () => true;
  /** @type {(() => void) | null} */
  let onBack = null;
  let settingsRequest = 0;
  let titleId = 0;

  /** @param {boolean} inert */
  function setAppInert(inert) {
    if (!app) return;
    app.inert = inert;
    if (inert) app.setAttribute('aria-hidden', 'true');
    else app.removeAttribute('aria-hidden');
  }

  /** @param {KeyboardEvent} event */
  function trapTab(event) {
    if (!modal || event.key !== 'Tab') return;
    event.preventDefault();
    const list = focusables(modal);
    if (!list.length) {
      const fallback = /** @type {HTMLElement} */ (modal.firstElementChild || modal);
      if (!fallback.hasAttribute('tabindex')) fallback.tabIndex = -1;
      fallback.focus();
      return;
    }
    const i = list.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    const next = i === -1 ? (event.shiftKey ? list[list.length - 1] : list[0]) : list[(i + (event.shiftKey ? -1 : 1) + list.length) % list.length];
    next.focus();
  }

  /**
   * @param {HTMLElement} panel
   * @param {{
   *   backdropClass?: string,
   *   describedBy?: string,
   *   initialFocus?: HTMLElement | null,
   *   trigger?: Element | null,
   *   canDismiss?: () => boolean,
   *   onBack?: (() => void) | null,
   * }} [options]
   */
  function showModal(panel, { backdropClass = '', describedBy = '', initialFocus = null, trigger, canDismiss: guard, onBack: backHandler } = {}) {
    if (!modal) {
      const active = trigger !== undefined ? trigger : document.activeElement;
      lastFocus = active && app?.contains(active) ? active : null;
      modal = el('div', 'modal-backdrop');
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      setAppInert(true);
      document.body.append(modal);
      document.addEventListener('keydown', trapTab, true);
    }
    modal.className = backdropClass ? `modal-backdrop ${backdropClass}` : 'modal-backdrop';
    canDismiss = guard || (() => true);
    onBack = backHandler || null;
    modal.replaceChildren(panel);

    const heading = panel.querySelector('h1,h2,h3');
    if (heading) {
      if (!heading.id) heading.id = `webos-modal-title-${++titleId}`;
      modal.setAttribute('aria-labelledby', heading.id);
    } else {
      modal.removeAttribute('aria-labelledby');
    }
    if (describedBy) modal.setAttribute('aria-describedby', describedBy);
    else modal.removeAttribute('aria-describedby');

    const target = (initialFocus && !/** @type {any} */ (initialFocus).disabled && !initialFocus.hidden)
      ? initialFocus
      : focusables(modal)[0] || panel;
    if (target === panel && !panel.hasAttribute('tabindex')) panel.tabIndex = -1;
    target.focus();
    return modal;
  }

  function closeModal() {
    if (!modal) return;
    const container = modal;
    const trigger = lastFocus;
    modal = lastFocus = activeLightModal = onBack = null;
    canDismiss = () => true;
    document.removeEventListener('keydown', trapTab, true);
    container.remove();
    setAppInert(false);
    const restore = trigger && trigger.isConnected && app?.contains(trigger) && !trigger.disabled && !trigger.hidden
      ? trigger
      : focusables(app)[0];
    restore?.focus();
  }

  function handleBack() {
    if (!modal) return false;
    if (!canDismiss()) return true;
    if (onBack) onBack();
    else closeModal();
    return true;
  }

  /** @param {{ id: string, name: string, room: string }} device */
  function openLightModal(device) {
    if (modal) return;
    const { panel, sync } = createLightControlsPanel({
      device,
      getState: () => getLightState(device.id),
      roomName: roomName(device.room),
      onAction: command,
      onClose: closeModal,
      createIcon: name => icon(name),
    });
    activeLightModal = { id: device.id, sync };
    showModal(panel, {
      backdropClass: 'light-modal-backdrop',
      initialFocus: /** @type {HTMLElement | null} */ (
        panel.querySelector('.light-power:not(:disabled), .light-step:not(:disabled), .light-preset:not(:disabled), .color-swatch:not(:disabled)')
        || panel.querySelector('button:not(:disabled)')
      ),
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
    showModal(panel, { initialFocus: backButton });
  }

  /**
   * @param {{
   *   panel: HTMLElement,
   *   message: HTMLElement,
   *   isActive: () => boolean,
   *   title: string,
   *   description: string,
   *   descriptionId?: string,
   *   confirmLabel: string,
   *   confirmIcon: string,
   *   returnFocus: HTMLElement,
   *   onConfirm: () => Promise<void>,
   * }} options
   */
  function confirmAction({ panel, message, isActive, title, description: descriptionText, descriptionId = 'webos-confirm-description', confirmLabel, confirmIcon, returnFocus, onConfirm }) {
    if (!isActive()) return;
    const confirmation = el('section', 'sync-panel');
    confirmation.tabIndex = -1;
    const description = el('p', 'sync-description', descriptionText);
    description.id = descriptionId;
    description.style.overflowWrap = 'anywhere';
    confirmation.style.maxHeight = '90vh';
    confirmation.style.overflow = 'auto';
    const actions = el('div', 'import-row');
    let submitting = false;

    function returnToConnections() {
      if (!isActive()) return;
      showModal(panel, { initialFocus: returnFocus });
    }

    const cancel = button('Cancel', 'ArrowLeft', returnToConnections, 'secondary');
    const confirmButton = button(confirmLabel, confirmIcon, async () => {
      if (submitting || !isActive() || !confirmation.isConnected) return;
      submitting = true;
      cancel.disabled = confirmButton.disabled = true;
      confirmation.focus();
      message.textContent = '';
      try {
        await onConfirm();
      } catch (error) {
        submitting = false;
        cancel.disabled = confirmButton.disabled = false;
        returnToConnections();
        requestAnimationFrame(() => {
          if (isActive() && message.isConnected) message.textContent = error.message;
        });
      }
    }, 'primary');

    actions.append(cancel, confirmButton);
    confirmation.append(el('h2', '', title), description, actions);
    showModal(confirmation, {
      describedBy: description.id,
      initialFocus: cancel,
      canDismiss: () => !submitting,
      onBack: returnToConnections,
    });
  }

  /**
   * @param {{
   *   panel: HTMLElement,
   *   message: HTMLElement,
   *   isActive: () => boolean,
   * }} options
   */
  function createFloorPlanInput({ panel, message, isActive }) {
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
        confirmAction({
          panel,
          message,
          isActive,
          title: 'Replace floor plan',
          description: `“${preview.plan.name}” will replace the floor plan on this TV, including device links and scenes.`,
          descriptionId: 'webos-import-description',
          confirmLabel: 'Replace floor plan',
          confirmIcon: 'Check',
          returnFocus: file,
          async onConfirm() {
            await api('/api/import', { plan, confirm: true });
            await rebootHome();
          },
        });
      } catch (error) {
        message.textContent = error.message;
      } finally {
        file.disabled = false;
        if (isActive() && panel.isConnected) file.focus();
      }
    };
    return file;
  }

  async function openSettings() {
    const requestId = ++settingsRequest;
    const trigger = modal ? undefined : document.activeElement;
    const panel = el('section', 'sync-panel');
    const message = el('p', 'sync-note');
    message.setAttribute('role', 'status');
    message.setAttribute('aria-live', 'polite');
    message.setAttribute('aria-atomic', 'true');
    const haStatus = await api('/api/webos/ha/status');
    if (requestId !== settingsRequest) return;
    panel.append(el('h2', '', 'House Control for webOS'), el('p', 'sync-description', 'Import your floor plan and connect directly to Home Assistant on your local network.'));
    const version = appVersion();
    if (version) panel.append(el('p', 'sync-note app-version', `Version ${version}`));
    panel.append(el('p', 'sync-note', 'Appearance'), createAppearanceSelector({ mode: getAppearanceMode(), onChange: onAppearanceChange }).element);
    /** @type {HTMLElement | null} */
    let connections = null;
    const isActive = () => modal !== null && modal === connections;
    const context = { panel, message, isActive };

    if (haStatus.connected || haStatus.reconnecting) {
      panel.append(el('p', 'sync-state', haStatus.connected ? 'Home Assistant connected · ' + haStatus.url : 'Home Assistant offline · reconnecting automatically'));
      const disconnectButton = button('Disconnect Home Assistant', 'Power', () => {
        confirmAction({
          ...context,
          title: 'Disconnect Home Assistant',
          description: 'This TV will forget your Home Assistant credentials and keep your floor plan.',
          confirmLabel: 'Disconnect Home Assistant',
          confirmIcon: 'Power',
          returnFocus: disconnectButton,
          async onConfirm() {
            await api('/api/webos/ha/disconnect', {});
            await credentials.clear();
            await rebootHome();
          },
        });
      }, 'secondary');
      panel.append(disconnectButton);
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
          toast(persisted ? 'Connected. Credentials saved securely.' : 'Connected for this session. This TV couldn’t save your credentials.');
        },
      }));
    }

    const resetButton = button('Reset bundled demo', 'RefreshCw', () => {
      confirmAction({
        ...context,
        title: 'Reset bundled demo',
        description: 'Returning to the demo disconnects this TV from Home Assistant. It clears the saved floor plan, cached device states and credentials.',
        confirmLabel: 'Reset bundled demo',
        confirmIcon: 'RefreshCw',
        returnFocus: resetButton,
        async onConfirm() {
          await credentials.clear();
          await api('/api/demo');
          await rebootHome();
        },
      });
    }, 'secondary');

    panel.append(
      el('p', 'sync-note', 'Import floor plan JSON'), createFloorPlanInput(context), message,
      button('Back to home', 'ArrowLeft', closeModal, 'secondary'),
      resetButton,
      button('About', 'Info', () => openInfo('about'), 'secondary'),
      button('Support', 'HandHeart', () => openInfo('support'), 'secondary'),
    );
    connections = showModal(panel, { trigger, initialFocus: /** @type {HTMLElement | null} */ (panel.querySelector('button')) });
  }

  return {
    get modal() { return modal; },
    syncActiveLight(lights) { if (activeLightModal) activeLightModal.sync(lights[activeLightModal.id]); },
    closeModal,
    handleBack,
    openLightModal,
    openSettings,
  };
}
