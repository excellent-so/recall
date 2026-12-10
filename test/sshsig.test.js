import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { RELEASE_KEY } from "../src/download.js";
import { ed25519FromAuthorizedKey, verifySshSig } from "../src/sshsig.js";
import { cleanup, makeKey, NS, sign, tmp } from "./helpers.js";

after(cleanup);

test("a signature by the trusted key, in the release namespace, verifies", () => {
  const key = makeKey();
  const file = join(tmp(), "SHA256SUMS");
  writeFileSync(file, "abc  engine\n");
  const sig = sign(key.keyFile, file);
  const trustedKey = ed25519FromAuthorizedKey(key.pubLine);
  assert.equal(verifySshSig({ message: Buffer.from("abc  engine\n"), signatureText: sig, namespace: NS, trustedKey }), true);
  // the message changed
  assert.equal(verifySshSig({ message: Buffer.from("abd  engine\n"), signatureText: sig, namespace: NS, trustedKey }), false);
  // another namespace
  assert.equal(verifySshSig({ message: Buffer.from("abc  engine\n"), signatureText: sig, namespace: "file", trustedKey }), false);
});

test("a valid signature by any other key is refused", () => {
  const signer = makeKey();
  const other = makeKey();
  const file = join(tmp(), "SHA256SUMS");
  writeFileSync(file, "abc  engine\n");
  const sig = sign(signer.keyFile, file);
  const trustedKey = ed25519FromAuthorizedKey(other.pubLine);
  assert.equal(verifySshSig({ message: Buffer.from("abc  engine\n"), signatureText: sig, namespace: NS, trustedKey }), false);
});

test("garbage is an error, not a pass", () => {
  const trustedKey = ed25519FromAuthorizedKey(RELEASE_KEY);
  assert.equal(trustedKey.length, 32);
  assert.throws(() => verifySshSig({ message: Buffer.from("x"), signatureText: "nope", namespace: NS, trustedKey }));
});
