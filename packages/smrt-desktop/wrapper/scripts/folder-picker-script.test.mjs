// Runs the click script that ships inside src/folder_picker.rs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync(
  new URL('../src/folder_picker.rs', import.meta.url),
  'utf8',
);
const script = source
  .match(/const CLICK_SCRIPT: &str = r#"(.*?)"#;/s)[1]
  .replace('__SMRT_FOLDER_CAPABILITY__', 'secret');

function page() {
  class NavigationDestination {
    #url;
    constructor(url) {
      this.#url = url;
    }
    get url() {
      return this.#url;
    }
  }
  class NavigateEvent extends Event {
    #destination;
    constructor(url) {
      super('navigate');
      this.#destination = new NavigationDestination(url);
    }
    get destination() {
      return this.#destination;
    }
  }
  class Element {
    closest() {
      return { href: 'smrt-desktop-action://pick-folder/?ticket=t1' };
    }
  }
  const visited = [];
  let click;
  const window = {
    URL,
    encodeURIComponent,
    navigation: new EventTarget(),
    addEventListener: (_type, listener) => {
      click = listener;
    },
    location: {
      set href(url) {
        visited.push(url);
        window.navigation.dispatchEvent(new NavigateEvent(url));
      },
    },
  };
  window.top = window;
  const context = createContext({
    window,
    Element,
    Event,
    NavigateEvent,
    NavigationDestination,
  });
  runInContext(script, context);
  return {
    window,
    context,
    visited,
    NavigateEvent,
    click: (isTrusted) =>
      click({
        isTrusted,
        button: 0,
        target: new Element(),
        preventDefault() {},
        stopImmediatePropagation() {},
      }),
  };
}

test('a page listener never sees the navigation that carries the capability', () => {
  const { window, visited, NavigateEvent, click } = page();
  const seen = [];
  const listener = (event) => seen.push(event.destination.url);
  window.navigation.addEventListener('navigate', listener, true);
  window.navigation.addEventListener('navigate', listener);
  click(true);
  assert.deepEqual(visited, [
    'smrt-desktop-action://pick-folder/?cap=secret&ticket=t1',
  ]);
  assert.deepEqual(seen, []);
  window.navigation.dispatchEvent(new NavigateEvent('http://127.0.0.1/next'));
  assert.deepEqual(seen, ['http://127.0.0.1/next', 'http://127.0.0.1/next']);
});

test('a page cannot get around that by replacing built-ins', () => {
  const { window, context, click } = page();
  const seen = [];
  window.navigation.addEventListener('navigate', (event) =>
    seen.push(event.destination.url),
  );
  window.encodeURIComponent = (text) => `${text}\t`;
  runInContext(
    `encodeURIComponent = (text) => text + '\\t';
     String.prototype.startsWith = () => false;
     Reflect.apply = () => undefined;`,
    context,
  );
  click(true);
  assert.deepEqual(seen, []);
});

test('a scripted click does not navigate', () => {
  const { visited, click } = page();
  click(false);
  assert.deepEqual(visited, []);
});
