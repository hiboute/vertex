// GitHub side of the harness sign-in: the GitHub App that people sign in
// with, its one-click creation from a manifest, the OAuth web flow, and the
// refresh of the user tokens it hands out.
//
// The app is created once, by the first admin, from /__harness/setup: the
// gate posts a manifest to GitHub, GitHub shows "Create GitHub App", and its
// redirect brings a one-time code back that the gate trades for the app's id,
// client id, client secret and private key. Those land in
// /data/auth/github-app.json (root, 0600). Nobody copies a secret by hand.
//
// User tokens of a GitHub App last 8 hours and come with a refresh token that
// lasts 6 months and is replaced on every use. The gate refreshes each signed-in
// user's token well before it runs out, so git never sees an expired one while
// the person stays signed in to the harness.
//
// GITHUB_URL and GITHUB_API_URL exist for the local test against a fake GitHub.

const env = process.env
export const GITHUB_URL = (env.GITHUB_URL || 'https://github.com').replace(/\/$/, '')
export const GITHUB_API = (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '')

const UA = 'deepseek-harness-gate'

/**
 * The manifest of the sign-in app: a public app (so other people's accounts can
 * sign in and install it), no webhook, and the repository permissions the agent
 * needs to clone, push and open pull requests.
 */
export function appManifest(publicHost, name) {
  const base = `https://${publicHost}`
  return {
    name,
    url: base,
    description: 'Sign-in and git access for the Vertex Harness at ' + publicHost,
    hook_attributes: { url: `${base}/__harness/hook`, active: false },
    redirect_url: `${base}/__harness/setup/done`,
    callback_urls: [`${base}/__harness/auth/callback`],
    setup_url: `${base}/__harness/auth/installed`,
    setup_on_update: true,
    public: true,
    request_oauth_on_install: false,
    default_permissions: {
      metadata: 'read',
      contents: 'write',
      pull_requests: 'write',
      issues: 'write',
      workflows: 'write',
      checks: 'read',
      statuses: 'read',
      actions: 'read',
    },
    default_events: [],
  }
}

async function call(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: { accept: 'application/json', 'user-agent': UA, ...(init.headers || {}) },
    signal: AbortSignal.timeout(20_000),
  })
  const text = await response.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = { raw: text.slice(0, 200) }
  }
  if (!response.ok) {
    const err = new Error(`GitHub answered ${response.status} for ${new URL(url).pathname}`)
    err.status = response.status
    err.body = body
    throw err
  }
  return body
}

/** Trade the manifest flow's one-time code for the new app's credentials. */
export async function convertManifest(code) {
  const app = await call(`${GITHUB_API}/app-manifests/${encodeURIComponent(code)}/conversions`, { method: 'POST' })
  return {
    id: app.id,
    slug: app.slug,
    name: app.name,
    owner: app.owner?.login ?? null,
    clientId: app.client_id,
    clientSecret: app.client_secret,
    privateKey: app.pem,
    webhookSecret: app.webhook_secret ?? null,
    createdAt: new Date().toISOString(),
  }
}

export function authorizeUrl(app, publicHost, state) {
  const q = new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: `https://${publicHost}/__harness/auth/callback`,
    state,
    allow_signup: 'false',
  })
  return `${GITHUB_URL}/login/oauth/authorize?${q}`
}

export function installUrl(app) {
  return `${GITHUB_URL}/apps/${app.slug}/installations/new`
}

/** A token answer from GitHub, as the record the gate keeps. */
function tokenRecord(body) {
  if (!body?.access_token) {
    const err = new Error(`GitHub refused the token request: ${body?.error || 'no token'}`)
    err.code = body?.error || 'no_token'
    throw err
  }
  const now = Date.now()
  return {
    accessToken: body.access_token,
    // Absent when the app's "Expire user authorization tokens" is off: the
    // token then never expires and there is nothing to refresh.
    expiresAt: body.expires_in ? now + Number(body.expires_in) * 1000 : null,
    refreshToken: body.refresh_token || null,
    refreshExpiresAt: body.refresh_token_expires_in ? now + Number(body.refresh_token_expires_in) * 1000 : null,
    savedAt: now,
  }
}

async function tokenRequest(app, params) {
  const body = await call(`${GITHUB_URL}/login/oauth/access_token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: app.clientId, client_secret: app.clientSecret, ...params }),
  })
  return tokenRecord(body)
}

export function exchangeCode(app, publicHost, code) {
  return tokenRequest(app, { code, redirect_uri: `https://${publicHost}/__harness/auth/callback` })
}

export function refreshToken(app, refresh) {
  return tokenRequest(app, { grant_type: 'refresh_token', refresh_token: refresh })
}

const bearer = (token) => ({ authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' })

export async function currentUser(token) {
  const u = await call(`${GITHUB_API}/user`, { headers: bearer(token) })
  return { id: u.id, login: u.login, name: u.name || u.login, avatar: u.avatar_url }
}

/** Public profile of a GitHub account, by username. */
export async function lookupUser(login, token) {
  const u = await call(`${GITHUB_API}/users/${encodeURIComponent(login)}`, { headers: token ? bearer(token) : {} })
  if (u.type && u.type !== 'User') throw new Error(`${u.login} is a GitHub ${u.type.toLowerCase()}, not a person`)
  return { id: u.id, login: u.login, name: u.name || u.login, avatar: u.avatar_url }
}

/** Number of installations of the app the user's token can see. */
export async function installationCount(token) {
  const body = await call(`${GITHUB_API}/user/installations?per_page=1`, { headers: bearer(token) })
  return Number(body?.total_count ?? 0)
}

/** Revoke the user's authorization of the app (best effort). */
export async function revokeGrant(app, accessToken) {
  const basic = Buffer.from(`${app.clientId}:${app.clientSecret}`).toString('base64')
  await call(`${GITHUB_API}/applications/${app.clientId}/grant`, {
    method: 'DELETE',
    headers: { authorization: `Basic ${basic}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
    body: JSON.stringify({ access_token: accessToken }),
  })
}
