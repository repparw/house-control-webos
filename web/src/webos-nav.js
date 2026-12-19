// D-pad spatial navigation, Back-key handling, and 3D orbit key routing
// for House Control for webOS.
import { shouldIgnoreDeviceRepeat } from './webos-light-modal.js';
import { isBackKey } from './webos-ui.js';

/**
 * Step and clamp a 3D camera zoom factor to two decimal places.
 *
 * @param {number} current
 * @param {number} delta
 * @param {readonly number[]} range
 * @returns {number}
 */
export function stepZoom(current, delta, [min, max]) {
  return Math.round(Math.min(max, Math.max(min, current + delta)) * 100) / 100;
}

/**
 * @typedef {object} NavigationState
 * @property {HTMLElement} app
 * @property {Map<string, HTMLButtonElement>} sceneNodes
 * @property {HTMLElement | null} modal
 * @property {string} room
 * @property {string} deviceKind
 * @property {boolean} orbiting
 * @property {{ orbit: (dx: number, dy: number) => void } | null | undefined} world
 * @property {() => void} [zoomIn]
 * @property {() => void} [zoomOut]
 * @property {() => void} [resetView]
 * @property {HTMLElement | null} [cameraControlsEl]
 * @property {() => void} closeModal
 * @property {(id: string) => void} selectRoom
 */

/**
 * Attach D-pad spatial navigation and Back-key handling to the document.
 *
 * @param {NavigationState} state
 * @param {{ document?: Document, window?: Window }} [options]
 */
export function attachNavigation(state, options = {}) {
  const doc = options.document || globalThis.document;
  const win = options.window || globalThis.window;
  const $ = (selector) => doc.querySelector(selector);

  function focusables() {
    return [...(state.modal || state.app).querySelectorAll('button:not(:disabled),input,[tabindex="0"]')]
      .filter(node => node.getBoundingClientRect().width && node.getBoundingClientRect().height);
  }

  /**
   * @param {string} key
   */
  function navigate(key) {
    const all = focusables();
    const current = doc.activeElement;
    const focus = (node) => {
      if (node) {
        /** @type {HTMLElement} */ (node).focus({ preventScroll: true });
        node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      }
      return true;
    };
    const selectedRoom = () => doc.querySelector('[data-room="' + state.room + '"]');
    const deviceFilter = () => doc.querySelector('[data-kind="' + state.deviceKind + '"]');
    const firstDevice = () => $('#device-list')?.querySelector('button:not(:disabled)');
    const scene = () => [...state.sceneNodes.values()].find(b => b.classList.contains('active')) || [...state.sceneNodes.values()][0];

    if (!state.modal && current?.matches('[data-room]')) {
      const tabs = [...doc.querySelectorAll('[data-room]')];
      const i = tabs.indexOf(current);
      if (key === 'ArrowDown') return focus(deviceFilter());
      if (key === 'ArrowUp') return true;
      if (key === 'ArrowLeft') return focus(tabs[Math.max(0, i - 1)]);
      if (key === 'ArrowRight') return focus(tabs[i + 1] || $('.sync-button'));
    }
    if (!state.modal && current?.matches('.sync-button')) {
      if (key === 'ArrowDown') return focus(deviceFilter());
      if (key === 'ArrowLeft') return focus([...doc.querySelectorAll('[data-room]')].pop());
      return true;
    }
    if (current?.matches('[data-kind]')) {
      if (key === 'ArrowUp') return focus(selectedRoom());
      if (key === 'ArrowDown') return focus(state.deviceKind === 'lights' ? $('#all-off') : firstDevice() || scene());
      const filters = [...doc.querySelectorAll('[data-kind]')];
      const i = filters.indexOf(current);
      if (key === 'ArrowLeft') return focus(filters[i - 1] || $('#orbit'));
      if (key === 'ArrowRight') return focus(filters[i + 1] || current);
    }
    if (current?.matches('#all-off')) {
      if (key === 'ArrowUp') return focus(deviceFilter());
      if (key === 'ArrowDown') return focus(firstDevice() || scene());
      if (key === 'ArrowLeft') return focus($('#orbit'));
    }
    if (current?.matches('.light-row')) {
      const rows = [...$('#device-list').querySelectorAll('button:not(:disabled)')];
      const i = rows.indexOf(current);
      if (key === 'ArrowDown') return focus(rows[i + 1] || scene());
      if (key === 'ArrowUp') return focus(rows[i - 1] || $('#all-off'));
      if (key === 'ArrowLeft') return focus($('#orbit'));
    }
    if (current?.matches('.scene-button')) {
      const scenes = [...state.sceneNodes.values()].filter(b => !b.disabled);
      const i = scenes.indexOf(/** @type {HTMLButtonElement} */ (current));
      if (key === 'ArrowUp') return focus($('#orbit'));
      if (key === 'ArrowLeft') return focus(scenes[Math.max(0, i - 1)]);
      if (key === 'ArrowRight') return focus(scenes[Math.min(scenes.length - 1, i + 1)]);
    }
    if (current?.matches('#orbit')) {
      if (key === 'ArrowUp') return focus(selectedRoom());
      if (key === 'ArrowDown') return focus(scene());
      if (key === 'ArrowRight') return focus(firstDevice() || deviceFilter());
    }
    if (!all.includes(current)) {
      /** @type {HTMLElement | null} */ (all[0])?.focus();
      return;
    }
    const a = current.getBoundingClientRect();
    const ax = a.x + a.width / 2;
    const ay = a.y + a.height / 2;
    let best = null;
    let score = Infinity;
    for (const b of all) {
      if (b === current) continue;
      const r = b.getBoundingClientRect();
      const dx = r.x + r.width / 2 - ax;
      const dy = r.y + r.height / 2 - ay;
      const horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
      const forward = (key === 'ArrowRight' ? dx : key === 'ArrowLeft' ? -dx : key === 'ArrowDown' ? dy : -dy);
      if (forward < 3) continue;
      const cross = Math.abs(horizontal ? dy : dx);
      const cost = forward + cross * 2.8 + (cross > (horizontal ? a.height : a.width) * 0.75 ? 80 : 0);
      if (cost < score) {
        score = cost;
        best = b;
      }
    }
    if (best) {
      /** @type {HTMLElement} */ (best).focus({ preventScroll: true });
      best.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
    }
  }

  function back() {
    if (state.modal) {
      state.closeModal();
      return true;
    }
    if (state.orbiting) {
      state.orbiting = false;
      $('#orbit')?.classList.remove('active');
      return true;
    }
    if (state.room !== 'all') {
      state.selectRoom('all');
      /** @type {HTMLElement | null} */ (doc.querySelector('[data-room="all"]'))?.focus();
      return true;
    }
    return false;
  }

  /**
   * @param {KeyboardEvent} event
   */
  const onKeyDown = (event) => {
    if (isBackKey(event)) {
      event.preventDefault();
      if (!back()) win.close();
      return;
    }
    if (shouldIgnoreDeviceRepeat(event)) {
      event.preventDefault();
      return;
    }
    if (state.orbiting && !state.modal) {
      if (event.key.startsWith('Arrow')) {
        event.preventDefault();
        state.world?.orbit(
          event.key === 'ArrowLeft' ? -4 : event.key === 'ArrowRight' ? 4 : 0,
          event.key === 'ArrowUp' ? 3 : event.key === 'ArrowDown' ? -3 : 0,
        );
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        state.zoomIn?.();
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        state.zoomOut?.();
      } else if (event.key === '0') {
        event.preventDefault();
        state.resetView?.();
      } else if (event.key === 'Enter' && !state.cameraControlsEl?.contains(doc.activeElement)) {
        event.preventDefault();
        back();
      }
      return;
    }
    if (event.key.startsWith('Arrow')) {
      event.preventDefault();
      navigate(event.key);
    }
  };

  doc.addEventListener('keydown', onKeyDown);
  return {
    focusables,
    navigate,
    back,
    detach() {
      doc.removeEventListener('keydown', onKeyDown);
    },
  };
}
