/** Loads the WebAssembly that `pnpm build` made, or the file in WASM. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ExifEngine } from '../js/exif.ts'

const root = join(import.meta.dirname, '..')

export async function load(): Promise<ExifEngine> {
  const file = process.env.WASM ?? join(root, 'target/wasm32-unknown-unknown/release/showexif_engine.wasm')
  const engine = await ExifEngine.create(new WebAssembly.Module(readFileSync(file)))
  engine.loadCities(new Uint8Array(readFileSync(join(root, 'data/cities.bin'))))
  return engine
}
