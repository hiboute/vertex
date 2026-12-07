import assert from 'node:assert/strict'
import test from 'node:test'
import { safeNext } from './next.mjs'

const SITE = 'https://harness.example'

test('sign-in returns to a path of the app, as it was asked for', () => {
  for (const good of ['/', '/#vx-new=1', '/#vx-panel=missions', '/#vx-open=s-1.a:b', '/#vx-share=new%3D1', '/#vx-share=title%3DA%2520b%26text%3Dc%255Cd%26url%3Dhttps%253A%252F%252Fexample.org%252F', '/?q=a+b&x=%5C#top', '/p/abc123', '/api/workbench/feed?front=1', '/a//b', '/a/https://example.org/', '/@ada', '/caf%C3%A9']) {
    assert.equal(safeNext(good), good, good)
    assert.equal(new URL(safeNext(good), `${SITE}/__harness/login`).origin, SITE, good)
  }
})

test('sign-in never leaves the site: what a browser would read as another site becomes the app itself', () => {
  const evil = ['//evil.example', '//evil.example/x', '/\\evil.example', '/\\evil.example/x', '/\\/evil.example', '\\\\evil.example', '/\t/evil.example', '/\n/evil.example', '/\r/evil.example', '/\t\\evil.example', '\t//evil.example', '/x\\..\\..\\\\evil.example',
    'https://evil.example/', 'http:evil.example', 'javascript:alert(1)', 'evil.example', '', ' /', '/\u0000', '/a\u007fb', '/a\u0085b', '/a\u001fb']
  for (const bad of evil) {
    assert.equal(safeNext(bad), '/', JSON.stringify(bad))
  }
  // As they arrive in an address: decoded once by the gate, then checked.
  for (const raw of ['/%5Cevil.example/x', '/%09/evil.example/x', '/%0A/evil.example', '%2F%2Fevil.example']) {
    const next = safeNext(new URL(`${SITE}/__harness/login?next=${raw}`).searchParams.get('next'))
    assert.equal(next, '/', raw)
    assert.equal(new URL(next, `${SITE}/__harness/login`).origin, SITE, raw)
  }
  for (const odd of [null, undefined, 7, ['/'], { toString: () => '/x' }]) assert.equal(safeNext(odd), '/')
})

test('sign-in never returns to a page of the gate, also when the path is written around it', () => {
  for (const gate of ['/__harness/logout', '/__harness/login?next=%2F', '/x/../__harness/logout', '/./__harness/logout', '/%2e%2e/__harness/logout', '/x/%2E%2E/__harness/logout']) assert.equal(safeNext(gate), '/', gate)
  for (const mine of ['/__harness', '/__harnessed/x', '/x/__harness/y']) assert.equal(safeNext(mine), mine, mine)
})

test('what an answer header cannot carry is not kept: the gate answers, and other writings of a slash stay paths of the app', () => {
  // A `Location` holds Latin-1 at most: beyond it the answer could not be written at all.
  for (const bad of ['/日本', '/x?q=日本', '/#vx-open=日本', '/a b', '/a​b', '/\ud800', '/caf\u00e9?x=\u00e9', '/café']) assert.equal(safeNext(bad), '/', JSON.stringify(bad))
  // Written with percent signs it is plain text, and kept as it was asked for.
  assert.equal(safeNext(new URL(`${SITE}/__harness/login?next=${encodeURIComponent('/%E6%97%A5%E6%9C%AC')}`).searchParams.get('next')), '/%E6%97%A5%E6%9C%AC')
  // Slashes written twice over, with a dot, a name before an @ or a look-alike: still this site.
  for (const odd of ['/%2F%2Fevil.example', '/%252F%252Fevil.example', '/%5Cevil.example', '/%09/evil.example', '/.//evil.example', '/..//evil.example', '/@evil.example', '/x@evil.example/', '/;/evil.example', '/?next=//evil.example', '/#//evil.example']) {
    assert.equal(new URL(safeNext(odd), `${SITE}/__harness/login`).origin, SITE, odd)
  }
  for (const odd of ['/∕∕evil.example', '/／／evil.example', '/⁄/evil.example', '/­/evil.example']) assert.equal(new URL(safeNext(odd), `${SITE}/__harness/login`).origin, SITE, JSON.stringify(odd))
})
