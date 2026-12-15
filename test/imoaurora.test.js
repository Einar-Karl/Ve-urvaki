import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseImoAurora, moonText } from '../server/connectors/imoaurora.js';
import { demoAuroraNow } from '../server/services/auroranow.js';

const html = readFileSync(new URL('./fixtures/imo-aurora.html', import.meta.url), 'utf8');

test('parses Veðurstofan aurora page: nights, sun, moon and cloud layers', () => {
  const r = parseImoAurora(html);
  const keys = Object.keys(r.days);
  assert.ok(keys.length >= 7);
  const d = r.days['2026-12-15'];
  assert.equal(d.act, 2);
  assert.equal(d.actLabel, 'Lítil');
  assert.equal(d.sun.sunset, '15:29');
  assert.equal(d.sun.darkFrom, '16:47');
  assert.equal(r.layers.length, 5);
  for (const l of r.layers) {
    assert.equal(l.frames.length, 72);
    assert.match(l.frames[0].url, /^https:\/\/en\.vedur\.is\//);
    assert.ok(!Number.isNaN(Date.parse(l.frames[0].t)));
  }
  assert.ok(r.layers.some(l => l.key === 'total'));
});

test('moon text and demo nights', () => {
  assert.match(moonText({ kind: 't3', a: '23:36' }), /23:36/);
  const demo = demoAuroraNow({ now: new Date('2026-12-15T12:00:00Z') });
  assert.equal(Object.keys(demo.imo.days).length, 7);
  assert.equal(demo.imo.days['2026-12-15'].act, 3);
});
