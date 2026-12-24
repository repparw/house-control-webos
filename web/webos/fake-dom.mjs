// Minimal in-memory DOM double shared by web/webos/*.test.mjs without JSDOM.

function parseCompound(selector) {
  const parsed = { tag: '', id: '', classes: [], attrs: [] };
  const pattern = /([#.]?[\w-]+)|\[([\w-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g;
  let match;
  while ((match = pattern.exec(selector))) {
    if (match[1]) {
      const token = match[1];
      if (token[0] === '.') parsed.classes.push(token.slice(1));
      else if (token[0] === '#') parsed.id = token.slice(1);
      else parsed.tag = token.toUpperCase();
    } else {
      parsed.attrs.push([match[2], match[3] ?? match[4] ?? match[5] ?? null]);
    }
  }
  return parsed;
}

function matchesCompound(element, selector) {
  const parsed = parseCompound(selector);
  if (parsed.tag && element.tagName !== parsed.tag) return false;
  if (parsed.id && element.id !== parsed.id) return false;
  if (parsed.classes.some(name => !element.classList.contains(name))) return false;
  for (const [name, expected] of parsed.attrs) {
    if (!element.hasAttribute(name)) return false;
    if (expected !== null && element.getAttribute(name) !== expected) return false;
  }
  return true;
}

function splitOutsideBrackets(text, separator) {
  const parts = [];
  let current = '';
  let depth = 0;
  let quote = null;
  for (const character of text) {
    if (quote) {
      current += character;
      if (character === quote) quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (character === '[') depth += 1;
    else if (character === ']') depth -= 1;
    if (depth === 0 && character === separator) {
      parts.push(current);
      current = '';
      continue;
    }
    current += character;
  }
  parts.push(current);
  return parts;
}

function matchesSelector(element, selector) {
  return splitOutsideBrackets(selector, ',').some(part => {
    const words = splitOutsideBrackets(part.trim(), ' ').filter(Boolean);
    if (!matchesCompound(element, words[words.length - 1])) return false;
    let ancestor = element.parentNode;
    for (let i = words.length - 2; i >= 0; i--) {
      let found = null;
      for (let node = ancestor; node; node = node.parentNode) {
        if (matchesCompound(node, words[i])) {
          found = node;
          break;
        }
      }
      if (!found) return false;
      ancestor = found.parentNode;
    }
    return true;
  });
}

function dataKey(name) {
  return name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

export class Element {
  constructor(tagName) {
    this.tagName = String(tagName).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.ownerDocument = null;
    this.attributes = Object.create(null);
    this.style = {};
    this.dataset = {};
    this.listeners = new Map();
    this._className = '';
    this._text = '';
    this.id = '';
    this.disabled = false;
    this.hidden = false;
    this.type = '';
  }

  get className() {
    return this._className;
  }

  set className(value) {
    this._className = String(value);
    this.attributes.class = this._className;
  }

  get classList() {
    const element = this;
    const names = () => element._className.split(/\s+/).filter(Boolean);
    return {
      add: (...added) => { const set = new Set(names()); added.forEach(name => set.add(name)); element.className = [...set].join(' '); },
      remove: (...removed) => { const set = new Set(names()); removed.forEach(name => set.delete(name)); element.className = [...set].join(' '); },
      toggle: (name, force) => {
        const set = new Set(names());
        const on = force === undefined ? !set.has(name) : Boolean(force);
        if (on) set.add(name); else set.delete(name);
        element.className = [...set].join(' ');
        return on;
      },
      contains: name => names().includes(name),
    };
  }

  get textContent() {
    return this._text + this.children.map(child => child?.textContent ?? '').join('');
  }

  set textContent(value) {
    this.children = [];
    this._text = value == null ? '' : String(value);
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node == null) continue;
      if (typeof node === 'string') {
        this._text += node;
        continue;
      }
      node.parentNode = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes) {
    this.children = [];
    this._text = '';
    this.append(...nodes);
  }

  setAttribute(name, value) {
    const text = String(value);
    this.attributes[name] = text;
    if (name === 'class') this._className = text;
    if (name === 'id') this.id = text;
    if (name.startsWith('data-')) this.dataset[dataKey(name)] = text;
  }

  getAttribute(name) {
    return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
  }

  hasAttribute(name) {
    return Object.hasOwn(this.attributes, name);
  }

  removeAttribute(name) {
    delete this.attributes[name];
    if (name === 'class') this._className = '';
    if (name === 'id') this.id = '';
    if (name.startsWith('data-')) delete this.dataset[dataKey(name)];
  }

  addEventListener(type, listener) {
    const list = this.listeners.get(type) || [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type, listener) {
    const list = this.listeners.get(type);
    if (!list) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }

  dispatchEvent(event) {
    if (!event.target) event.target = this;
    const list = this.listeners.get(event.type);
    if (list) for (const listener of [...list]) listener.call(this, event);
    return true;
  }

  matches(selector) {
    return matchesSelector(this, selector);
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  querySelectorAll(selector) {
    const found = [];
    const visit = node => {
      for (const child of node.children) {
        if (!(child instanceof Element)) continue;
        if (matchesSelector(child, selector)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }

  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }

  blur() {
    if (this.ownerDocument && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = null;
    this.dispatchEvent({ type: 'blur' });
  }

  click() {
    this.dispatchEvent({ type: 'click' });
  }
}

export function createDocument() {
  const doc = {
    activeElement: null,
    documentElement: null,
    head: null,
    body: null,
    themeColor: null,
    createElement(tagName) {
      const element = new Element(tagName);
      element.ownerDocument = doc;
      return element;
    },
    createTextNode(text) {
      return { textContent: String(text) };
    },
    querySelector(selector) {
      return doc.documentElement.querySelector(selector);
    },
    querySelectorAll(selector) {
      return doc.documentElement.querySelectorAll(selector);
    },
  };
  doc.documentElement = doc.createElement('html');
  doc.head = doc.createElement('head');
  doc.body = doc.createElement('body');
  doc.documentElement.append(doc.head, doc.body);
  doc.themeColor = doc.createElement('meta');
  doc.themeColor.setAttribute('name', 'theme-color');
  doc.themeColor.setAttribute('content', '#000000');
  doc.head.append(doc.themeColor);
  return doc;
}
