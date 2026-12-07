// The inbox page in a language written from the right: which languages, and what the page is given to lay itself out.
import assert from 'node:assert/strict';
import test from 'node:test';
import {dirOf, inboxPage} from './inbox.mjs';

test('the direction of a language: Arabic, Hebrew, Persian, Urdu and the like from the right, the rest from the left', () => {
  for (const tag of ['ar', 'ar-EG', 'he', 'he-IL', 'iw', 'fa', 'fa-IR', 'ur', 'ur-PK', 'ps', 'yi', 'dv', 'ckb', 'ug', 'sd', 'pa-Arab', 'az-Arab-IR', 'AR-sa']) assert.equal(dirOf(tag), 'rtl', tag);
  for (const tag of ['en', 'en-GB', 'fr-FR', 'de', 'ja', 'zh-Hant', 'ka', 'pa', 'az', 'tr', 'hi', 'ur-Latn', 'sd-Deva']) assert.equal(dirOf(tag), 'ltr', tag);
  // No language tag at all: from the left, and nothing is thrown.
  for (const tag of [undefined, null, '', 'not a tag', '**', 42, {}]) assert.equal(dirOf(tag), 'ltr', String(tag));
});

test('the page carries the function and lays the list out with sides that follow the direction', () => {
  const html = inboxPage({items: [{id: 'e1', kind: 'answer', title: 'Answer ready', body: 'A chat', at: new Date().toISOString(), link: '/', read: false}]});
  assert.ok(html.includes(String(dirOf)), 'the page runs the same function');
  assert.match(html, /navigator\.language\) === 'rtl'/);
  assert.match(html, /\.inbox li\.unread a::before\{[^}]*inset-inline-start:4px/);
  assert.doesNotMatch(html, /a::before\{[^}]*[^-]left:4px/);
  assert.match(html, /\.inbox ul\[dir="rtl"\] \.text\{text-align:right\}/);
  // The function stands alone in the page: it reads nothing from the module around it.
  assert.equal(new Function(`return (${dirOf})('he')`)(), 'rtl');
});
