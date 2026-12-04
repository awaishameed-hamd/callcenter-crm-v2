/**
 * Encrypts or decrypts a file with the app's AES-256-GCM key (database backups).
 *   pg_dump --format=custom "$URL" | node dist/scripts/crypt-file.js encrypt - backup.dump.enc
 *   node dist/scripts/crypt-file.js decrypt backup.dump.enc restored.dump
 * "-" reads from standard input, so a backup never touches the disk unencrypted.
 */
import * as fs from 'fs'
import { assertEncryptionKey, decryptBuffer, writeEncryptedFile, isEncryptedFile } from '../common/crypto/crypto'

if (fs.existsSync('.env')) process.loadEnvFile('.env')
assertEncryptionKey()
const [mode, input, output] = process.argv.slice(2)
if (!['encrypt', 'decrypt'].includes(mode) || !input || !output) {
  console.error('Usage: crypt-file.js encrypt|decrypt <input or -> <output>')
  process.exit(2)
}
const data = fs.readFileSync(input === '-' ? 0 : input)
if (mode === 'encrypt') {
  if (!data.length) { console.error('Nothing to encrypt (empty input).'); process.exit(1) }
  writeEncryptedFile(output, data)
  // Read it back: a backup that cannot be decrypted is no backup
  if (!decryptBuffer(fs.readFileSync(output)).equals(data)) { console.error('Check failed: the encrypted file does not decrypt.'); process.exit(1) }
} else {
  if (!isEncryptedFile(data)) { console.error('Not an encrypted file.'); process.exit(1) }
  fs.writeFileSync(output, decryptBuffer(data), { mode: 0o600 })
}
console.log(`${mode}ed ${data.length} bytes into ${output}`)
