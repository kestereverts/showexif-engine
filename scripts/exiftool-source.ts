/** Fetches the ExifTool release that the engine is ported from. Only the parity test and table updates need it. */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const EXIFTOOL_VERSION = '13.70'
const SHA256 = '8595934072836d89a956e565a58c820d8c3e012a0e4d17a2af527d6880eedac5'
const URL_ = `https://github.com/exiftool/exiftool/archive/refs/tags/${EXIFTOOL_VERSION}.tar.gz`
const CACHE = join(import.meta.dirname, '../.cache')

export async function fetchExifTool(): Promise<string> {
  const dir = join(CACHE, `exiftool-${EXIFTOOL_VERSION}`)
  if (existsSync(join(dir, 'exiftool'))) return dir
  mkdirSync(CACHE, { recursive: true })
  const response = await fetch(URL_)
  if (!response.ok) throw new Error(`Could not download ExifTool: HTTP ${response.status} for ${URL_}`)
  const archive = Buffer.from(await response.arrayBuffer())
  const actual = createHash('sha256').update(archive).digest('hex')
  if (actual !== SHA256) throw new Error(`ExifTool checksum mismatch: expected ${SHA256}, got ${actual}`)
  const file = join(CACHE, 'exiftool.tar.gz')
  writeFileSync(file, archive)
  execFileSync('tar', ['xzf', file, '-C', CACHE])
  return dir
}
