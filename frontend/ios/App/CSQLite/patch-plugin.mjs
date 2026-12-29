// Has @capacitor-community/sqlite build with the app's own SQLite, the package in this folder, in place of SQLCipher, an
// encrypting SQLite that the app doesn't use. It edits the plugin in node_modules, so it has to run after each npm ci:
// ios-sync.mjs runs it, and so does each workflow that resolves the Swift packages before a sync. Running it again
// changes nothing. Usage: node patch-plugin.mjs [the plugin's folder]

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const plugin = process.argv[2] ?? join(import.meta.dirname, '../../../node_modules/@capacitor-community/sqlite');

function edit(path, change) {
  const before = readFileSync(join(plugin, path), 'utf8');
  const after = change(before);
  if (after !== before) writeFileSync(join(plugin, path), after);
  return after;
}

const manifest = edit('Package.swift', (text) =>
  text
    .replace(/\.package\(url: "[^"]*\/SQLCipher\.swift\.git", from: "[^"]*"\)/, '.package(path: "../../../ios/App/CSQLite")')
    .replace('.product(name: "SQLCipher", package: "SQLCipher.swift")', '.product(name: "CSQLite", package: "CSQLite")'),
);
const sources = readdirSync(join(plugin, 'ios/Plugin'), { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.swift'))
  .map((name) => edit(join('ios/Plugin', name), (text) => text.replace(/^import SQLCipher$/m, 'import CSQLite')))
  .join('\n');

// A new version of the plugin may ask for SQLCipher in another way, which would bring it back.
if (!manifest.includes('ios/App/CSQLite"') || /SQLCipher/.test(manifest) || !/^import CSQLite$/m.test(sources) || /^\s*(@\w+ )?import SQLCipher\b/m.test(sources)) {
  throw new Error('@capacitor-community/sqlite no longer asks for SQLCipher the way ios/App/CSQLite/patch-plugin.mjs replaces. Update the script.');
}
