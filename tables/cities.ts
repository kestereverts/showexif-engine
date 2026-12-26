/**
 * Packs ExifTool's Geolocation.dat into data/cities.bin, without losing anything.
 *
 * Runs only when updating ExifTool: node tables/cities.ts <exiftool-dir>
 *
 * Cities are sorted by country, region and subregion, so that neighbours in the file are neighbours on the map.
 * Store numeric differences by column and share name bytes between cities and their subregions.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const [, , dir] = process.argv
if (!dir) throw new Error('usage: node tables/cities.ts <exiftool-dir>')
const raw = readFileSync(`${dir}/lib/Image/ExifTool/Geolocation.dat`)
const header = raw.subarray(0, raw.indexOf(10)).toString()
if (!header.startsWith('Geolocation1.03\t')) throw new Error(`Unknown database version: ${header}`)
const expected = Number(header.split('\t')[1])

interface City {
  lat: number
  lon: number
  country: number
  /** Exponent and first digit, and second digit of the population. */
  population: [number, number]
  region: number
  subregion: number
  zone: number
  feature: number
  name: Buffer
}

let at = raw.indexOf(10, raw.indexOf(10) + 1) + 1
/** Sections end with a line that has four zeros after its first byte, or before its last. */
const isEnd = (line: Buffer) => line.length === 5 && line.includes(Buffer.alloc(4))
const cities: City[] = []
for (;;) {
  if (isEnd(raw.subarray(at, at + 5)) && raw[at + 5] === 10) {
    at += 6
    break
  }
  const end = raw.indexOf(10, at + 13)
  const b = raw.subarray(at, end)
  const n = (i: number) => b[i] as number
  cities.push({
    lat: (n(0) << 12) | (n(1) << 4) | (n(2) >> 4),
    lon: (n(3) << 12) | (n(4) << 4) | (n(2) & 15),
    country: n(5),
    population: [n(6), n(7) >> 4],
    region: ((n(7) & 15) << 8) | n(8),
    subregion: (n(9) << 8) | n(10),
    zone: n(11) | ((n(12) & 0x80) << 1),
    feature: n(12) & 0x3f,
    name: b.subarray(13),
  })
  at = end + 1
}
if (cities.length !== expected) throw new Error(`Found ${cities.length} cities instead of ${expected}`)
function section(): Buffer[] {
  const lines: Buffer[] = []
  while (at < raw.length) {
    const end = raw.indexOf(10, at)
    const line = raw.subarray(at, end)
    at = end + 1
    if (isEnd(line)) break
    lines.push(line)
  }
  return lines
}
const [countries, regions, subregions, zones, features] = [section(), section(), section(), section(), section()]

// Subregions within a region go from south to north, like the cities in them.
const middle = new Map<number, { sum: number; n: number }>()
const key = (c: City) => c.region * 0x10000 + c.subregion
for (const c of cities) {
  const m = middle.get(key(c)) ?? { sum: 0, n: 0 }
  middle.set(key(c), { sum: m.sum + c.lat, n: m.n + 1 })
}
const latitude = (c: City) => {
  const m = middle.get(key(c))
  return m ? m.sum / m.n : 0
}
cities.sort(
  (a, b) =>
    a.country - b.country ||
    a.region - b.region ||
    latitude(a) - latitude(b) ||
    a.subregion - b.subregion ||
    a.lat - b.lat ||
    a.lon - b.lon,
)

// Put each subregion immediately before its first city. Its number tells the reader
// when to expect a new subregion, even if a later city returns to an earlier one.
const numbers = new Map<number, number>()
const names: Buffer[] = []
for (const { subregion, name } of cities) {
  const area = subregions[subregion]
  if (!area) throw new Error(`Missing subregion ${subregion}`)
  if (!numbers.has(subregion)) {
    numbers.set(subregion, numbers.size)
    names.push(area)
  }
  // An empty line reuses the whole name. A leading 1 gives the byte counts to
  // trim from either end. Bias them by 32 so neither byte can be a newline.
  if (!name.length || name[0] === 1) throw new Error('Reserved city name encoding')
  if (area.equals(name)) {
    names.push(Buffer.alloc(0))
  } else {
    const before = area.indexOf(name)
    const after = area.length - before - name.length
    names.push(
      name.length >= 3 && before >= 0 && before < 32 && after < 32 ? Buffer.from([1, 32 + before, 32 + after]) : name,
    )
  }
}

/** Differences from one city to the next, as unsigned bytes: the lowest bytes of all cities first. */
function column(size: number, value: (c: City) => number): Buffer {
  const out = Buffer.alloc(size * cities.length)
  let last = 0
  cities.forEach((c, i) => {
    const d = value(c) - last
    last = value(c)
    const n = (d << 1) ^ (d >> 31)
    for (let k = 0; k < size; k++) out[k * cities.length + i] = (n >> (8 * k)) & 255
  })
  return out
}
const lines = (list: Buffer[]) => Buffer.concat(list.flatMap((l) => [l, Buffer.from('\n')]))
const count = Buffer.alloc(4)
count.writeUInt32LE(cities.length)
const out = Buffer.concat([
  count,
  column(3, (c) => c.lat),
  column(3, (c) => c.lon),
  column(1, (c) => c.country),
  column(2, (c) => c.region),
  column(2, (c) => numbers.get(c.subregion) as number),
  column(2, (c) => c.zone),
  Buffer.from(cities.map((c) => c.population[0])),
  Buffer.from(cities.map((c) => c.population[1])),
  Buffer.from(cities.map((c) => c.feature)),
  // Version 2 interleaves subregions and city names.
  lines([Buffer.from([2, countries.length, regions.length, numbers.size, zones.length, features.length].join(' '))]),
  lines(countries),
  lines(regions),
  lines(zones),
  lines(features),
  lines(names),
])
mkdirSync(new URL('../data', import.meta.url), { recursive: true })
writeFileSync(new URL('../data/cities.bin', import.meta.url), out)
console.log(`${cities.length} cities, ${(out.length / 1000).toFixed(0)} kB`)
