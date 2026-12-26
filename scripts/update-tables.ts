/**
 * Regenerates the engine's tag tables, conversion code and city list from the ExifTool release
 * named in exiftool-source.ts. Needs perl. The results are part of the repository, so builds don't.
 */
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fetchExifTool } from './exiftool-source.ts'

const root = join(import.meta.dirname, '..')
const dir = await fetchExifTool()
const json = join(root, '.cache/tables.json')
const tables = join(root, 'tables')
writeFileSync(
  json,
  execFileSync('perl', [join(tables, 'export.pl'), dir], { maxBuffer: 1e9, stdio: ['ignore', 'pipe', 'ignore'] }),
)
execFileSync('node', [join(tables, 'pack.ts'), json], { stdio: 'inherit' })
execFileSync('node', [join(tables, 'cities.ts'), dir], { stdio: 'inherit' })
