#!/usr/bin/env node
// Throwaway diagnostic: dump layouts from cloud.db and the chartStorage file
// store, to find where the stray "5" layout came from.
'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const dbPath = path.join('data', 'cloud.db');
const db = new DatabaseSync(dbPath, { readOnly: true });
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
console.log('tables:', tables.map(t => t.name).join(', '));
for (const t of tables) {
  if (!/layout|chart/i.test(t.name)) continue;
  try {
    const rows = db.prepare('SELECT * FROM ' + t.name).all();
    console.log('\n== ' + t.name + ' (' + rows.length + ' rows) ==');
    for (const r of rows) {
      const c = { ...r };
      for (const k of Object.keys(c)) if (typeof c[k] === 'string' && c[k].length > 120) c[k] = c[k].slice(0, 120) + '…';
      console.log(JSON.stringify(c));
    }
  } catch (e) { console.log(t.name, 'ERR', e.message); }
}
db.close();

try {
  const store = JSON.parse(fs.readFileSync(path.join('data', 'chartStorage.json'), 'utf8'));
  console.log('\n== chartStorage.json keys ==');
  console.log(Object.keys(store).slice(0, 40).join('\n'));
} catch (e) { console.log('chartStorage.json:', e.message); }