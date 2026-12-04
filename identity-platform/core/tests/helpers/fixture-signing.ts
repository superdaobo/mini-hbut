import { createPrivateKey, sign } from 'node:crypto'
import type { Ed25519PublicJwk } from '../../src/api/app/verify.js'

/** 使用 golden fixture 中匹配的 Ed25519 公钥与种子重新签名。 */
export function signWithFixtureKey(
  publicKey: Ed25519PublicJwk,
  seedHex: string,
  canonical: string,
): string {
  const key = createPrivateKey({
    format: 'jwk',
    key: { ...publicKey, d: Buffer.from(seedHex, 'hex').toString('base64url') },
  })
  return sign(null, Buffer.from(canonical, 'utf8'), key).toString('base64url')
}
