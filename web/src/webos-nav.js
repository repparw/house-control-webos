// D-pad spatial navigation, Back-key handling, and 3D orbit key routing
// for House Control for webOS.
import { shouldIgnoreDeviceRepeat } from './webos-light-modal.js';
import { isBackKey } from './webos-ui.js';

const TEXT_INPUT_TYPES = new Set(['text', 'password', 'url', 'search', 'email', 'tel']);

/**
 * @param {KeyboardEvent} event
 * @param {Element | null} activeElement
 */
function shouldYieldArrowKey(event, activeElement) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return true;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return true;
  if (!activeElement || activeElement.tagName !== 'INPUT') return false;
  const input = /** @type {HTMLInputElement} */ (activeElement);
  if (input.readOnly || input.disabled) return false;
  return TEXT_INPUT_TYPES.has((input.type || 'text').toLowerCase())
    && (event.key === 'ArrowLeft' || event.key === 'ArrowRight');
}

/**
 * @param {KeyboardEvent} event
 * @param {Element | null} activeElement
 */
function shouldHandle3DCharacterShortcut(event, activeElement) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return false;
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  return Boolean(activeElement?.closest?.('.stage-controls'));
}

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
 * Find the horizontally nearest visible element in the immediately adjacent
 * visual row above or below `current` within `candidates`.
 *
 * Returns `null` without reading layout when `candidates` has no other
 * elements, preserving zero-read single-element fast paths.
 *
 * @param {readonly Element[]} candidates
 * @param {Element} current
 * @param {'ArrowUp' | 'ArrowDown'} direction
 * @returns {Element | null}
 */
function findAdjacentRowTarget(candidates, current, direction) {
  const others = candidates.filter(el => el && el !== current);
  if (!others.length) return null;
  const cur = current.getBoundingClientRect();
  if (!cur.width || !cur.height) return null;

  const down = direction === 'ArrowDown';
  const curTop = cur.y;
  const curBottom = cur.y + cur.height;
  const curCx = cur.x + cur.width / 2;

  /** @type {{ el: Element, rect: DOMRect }[]} */
  const inDirection = [];
  for (const el of others) {
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const isAdjacentDirection = down
      ? rect.y >= curBottom - 4
      : rect.y + rect.height <= curTop + 4;
    if (isAdjacentDirection) inDirection.push({ el, rect });
  }
  if (!inDirection.length) return null;

  let anchor = inDirection[0];
  for (let i = 1; i < inDirection.length; i++) {
    const entry = inDirection[i];
    if (down ? entry.rect.y < anchor.rect.y : entry.rect.y + entry.rect.height > anchor.rect.y + anchor.rect.height) {
      anchor = entry;
    }
  }
  const anchorTop = anchor.rect.y;
  const anchorBottom = anchor.rect.y + anchor.rect.height;

  let best = anchor.el;
  let bestDx = Math.abs(anchor.rect.x + anchor.rect.width / 2 - curCx);
  for (const { el, rect } of inDirection) {
    const sameRow = down
      ? rect.y < anchorBottom - 4
      : rect.y + rect.height > anchorTop + 4;
    if (!sameRow) continue;
    const dx = Math.abs(rect.x + rect.width / 2 - curCx);
    if (dx < bestDx) {
      bestDx = dx;
      best = el;
    }
  }
  return best;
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
 * @property {() => void} closeModal
 * @property {() => boolean} [handleBack]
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
    /** @type {{ el: Element, rect: DOMRect }[]} */
    const visible = [];
    for (const node of (state.modal || state.app).querySelectorAll('button:not(:disabled),input,[tabindex="0"]')) {
      const rect = node.getBoundingClientRect();
      if (rect.width && rect.height) visible.push({ el: node, rect });
    }
    return visible;
  }

  /**
   * @param {string} key
   */
  function navigate(key) {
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
    const roomTabs = () => [...doc.querySelectorAll('[data-room]')];
    const isSyncStacked = (tabs, sync) => Boolean(
      sync && tabs.length && findAdjacentRowTarget([sync], tabs[tabs.length - 1], 'ArrowDown'),
    );
    const headerUpTarget = () => {
      const sync = $('.sync-button');
      return isSyncStacked(roomTabs(), sync) ? sync : selectedRoom();
    };

    if (!state.modal && current?.matches('[data-room]')) {
      const tabs = roomTabs();
      const sync = $('.sync-button');
      const i = tabs.indexOf(current);
      if (key === 'ArrowDown') {
        const next = findAdjacentRowTarget(tabs, current, 'ArrowDown')
          || (sync ? findAdjacentRowTarget([sync], current, 'ArrowDown') : null);
        return focus(next || deviceFilter());
      }
      if (key === 'ArrowUp') {
        const prev = findAdjacentRowTarget(tabs, current, 'ArrowUp')
          || (sync ? findAdjacentRowTarget([sync], current, 'ArrowUp') : null);
        return prev ? focus(prev) : true;
      }
      if (key === 'ArrowLeft') return focus(tabs[Math.max(0, i - 1)]);
      if (key === 'ArrowRight') {
        if (i + 1 < tabs.length) return focus(tabs[i + 1]);
        return isSyncStacked(tabs, sync) ? true : focus(sync);
      }
    }
    if (!state.modal && current?.matches('.sync-button')) {
      const tabs = roomTabs();
      if (key === 'ArrowDown') return focus(findAdjacentRowTarget(tabs, current, 'ArrowDown') || deviceFilter());
      if (key === 'ArrowUp') {
        const prev = findAdjacentRowTarget(tabs, current, 'ArrowUp');
        return prev ? focus(prev) : true;
      }
      if (key === 'ArrowLeft') return isSyncStacked(tabs, current) ? true : focus(tabs.pop());
      return true;
    }
    if (current?.matches('[data-kind]')) {
      if (key === 'ArrowUp') return focus(headerUpTarget());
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
    if (current?.matches('.light-row, .light-adjust')) {
      const item = current.closest('.light-item');
      const adjustOf = (node) => node?.closest('.light-item')?.querySelector('.light-adjust:not([hidden]):not(:disabled)');
      if (key === 'ArrowRight') return focus(current.matches('.light-row') && adjustOf(item) || current);
      if (key === 'ArrowLeft') return focus(current.matches('.light-adjust') ? item?.querySelector('.light-row:not(:disabled)') || $('#orbit') : $('#orbit'));
      const rows = [...$('#device-list').querySelectorAll('.light-row:not(:disabled)')];
      const row = item?.querySelector('.light-row');
      const target = rows[(row ? rows.indexOf(row) : -1) + (key === 'ArrowDown' ? 1 : -1)];
      const next = (current.matches('.light-adjust') && adjustOf(target)) || target;
      if (key === 'ArrowDown') return focus(next || scene());
      if (key === 'ArrowUp') return focus(next || $('#all-off'));
    }
    if (current?.matches('.scene-button')) {
      const scenes = [...state.sceneNodes.values()].filter(b => !b.disabled);
      const i = scenes.indexOf(/** @type {HTMLButtonElement} */ (current));
      if (key === 'ArrowUp') return focus(findAdjacentRowTarget(scenes, current, 'ArrowUp') || $('#orbit'));
      if (key === 'ArrowDown') {
        const next = findAdjacentRowTarget(scenes, current, 'ArrowDown');
        return next ? focus(next) : true;
      }
      if (key === 'ArrowLeft') return focus(scenes[Math.max(0, i - 1)]);
      if (key === 'ArrowRight') return focus(scenes[Math.min(scenes.length - 1, i + 1)]);
    }
    if (current?.matches('#orbit')) {
      if (key === 'ArrowUp') return focus(headerUpTarget());
      if (key === 'ArrowDown') return focus(scene());
      if (key === 'ArrowRight') return focus(firstDevice() || deviceFilter());
    }
    const all = focusables();
    const currentEntry = all.find(entry => entry.el === current);
    if (!currentEntry) {
      /** @type {HTMLElement | null} */ (all[0]?.el ?? null)?.focus();
      return;
    }
    const a = currentEntry.rect;
    const ax = a.x + a.width / 2;
    const ay = a.y + a.height / 2;
    let best = null;
    let score = Infinity;
    for (const { el: b, rect: r } of all) {
      if (b === current) continue;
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
    if (best) focus(best);
  }

  function back() {
    if (state.handleBack) {
      if (state.handleBack()) return true;
    } else if (state.modal) {
      state.closeModal();
      return true;
    }
    if (state.orbiting) {
      state.orbiting = false;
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
      } else if (event.key === '+' || event.key === '=' || event.key === '-' || event.key === '_' || event.key === '0') {
        if (shouldHandle3DCharacterShortcut(event, doc.activeElement)) {
          event.preventDefault();
          if (event.key === '+' || event.key === '=') state.zoomIn?.();
          else if (event.key === '-' || event.key === '_') state.zoomOut?.();
          else state.resetView?.();
        }
      } else if (event.key === 'Enter' || event.keyCode === 13) {
        const active = doc.activeElement;
        const isCameraButton = Boolean(
          active?.matches?.('#camera-controls .camera-button:not(:disabled)')
          && !(/** @type {HTMLButtonElement} */ (active).disabled),
        );
        if (!isCameraButton) {
          event.preventDefault();
          back();
        }
      }
      return;
    }
    if (event.key.startsWith('Arrow')) {
      if (shouldYieldArrowKey(event, doc.activeElement)) return;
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
