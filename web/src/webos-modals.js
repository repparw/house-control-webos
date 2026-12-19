// Modal flows for House Control for webOS: light controls, About/Support info,
// Settings (appearance, Home Assistant setup, floor-plan import confirmation,
// and bundled demo reset).
import { api } from './api.js';
import { ABOUT, SUPPORT_INTRO, SUPPORT_LINKS } from './support.js';
import { createLightControlsPanel } from './webos-light-modal.js';
import { createHASetupForm } from './webos-setup.js';
import { createAppearanceSelector } from './webos-theme.js';
import { el, isBackKey } from './webos-ui.js';

/**
 * @typedef {object} ModalControllerDeps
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
export function qr(value, size) {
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
  const { credentials, icon, button, getLightState, roomName, appVersion, getAppearanceMode, onAppearanceChange, command, toast, rebootHome } = deps;

  /** @type {HTMLElement | null} */
  let modal = null;
  /** @type {Element | null} */
  let lastFocus = null;
  /** @type {{ id: string, sync: (next?: any) => void } | null} */
  let activeLightModal = null;

  function closeModal() {
    activeLightModal = null;
    modal?.remove();
    modal = null;
    /** @type {HTMLElement | null} */ (lastFocus)?.focus();
  }

  /** @param {{ id: string, name: string, room: string }} device */
  function openLightModal(device) {
    if (modal) return;
    lastFocus = document.activeElement;
    modal = el('div', 'modal-backdrop light-modal-backdrop');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', `${getLightState(device.id)?.displayName || device.name} controls`);
    const { panel, sync } = createLightControlsPanel({
      device,
      getState: () => getLightState(device.id),
      roomName: roomName(device.room),
      onAction: command,
      onClose: closeModal,
      createIcon: name => icon(name),
    });
    activeLightModal = { id: device.id, sync };
    modal.append(panel);
    document.body.append(modal);
    const target = panel.querySelector('.light-power:not(:disabled), .light-step:not(:disabled), .light-preset:not(:disabled), .color-swatch:not(:disabled)')
      || panel.querySelector('button:not(:disabled)');
    /** @type {HTMLElement | null} */ (target)?.focus();
  }

  /** @param {'about' | 'support'} kind */
  function openInfo(kind) {
    const from = lastFocus;
    if (modal) closeModal();
    lastFocus = from;
    modal = el('div', 'modal-backdrop');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', kind === 'about' ? 'About' : 'Support');
    const panel = el('section', 'sync-panel info-panel' + (kind === 'support' ? ' wide' : ''));
    const backButton = button('Back', 'ArrowLeft', () => { closeModal(); openSettings(); }, 'back-button');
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
    modal.append(panel);
    document.body.append(modal);
    backButton.focus();
  }

  /** @param {boolean} enabled */
  async function switchDemo(enabled) {
    await credentials.clear();
    await api('/api/demo', { enabled });
    await rebootHome();
  }

  async function openSettings() {
    lastFocus = document.activeElement;
    modal = el('div', 'modal-backdrop');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'House Control settings');
    const panel = el('section', 'sync-panel');
    const message = el('p', 'sync-note');
    message.setAttribute('role', 'status');
    const haStatus = await api('/api/webos/ha/status');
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
    const connections = modal;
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
        if (modal === connections) confirmImport(plan, preview.plan.name);
      } catch (error) {
        message.textContent = error.message;
      } finally {
        file.disabled = false;
        if (modal === connections && panel.isConnected) file.focus();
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
        connections.replaceChildren(panel);
        connections.setAttribute('aria-label', 'House Control settings');
        connections.removeAttribute('aria-describedby');
        file.focus();
      }

      const cancel = button('Cancel', 'ArrowLeft', returnToConnections, 'secondary');
      const replace = button('Replace floor plan', 'Check', async () => {
        if (submitting || modal !== connections || !confirmation.isConnected) return;
        submitting = true;
        cancel.disabled = replace.disabled = true;
        confirmation.focus();
        try {
          await api('/api/import', { plan: payload, confirm: true });
        } catch (error) {
          message.textContent = error.message;
          if (modal === connections) returnToConnections();
          return;
        }
        await rebootHome();
      }, 'primary');

      confirmation.onkeydown = event => {
        const isBack = isBackKey(event);
        if (!isBack && event.key !== 'Tab') return;
        event.preventDefault();
        event.stopPropagation();
        if (submitting) return;
        if (isBack) returnToConnections();
        else (document.activeElement === cancel ? replace : cancel).focus();
      };
      actions.append(cancel, replace);
      confirmation.append(el('h2', '', 'Replace floor plan'), description, actions);
      connections.setAttribute('aria-label', 'Replace floor plan');
      connections.setAttribute('aria-describedby', description.id);
      connections.replaceChildren(confirmation);
      cancel.focus();
    }

    panel.append(
      el('p', 'sync-note', 'Import floor plan JSON'), file, message,
      button('Back to home', 'ArrowLeft', closeModal, 'secondary'),
      button('Reset bundled demo', 'RefreshCw', () => switchDemo(true).catch(error => { message.textContent = error.message; }), 'secondary'),
      button('About', 'Info', () => openInfo('about'), 'secondary'),
      button('Support', 'HandHeart', () => openInfo('support'), 'secondary'),
    );
    modal.append(panel);
    document.body.append(modal);
    /** @type {HTMLElement | null} */ (panel.querySelector('button'))?.focus();
  }

  return {
    get modal() { return modal; },
    syncActiveLight(lights) { if (activeLightModal) activeLightModal.sync(lights[activeLightModal.id]); },
    closeModal,
    openLightModal,
    openInfo,
    openSettings,
  };
}
