// Renews the sign-in when the 1-hour access token has run out. Requests
// that fail at the same moment share one renewal. Resolves true when a new
// token was saved, false when the user has to sign in again, and null when
// the server could not be reached (keep the sign-in; try again later).
//   getRefreshToken(): string
//   refresh(refreshToken): Promise<{ ok, body }>
//   onRenewed(body): saves body.token / body.refreshToken / body.formNames
export function createRenewer({ getRefreshToken, refresh, onRenewed }) {
  let pending = null;
  return function renew() {
    if (pending) return pending;
    pending = (async () => {
      const rt = getRefreshToken();
      if (!rt) return false;
      try {
        const { ok, body } = await refresh(rt);
        if (!ok || !body || !body.token) return false;
        onRenewed(body);
        return true;
      } catch {
        return null;
      }
    })().finally(() => { pending = null; });
    return pending;
  };
}

// True when the access token has run out or will within 30 seconds, so the
// app renews first instead of sending calls that will all be refused (each
// refused call is a wasted round trip on a slow connection). A token it
// can't read is left for the server to judge.
export function tokenExpiresSoon(token, nowMs = Date.now(), marginMs = 30000) {
  if (!token) return false;
  try {
    const part = token.split(".")[1];
    if (!part) return false;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const { exp } = JSON.parse(atob(b64 + "===".slice((b64.length + 3) % 4)));
    return typeof exp === "number" && exp * 1000 - marginMs <= nowMs;
  } catch {
    return false;
  }
}
