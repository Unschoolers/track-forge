import { GAME_NAME } from '../../../../src/domain/gameBrand.js'
import { digest, isDigest } from '../tracks/trackBackup.js'

export const deletionJobId = 'account-deletion-v1'
export const DELETION_GRACE_MS = 10 * 60_000
export const DELETION_FENCE_MS = 2 * 60 * 60_000

export function parseDeletionRequest(body: Record<string, unknown>): boolean {
  return Object.keys(body).length === 1 && body.confirm === true
}

export function ownsCupRecord(row: { id: string; kind: string; leaderboardId: string; userId?: string }, owner: string): boolean {
  return row.kind === 'casual-cup-best' && isDigest(row.leaderboardId) &&
    (row.userId === undefined || row.userId === owner) &&
    row.id === digest(JSON.stringify(['casual-cup-best', row.leaderboardId, owner]))
}

export function deletionPage(clientId: string, nonce: string): string {
  // Configured identifiers are data, never interpolated as unescaped HTML or JS.
  if (!/^[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(clientId) || !/^[A-Za-z0-9_+-]+$/.test(nonce)) throw new Error('Invalid account deletion web configuration.')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Delete your ${GAME_NAME} account</title>
<style nonce="${nonce}">body{max-width:42rem;margin:3rem auto;padding:0 1rem;font:1rem/1.5 system-ui;color:#121827}button{font:inherit;padding:.6rem 1rem}small{display:block}</style>
<script defer src="https://accounts.google.com/gsi/client"></script>
${deletionScript(clientId, nonce)}
</head><body><main>
<h1>Delete your ${GAME_NAME} account</h1>
<p>You do not need the game installed. Sign in with the Google account or email address you use in ${GAME_NAME}, then confirm your request.</p>
<p>This permanently deletes your cloud progress, account-linked rewards, private backups, and ${GAME_NAME} leaderboard entries. Your Google account and saves stored only on your devices are not deleted. Independently shared copies of tracks or ghosts are not under our control.</p>
<p>We keep a short-lived request marker while processing the deletion and for about two hours afterward to block old sessions.</p>
<div id="google-sign-in"></div>
<form id="email-form">
<p><label>Email address <input id="email" type="email" autocomplete="email" required></label></p>
<button id="send-code" type="submit">Send sign-in code</button>
</form>
<form id="code-form" hidden>
<p><label>Sign-in code <input id="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" required></label></p>
<button id="verify-code" type="submit">Verify code</button>
</form>
<form id="delete-form" hidden>
<p><label><input type="checkbox" required> I understand that my ${GAME_NAME} cloud data cannot be recovered.</label></p>
<button type="submit" id="confirm-delete">Request account deletion</button>
</form>
<p id="status" role="status" aria-live="polite"></p>
<noscript>JavaScript is required to sign in securely and request deletion.</noscript>
</main></body></html>`
}

function deletionScript(clientId: string, nonce: string): string {
  return `<script nonce="${nonce}">
window.addEventListener('load', () => {
  const status = document.getElementById('status');
  const form = document.getElementById('delete-form');
  const button = document.getElementById('confirm-delete');
  const emailForm = document.getElementById('email-form');
  const codeForm = document.getElementById('code-form');
  let credential;
  let challenge;
  function signedIn(token) {
    if (!token || credential) return;
    credential = token;
    form.hidden = false;
    emailForm.hidden = true;
    codeForm.hidden = true;
    document.getElementById('google-sign-in').hidden = true;
    status.textContent = 'Sign-in completed. Confirm below to proceed.';
  }
  if (window.google?.accounts?.id) {
  google.accounts.id.initialize({
    client_id: ${JSON.stringify(clientId)},
    auto_select: false,
    callback: ({ credential: token }) => signedIn(token),
  });
  google.accounts.id.renderButton(document.getElementById('google-sign-in'), { theme: 'outline', size: 'large' });
  }
${deletionEmailScript()}  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!credential || button.disabled) return;
    button.disabled = true;
    status.textContent = 'Submitting your request…';
    try {
      const reply = await fetch(location.pathname, {
        method: 'POST',
        credentials: 'omit',
        headers: {'Authorization': 'Bearer ' + credential, 'Content-Type': 'application/json'},
        body: JSON.stringify({ confirm: true }),
      });
      if (reply.status !== 202) throw new Error('Request failed');
      credential = undefined;
      form.hidden = true;
      status.textContent = 'Account deletion requested. Sign out of ${GAME_NAME} on your devices. Your Google account itself is not affected.';
    } catch {
      status.textContent = 'The request could not be confirmed. Try again, or reload this page to sign in again.';
      button.disabled = false;
    }
  });
});
</script>`
}

function deletionEmailScript(): string {
  return `  async function emailRequest(action, body) {
    const reply = await fetch(location.pathname.replace(/account-deletion$/, 'auth/email/' + action), {
      method: 'POST', credentials: 'omit', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({ ...body, existingOnly: true }),
    });
    if (!reply.ok) throw new Error('Sign-in failed');
    return reply.json();
  }
  emailForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = document.getElementById('send-code');
    if (submit.disabled) return;
    submit.disabled = true;
    challenge = undefined;
    codeForm.hidden = true;
    try {
      const result = await emailRequest('start', { email: document.getElementById('email').value });
      if (typeof result.challengeId !== 'string') throw new Error('Invalid response');
      challenge = result.challengeId;
      codeForm.hidden = false;
      status.textContent = 'Enter the code sent to your email.';
    } catch {
      status.textContent = 'Could not request a code. Check your email address or try again later.';
    } finally { submit.disabled = false; }
  });
  codeForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = document.getElementById('verify-code');
    if (!challenge || submit.disabled) return;
    submit.disabled = true;
    try {
      const result = await emailRequest('verify', { challengeId: challenge, code: document.getElementById('code').value });
      if (typeof result.accessToken !== 'string' || !result.accessToken.startsWith('tf1a.')) throw new Error('Invalid response');
      challenge = undefined;
      document.getElementById('code').value = '';
      document.getElementById('email').value = '';
      signedIn(result.accessToken);
    } catch {
      status.textContent = 'Could not verify the code. Check it or request another code.';
    } finally { submit.disabled = false; }
  });
`
}
