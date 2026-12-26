/**
 * Compares what the engine reads with what the original ExifTool reads, for the metadata of some 7,100 camera models:
 * https://exiftool.org/sample_images.html. Downloads 150 MB into .cache/samples the first time.
 * Needs `perl` and `tar` on the PATH, and a built engine (`pnpm build`).
 * Other files can be compared too: put them in folders in a folder, and name that.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import {
  ABOUT_THE_DISK,
  Differences,
  debugging,
  type Expected,
  engine,
  LAST_DIGIT,
  perl,
  plainThumbnail,
  READ,
  type Report,
  root,
  temporary,
} from './parity-shared.ts'

const SITE = 'https://exiftool.org/'
const own = process.argv[2]
const samples = own ?? join(root, '.cache/samples')

const pixels = '6a 7Pro 7a 8 8Pro 8a 9 9Pro 9ProFold 9a 10 10ProXL 10a'.split(' ')
const EXPECTED: Expected[] = [
  ABOUT_THE_DISK,
  LAST_DIGIT,
  debugging(
    'Google',
    pixels.map((p) => `Google/GooglePixel${p}.jpg`),
  ),
  debugging('Qualcomm', ['HP/HP_iPAQ_VoiceMessenger.jpg']),
  plainThumbnail('Leica/LeicaR9-DigitalBackDMR.jpg', 47952),
]

/** Runs the jobs, a few at a time. */
async function each<T>(list: T[], job: (item: T) => Promise<void>, workers: number) {
  const rest = list[Symbol.iterator]()
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (const item of rest) await job(item)
    }),
  )
}
async function get(url: string): Promise<Buffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not download ${url}: HTTP ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}
async function download(archive: string) {
  const folder = join(samples, archive.replace('.tar.gz', ''))
  if (existsSync(folder)) return
  const file = join(temporary, archive)
  writeFileSync(file, await get(SITE + archive))
  // Under another name first, so that a run that stops halfway is not taken for a complete one.
  mkdirSync(`${folder}.part`, { recursive: true })
  execFileSync('tar', ['xzf', file, '-C', `${folder}.part`])
  renameSync(`${folder}.part`, folder)
}
if (!own) {
  mkdirSync(samples, { recursive: true })
  const page = (await get(`${SITE}sample_images.html`)).toString('latin1')
  await each([...new Set(page.match(/[\w-]+\.tar\.gz/g))], download, 3)
}

let files = 0
let same = 0
const differences = new Differences(EXPECTED)
const folders = readdirSync(samples, { withFileTypes: true })
  .filter((f) => f.isDirectory() && f.name !== 'json' && f.name !== 'archives')
  .map((f) => f.name)
await each(
  folders,
  async (folder) => {
    const reports = JSON.parse((await perl([...READ, '-r', join(samples, folder)])).toString() || '[]')
    for (const want of reports as (Report & { SourceFile: string })[]) {
      const path = want.SourceFile
      const name = path.split('/').pop() ?? path
      const got = (JSON.parse(engine.read(new Uint8Array(readFileSync(path)), name)) as Report[])[0] ?? {}
      files++
      if (differences.compare(`${folder}/${name}`, want, got)) same++
    }
  },
  Math.min(4, availableParallelism()),
)
rmSync(temporary, { recursive: true })
console.log(`${files} files, ${differences.tags} tags; nothing unexpected in ${same} files`)
// Other files needn't have all that is expected of the samples.
differences.print('Tags', !own)
