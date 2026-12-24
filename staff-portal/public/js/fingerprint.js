// "Confirm with your fingerprint" pop-up, shown after someone signs with their finger.
// It opens the phone's own fingerprint (or face) prompt through the browser's passkey feature.
// The phone checks the fingerprint itself; the portal only learns that the phone's owner confirmed.
const FP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 11v3a8 8 0 0 1-1.2 4.2"/><path d="M8.5 12a3.5 3.5 0 0 1 7 0v1.5a12 12 0 0 1-.8 4.3"/><path d="M5.6 15.5A9.5 9.5 0 0 0 6 12a6 6 0 0 1 12 0v1"/><path d="M18 17.5c.3-1 .5-2 .6-3"/><path d="M4.3 9.5A8 8 0 0 1 19 7.5"/><path d="M7 4.5A9.9 9.9 0 0 1 17 4.5"/></svg>';

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

export async function phoneHasFingerprint() {
  try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch { return false; }
}

// Asks the phone to confirm, then sends the result to the server. Throws a plain-English error on failure.
async function confirmOnPhone(getChallenge, sendResult) {
  const c = await getChallenge();
  let cred;
  try {
    cred = await navigator.credentials.create({ publicKey: {
      challenge: fromB64url(c.challenge),
      rp: { name: c.rp_name },
      user: { id: fromB64url(c.user_id), name: c.user_name, displayName: c.user_name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      attestation: 'none', timeout: 90000,
    } });
  } catch (e) {
    if (e && e.name === 'NotAllowedError') throw new Error('The fingerprint check was cancelled or timed out. Tap the button and put your finger on your phone’s fingerprint sensor.');
    throw new Error('Your phone could not start the fingerprint check. Please try again.');
  }
  await sendResult({ id: cred.id, client_data: b64url(cred.response.clientDataJSON), attestation: b64url(cred.response.attestationObject) });
}

// Shows the pop-up. Resolves to 'confirmed', 'unavailable' (phone has no fingerprint/face lock) or null (closed).
export function fingerprintPopup({ getChallenge, sendResult, who = 'you' }) {
  return new Promise(async (resolve) => {
    const has = await phoneHasFingerprint();
    const back = document.createElement('div'); back.className = 'fp-back';
    const box = document.createElement('div'); box.className = 'fp-box'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'fp-title');
    const ring = document.createElement('div'); ring.className = 'fp-ring'; ring.innerHTML = FP_SVG;
    const title = document.createElement('h2'); title.id = 'fp-title'; title.textContent = 'Confirm with your fingerprint';
    const text = document.createElement('p');
    const err = document.createElement('div'); err.className = 'alert danger small'; err.hidden = true;
    const go = document.createElement('button'); go.type = 'button'; go.className = 'btn block';
    const alt = document.createElement('button'); alt.type = 'button'; alt.className = 'btn ghost block sm';
    const close = (v) => { back.remove(); resolve(v); };
    const fail = (m) => { err.textContent = m; err.hidden = false; ring.classList.remove('scanning'); go.disabled = false; };
    if (has) {
      text.textContent = 'This is your second signature. Tap the button, then put your thumb on your phone’s fingerprint sensor (or look at it if it uses face unlock). Your fingerprint stays on your phone: we only receive a “confirmed”.';
      go.textContent = 'Use my fingerprint';
      go.onclick = async () => {
        err.hidden = true; go.disabled = true; ring.classList.add('scanning');
        try {
          await confirmOnPhone(getChallenge, sendResult);
          ring.classList.remove('scanning'); ring.classList.add('done');
          title.textContent = 'Fingerprint confirmed'; text.textContent = 'Thank you. Your fingerprint confirmation has been added to your signature.';
          go.remove(); alt.remove();
          setTimeout(() => close('confirmed'), 1400);
        } catch (e) { fail(e.message); }
      };
      alt.textContent = 'My phone has no fingerprint or face lock';
      alt.onclick = () => close('unavailable');
    } else {
      text.textContent = 'This phone or browser cannot do a fingerprint check (it may have no fingerprint or face lock, or it is an old browser). You can still send your form; Management will see that the fingerprint step was not possible. If you can, open the link in Chrome or Safari on a phone with fingerprint unlock instead.';
      go.textContent = 'Continue without fingerprint';
      go.onclick = () => close('unavailable');
      alt.textContent = 'Go back';
      alt.onclick = () => close(null);
    }
    box.append(ring, title, text, err, go, alt);
    back.append(box);
    back.addEventListener('click', (e) => { if (e.target === back && !ring.classList.contains('scanning')) close(null); });
    document.body.append(back);
    go.focus();
  });
}
