// Checks an OpenSSH signature (`ssh-keygen -Y sign`, the "SSHSIG" format) made with an Ed25519 key, with no
// dependencies. This is how the release's SHA256SUMS is signed (scripts/dist.sh) and what scripts/install.sh checks with
// `ssh-keygen -Y verify`. Format: https://github.com/openssh/openssh-portable/blob/master/PROTOCOL.sshsig

import { createHash, createPublicKey, verify } from "node:crypto";

const MAGIC = Buffer.from("SSHSIG");
const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");

class Reader {
  constructor(buf) {
    this.buf = buf;
    this.at = 0;
  }
  raw(n) {
    if (this.at + n > this.buf.length) throw new Error("the signature is cut short");
    const out = this.buf.subarray(this.at, this.at + n);
    this.at += n;
    return out;
  }
  u32() {
    return this.raw(4).readUInt32BE(0);
  }
  string() {
    return this.raw(this.u32());
  }
}

function sshString(b) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(b.length, 0);
  return Buffer.concat([len, b]);
}

/** The 32 key bytes of an `ssh-ed25519 AAAA… comment` line. */
export function ed25519FromAuthorizedKey(line) {
  const parts = String(line).trim().split(/\s+/);
  if (parts[0] !== "ssh-ed25519" || !parts[1]) throw new Error("not an ssh-ed25519 public key");
  const r = new Reader(Buffer.from(parts[1], "base64"));
  if (r.string().toString() !== "ssh-ed25519") throw new Error("not an ssh-ed25519 public key");
  const key = r.string();
  if (key.length !== 32) throw new Error("an ssh-ed25519 key has 32 bytes");
  return Buffer.from(key);
}

function unarmor(text) {
  const s = String(text);
  const begin = "-----BEGIN SSH SIGNATURE-----";
  const end = "-----END SSH SIGNATURE-----";
  const i = s.indexOf(begin);
  const j = s.indexOf(end);
  if (i < 0 || j < i) throw new Error("not an SSH signature");
  return Buffer.from(s.slice(i + begin.length, j).replace(/\s+/g, ""), "base64");
}

/**
 * True when `signatureText` is a valid SSHSIG over `message`, in `namespace`, by the Ed25519 key `trustedKey`
 * (32 bytes). The key inside the signature must be that same key: a signature by any other key is refused.
 */
export function verifySshSig({ message, signatureText, namespace, trustedKey }) {
  const r = new Reader(unarmor(signatureText));
  if (!r.raw(6).equals(MAGIC)) throw new Error("not an SSH signature");
  if (r.u32() !== 1) throw new Error("unsupported SSH signature version");
  const pub = new Reader(r.string());
  if (pub.string().toString() !== "ssh-ed25519") throw new Error("the release must be signed with an Ed25519 key");
  const signer = pub.string();
  const ns = r.string();
  const reserved = r.string();
  const hashAlg = r.string().toString();
  const sigBlob = new Reader(r.string());
  if (sigBlob.string().toString() !== "ssh-ed25519") throw new Error("the release must be signed with an Ed25519 key");
  const sig = sigBlob.string();

  if (!signer.equals(trustedKey)) return false;
  if (ns.toString() !== namespace) return false;
  if (hashAlg !== "sha512" && hashAlg !== "sha256") throw new Error(`unsupported hash ${hashAlg}`);

  const digest = createHash(hashAlg).update(message).digest();
  const signed = Buffer.concat([MAGIC, sshString(ns), sshString(reserved), sshString(Buffer.from(hashAlg)), sshString(digest)]);
  const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519, trustedKey]), format: "der", type: "spki" });
  return verify(null, signed, key, sig);
}
