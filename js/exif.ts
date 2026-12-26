/** The metadata reader: a Rust port of ExifTool, compiled to WebAssembly. Works in workers and in Node. */

interface Exports {
  memory: WebAssembly.Memory
  /** Room for this many bytes. The function that they are passed to takes them over. */
  reserve(length: number): number
  /** Where the bytes are that the last call returned. */
  output(): number
  release(): void
  load_cities(at: number, length: number): number
  read(file: number, length: number, name: number, nameLength: number): number
  wants_cities(): number
  extract(file: number, length: number, name: number, nameLength: number, tag: number, tagLength: number): number
  picture(file: number, length: number): number
  /** The size of the copy, or minus the size of an error message. */
  clean(file: number, length: number, name: number, nameLength: number): number
  major_city(lat: number, lon: number): number
}
type Bytes = Uint8Array<ArrayBuffer>

/** WebAssembly memory never shrinks, so start over after a very large file. */
const LARGE = 512 * 1024 * 1024

export class ExifEngine {
  readonly #module: WebAssembly.Module
  #exports: Exports
  #cities: Uint8Array | null = null

  private constructor(module: WebAssembly.Module, exports: Exports) {
    this.#module = module
    this.#exports = exports
  }

  static async create(module: WebAssembly.Module): Promise<ExifEngine> {
    const { exports } = await WebAssembly.instantiate(module)
    return new ExifEngine(module, exports as unknown as Exports)
  }

  get hasCities() {
    return this.#cities !== null
  }
  loadCities(list: Uint8Array) {
    if (!this.#exports.load_cities(...this.#send(list))) throw new Error('The list of cities is damaged')
    this.#cities = list
  }

  /** All tags, as ExifTool's `-json -long -hex -G0:1:4 -a -u -struct -api geolocation` prints them. */
  read(file: Uint8Array, name: string): string {
    return new TextDecoder().decode(this.#run((e) => e.read(...this.#send(file), ...this.#text(name))))
  }
  /** Whether the file that was read last names a place that needs the list of cities. */
  get wantsCities() {
    return Boolean(this.#exports.wants_cities())
  }
  /** An embedded picture, such as PreviewImage. Empty if there is none. */
  extract(file: Uint8Array, name: string, tag: string): Bytes {
    return this.#run((e) => e.extract(...this.#send(file), ...this.#text(name), ...this.#text(tag)))
  }
  /** The flattened picture of a Photoshop file, as PNG. Empty if the file has none. */
  picture(file: Uint8Array): Bytes {
    return this.#run((e) => e.picture(...this.#send(file)))
  }
  /** A copy without metadata. The picture is the same, byte for byte. */
  clean(file: Uint8Array, name: string): Bytes {
    let failed = false
    const result = this.#run((e) => {
      const n = e.clean(...this.#send(file), ...this.#text(name))
      failed = n <= 0
      return Math.abs(n)
    })
    if (failed) throw new Error(`${new TextDecoder().decode(result)}.`)
    return result
  }
  /** Name and distance in km of the nearest city with over 300,000 people. */
  majorCity(lat: number, lon: number): { city: string; distance: number } | null {
    const text = new TextDecoder().decode(this.#run((e) => e.major_city(lat, lon)))
    const space = text.indexOf(' ')
    return space < 0 ? null : { city: text.slice(space + 1), distance: Number(text.slice(0, space)) }
  }

  #send(bytes: Uint8Array): [number, number] {
    const at = this.#exports.reserve(bytes.length)
    new Uint8Array(this.#exports.memory.buffer, at, bytes.length).set(bytes)
    return [at, bytes.length]
  }
  #text(text: string) {
    return this.#send(new TextEncoder().encode(text))
  }
  #run(call: (exports: Exports) => number): Bytes {
    try {
      const length = call(this.#exports)
      const result = new Uint8Array(this.#exports.memory.buffer, this.#exports.output(), length).slice()
      this.#exports.release()
      if (this.#exports.memory.buffer.byteLength > LARGE) this.#restart()
      return result
    } catch (error) {
      // After a crash the memory cannot be trusted. The file may be fine: a gap in the engine ends up here too.
      this.#restart()
      throw new Error('We could not read this file. It may be damaged, or of a kind we do not know yet.', {
        cause: error,
      })
    }
  }
  #restart() {
    this.#exports = new WebAssembly.Instance(this.#module).exports as unknown as Exports
    if (this.#cities) this.loadCities(this.#cities)
  }
}
