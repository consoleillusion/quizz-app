// Makes an Ed25519 key pair for sqld: writes the public key to the path given
// (sqld checks tokens with it) and prints a read-write token for SRS_DATABASE_TOKEN.
// The private key is not kept; run this again to replace both.
//   bun deploy/make-sqld-token.ts ~/.config/sqld/sqld.pub.pem > ~/.config/sqld/token
import { generateKeyPairSync, sign } from "node:crypto"
import { writeFileSync } from "node:fs"

function b64url(data: Buffer | string): string {
  // Purpose: encode bytes as base64url without padding, as JWTs require
  return Buffer.from(data).toString("base64url")
}

function main(pubPath: string | undefined): void {
  // Purpose: write the public key and print a token signed by its private key
  if (!pubPath) throw new Error("usage: bun deploy/make-sqld-token.ts <public-key.pem>")
  const { publicKey, privateKey } = generateKeyPairSync("ed25519")
  writeFileSync(pubPath, publicKey.export({ type: "spki", format: "pem" }))
  const head = b64url(JSON.stringify({ alg: "EdDSA", typ: "JWT" }))
  const body = b64url(JSON.stringify({ a: "rw", iat: Math.floor(Date.now() / 1000) }))
  const sig = b64url(sign(null, Buffer.from(`${head}.${body}`), privateKey))
  console.log(`${head}.${body}.${sig}`)
}

main(process.argv[2])
