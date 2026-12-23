// Property tests for the checks on what crosses into the main process from the page: SQL and its values, files asked
// of the app's own scheme, links to open outside the app, menus to draw, and text to capture. Whatever arrives, each
// check answers without throwing, and what it lets through can reach nothing else.

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { openDb } from '../src/core/db';
import type { SqlDriver } from '../src/core/db';
import { nodeSqliteDriver } from '../src/platform/node-sqlite';
import { captureTitle } from '../src/core/captureTitle';
import { appFilePath, cleanCapture, isExternalUrl, isOwnDbSql, isSqlValues, isWebUrl, menuItems } from './security';
import { anyText, fc, fuzz, jsonValue, printableId, urlish } from '../src/test/fuzz';

describe('isOwnDbSql', () => {
  // FILE stands for a quoted file in the run's own folder, so a statement that slips through shows there.
  const word = fc.oneof(
    fc.constantFrom('ATTACH', 'attach', 'AtTaCh', 'DETACH', 'VACUUM', 'vacuum', 'INTO', 'DATABASE', 'main', 'temp', 'AS', 'x', ';', '/**/', '/*attach*/', '--c\n', ' ', '\n', '\t', 'FILE', '"attach"', '[attach]', '`attach`', '_attach', 'attach_', 'attachments', 'SELECT 1', 'PRAGMA database_list', 'CREATE TABLE t(a)', 'ſ', 'é'),
    printableId(6),
  );

  it('lets no accepted SQL reach another database file', () => {
    fuzz(fc.array(word, { maxLength: 12 }), (words) => {
      const dir = mkdtempSync(join(tmpdir(), 'own-db-'));
      const db = new DatabaseSync(join(dir, 'db.sqlite'));
      try {
        const sql = words.map((w) => (w === 'FILE' ? `'${join(dir, 'f.db')}'` : w)).join('');
        if (!isOwnDbSql(sql)) return;
        try {
          db.exec(sql);
        } catch {
          // Most soup isn't SQL. What matters is what the rest could reach.
        }
        const names = (db.prepare('PRAGMA database_list').all() as { name: string }[]).map((r) => r.name);
        expect(names.every((n) => n === 'main' || n === 'temp')).toBe(true);
        expect(readdirSync(dir).every((f) => /^db\.sqlite(-journal|-wal|-shm)?$/.test(f))).toBe(true);
      } finally {
        db.close();
        rmSync(dir, { recursive: true, force: true });
      }
    }, { examples: [[['VACUUM', '/**/', 'INTO', ' ', 'FILE']], [['/*x*/', 'ATTACH', ' ', 'FILE', ' ', 'AS', ' ', 'x']], [['_attach']], [['"attach"']]] });
  });

  it('accepts every statement the app itself runs', async () => {
    const driver = nodeSqliteDriver();
    const checked = (sql: string) => expect(isOwnDbSql(sql), sql).toBe(true);
    const wrapped: SqlDriver = {
      exec: (sql) => (checked(sql), driver.exec(sql)),
      all: (sql, values) => (checked(sql), driver.all(sql, values)),
      run: (sql, values) => (checked(sql), driver.run(sql, values)),
      close: () => driver.close(),
    };
    await openDb(wrapped);
    await driver.close();
  });

  it('answers a boolean for anything', () => {
    fuzz(fc.anything(), (value) => expect(typeof isOwnDbSql(value)).toBe('boolean'));
  });

  it('refuses ATTACH and VACUUM behind comments, and over-refuses a quoted name', () => {
    expect(isOwnDbSql("VACUUM/**/INTO 'x'")).toBe(false);
    expect(isOwnDbSql('/*x*/ATTACH')).toBe(false);
    expect(isOwnDbSql('_attach')).toBe(true);
    expect(isOwnDbSql('"attach"')).toBe(false);
  });
});

describe('isSqlValues', () => {
  const value = fc.oneof(fc.constant(null), fc.string(), fc.double(), fc.bigInt(), fc.constant(undefined), fc.uint8Array(), fc.object());
  const sparse = fc.sparseArray(value, { maxLength: 6 });

  it('accepts only arrays of null, text and numbers', () => {
    fuzz<[unknown]>(fc.oneof(fc.anything(), fc.array(value, { maxLength: 6 }), sparse), (values) => {
      const ok = (v: unknown) => v === null || typeof v === 'string' || typeof v === 'number';
      expect(isSqlValues(values)).toBe(Array.isArray(values) && Object.values(values).every(ok));
    }, { examples: [[[NaN, Infinity, -0]], [[, 1]]] });
  });
});

describe('appFilePath', () => {
  const ROOT = '/app/dist';
  const part = fc.constantFrom('.', '..', '%2e', '%2E%2e', '%2f', '%2F..', '%5c', '\\', '%00', 'a', 'ü', '%C3%BC', '%E0%A4%A', '%zz', '', '...', 'index.html');

  it('gives a file inside the root, or null', () => {
    fuzz(fc.array(part, { maxLength: 6 }).map((parts) => `/${parts.join('/')}`), (pathname) => {
      const path = appFilePath(ROOT, pathname);
      if (path === null) return;
      expect(path.startsWith(ROOT + sep)).toBe(true);
      const decoded = decodeURIComponent(pathname);
      expect(path).toBe(resolve(ROOT, `.${decoded === '/' ? '/index.html' : decoded}`));
    }, { examples: [['/']] });
  });

  it('keeps a NUL, which no file read gets past', () => {
    expect(appFilePath(ROOT, '/')).toBe(`${ROOT}/index.html`);
    expect(appFilePath(ROOT, '/%00')).toBe(`${ROOT}/\0`);
  });
});

describe('isWebUrl and isExternalUrl', () => {
  const protocol = (u: unknown) => {
    try {
      return new URL(u as string).protocol;
    } catch {
      return null;
    }
  };

  it('open only web pages, and mail for external links', () => {
    fuzz(fc.oneof(urlish, fc.anything()), (u) => {
      const web = isWebUrl(u);
      const external = isExternalUrl(u);
      if (web) expect(['http:', 'https:']).toContain(protocol(u));
      if (external && !web) expect(protocol(u)).toBe('mailto:');
      if (typeof u === 'string' && ['javascript:', 'file:', 'data:', 'vbscript:', 'multiscale:'].includes(protocol(u) ?? '')) expect(web || external).toBe(false);
    });
  });

  it('reads a link with a space before it as the URL parser does', () => {
    expect(isWebUrl(' https://x')).toBe(true);
  });
});

describe('menuItems', () => {
  const text = fc.oneof(anyText({ maxLength: 12 }), printableId(), fc.constantFrom('', 'x'.repeat(200), 'x'.repeat(201)));
  const shortcut = fc.oneof(fc.stringMatching(/^(Alt\+)?[A-Z0-9]$/), anyText({ maxLength: 6 }), fc.constant(''));
  const extra = fc.dictionary(fc.constantFrom('role', 'click', 'type', '__proto__'), fc.oneof(fc.string(), fc.constant('separator'), fc.constant(null)), { maxKeys: 2 });
  const item: fc.Arbitrary<unknown> = fc.letrec<{ item: unknown; items: unknown[] }>((tie) => ({
    item: fc.oneof(
      { maxDepth: 2, depthSize: 'small' },
      fc.constantFrom<unknown>({ type: 'separator' }, { type: 'separator', id: 'x' }, { type: 'separator', label: 'x' }),
      fc.record({ id: text, label: text, shortcut, submenu: tie('items') }, { requiredKeys: [] }),
      fc.tuple(fc.record({ id: text, label: text }), extra).map(([choice, more]) => ({ ...more, ...choice })),
      fc.record({ id: text, label: text }).map((choice) => Object.assign(Object.create(null) as object, choice)),
    ),
    items: fc.array(tie('item'), { maxLength: 41 }),
  })).items;
  const anyMenu: fc.Arbitrary<unknown> = fc.oneof(fc.jsonValue(), item);
  const objects = (v: unknown): object[] => (v && typeof v === 'object' ? [v, ...Object.values(v).flatMap(objects)] : []);
  const forty = Array.from({ length: 41 }, (_, i) => ({ id: `c${i}`, label: 'Choice' }));

  it('gives null or a fresh, bounded menu of labelled choices and separators', () => {
    fuzz<[unknown]>(anyMenu, (input) => {
      const menu = menuItems(input);
      if (menu === null) return;
      const check = (items: unknown[], depth: number) => {
        expect(items.length).toBeGreaterThan(0);
        expect(items.length).toBeLessThanOrEqual(40);
        for (const i of items as Record<string, unknown>[]) {
          if (i.type === 'separator') {
            expect(i).toStrictEqual({ type: 'separator' });
            continue;
          }
          expect(Object.keys(i).every((k) => ['id', 'label', 'shortcut', 'submenu'].includes(k))).toBe(true);
          for (const t of [i.id, i.label]) expect(typeof t === 'string' && t.length >= 1 && t.length <= 200).toBe(true);
          if (i.shortcut !== undefined) {
            expect(i.shortcut).toMatch(/^(Alt\+)?[A-Z0-9]$/);
            expect(i.submenu).toBeUndefined();
          }
          if (i.submenu !== undefined) {
            expect(depth).toBe(0);
            check(i.submenu as unknown[], 1);
          }
        }
      };
      check(menu, 0);
      const given = new Set(objects(input));
      expect(objects(menu).some((o) => given.has(o))).toBe(false);
    }, { examples: [[forty.slice(0, 40)], [forty]] });
  });

  it('gives the same menu when checked again', () => {
    fuzz(anyMenu, (input) => {
      const menu = menuItems(input);
      if (menu !== null) expect(menuItems(menu)).toEqual(menu);
    });
  });

  it('refuses a separator with anything else on it', () => {
    expect(menuItems([{ type: 'separator', id: 'x' }])).toBeNull();
  });
});

describe('cleanCapture', () => {
  it('takes only a string from the page, as the capture field makes a title', () => {
    fuzz(fc.oneof(jsonValue, anyText()), (x) => {
      expect(cleanCapture(x)).toBe(typeof x === 'string' ? captureTitle(x) : null);
    });
  });
});
