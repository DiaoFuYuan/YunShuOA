import forge from "node-forge";

export function rsaOaepSha256EncryptFallback(plaintext: string, publicKeyPem: string): string {
  const publicKey = forge.pki.publicKeyFromPem(publicKeyPem) as forge.pki.rsa.PublicKey;
  const encrypted = publicKey.encrypt(forge.util.encodeUtf8(plaintext), "RSA-OAEP", {
    md: forge.md.sha256.create(),
    mgf1: { md: forge.md.sha256.create() },
  });
  return forge.util.encode64(encrypted);
}
