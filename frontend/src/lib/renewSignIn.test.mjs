// Run: node --test src/lib/renewSignIn.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRenewer } from "./renewSignIn.js";

test("renews with the stored refresh token and saves the new sign-in", async () => {
  const saved = [];
  const renew = createRenewer({
    getRefreshToken: () => "r1",
    refresh: async (rt) => ({ ok: true, body: { token: "a2", refreshToken: "r2", formNames: ["FrmSale"], rt } }),
    onRenewed: (b) => saved.push(b),
  });
  assert.equal(await renew(), true);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].token, "a2");
  assert.equal(saved[0].rt, "r1");
});

test("requests that expire together share one renewal", async () => {
  let calls = 0;
  const renew = createRenewer({
    getRefreshToken: () => "r1",
    refresh: async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return { ok: true, body: { token: "a2", refreshToken: "r2" } }; },
    onRenewed: () => {},
  });
  const results = await Promise.all([renew(), renew(), renew()]);
  assert.deepEqual(results, [true, true, true]);
  assert.equal(calls, 1);
  await renew();
  assert.equal(calls, 2, "a later expiry renews again");
});

test("no refresh token or a refused renewal means sign in again", async () => {
  const never = createRenewer({ getRefreshToken: () => "", refresh: async () => { throw new Error("should not call"); }, onRenewed: () => {} });
  assert.equal(await never(), false);
  const refused = createRenewer({ getRefreshToken: () => "r1", refresh: async () => ({ ok: false, body: { error: "ended" } }), onRenewed: () => { throw new Error("must not save"); } });
  assert.equal(await refused(), false);
});

test("no internet during renewal keeps the sign-in (null, not false)", async () => {
  const offline = createRenewer({ getRefreshToken: () => "r1", refresh: async () => { throw new TypeError("Failed to fetch"); }, onRenewed: () => {} });
  assert.equal(await offline(), null);
});

import { tokenExpiresSoon } from "./renewSignIn.js";
const jwt = (exp) => "x." + Buffer.from(JSON.stringify({ exp })).toString("base64url") + ".y";

test("a token that has run out (or will within 30s) counts as expiring", () => {
  const now = 1_800_000_000_000;
  assert.equal(tokenExpiresSoon(jwt(now / 1000 - 10), now), true);
  assert.equal(tokenExpiresSoon(jwt(now / 1000 + 20), now), true);
  assert.equal(tokenExpiresSoon(jwt(now / 1000 + 600), now), false);
});

test("a missing or unreadable token is left to the server to judge", () => {
  assert.equal(tokenExpiresSoon(null, Date.now()), false);
  assert.equal(tokenExpiresSoon("not-a-jwt", Date.now()), false);
});
