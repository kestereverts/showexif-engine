/**
 * Packs the JSON from export.pl into one compact binary for the engine, and generates the constants that both sides
 * share. Code opens a table by its constant, so one that is missing here doesn't compile.
 *
 *   node tables/pack.ts <tables.json>
 *
 * The binary has these sections: strings, table names, tables, values, structures, globals, code. Each is a count, the
 * size of each entry, and the entries. All numbers are in groups of 7 bits, the lowest first. Strings are sorted, so
 * that their numbers have the same order, and so are the tags of a table and the keys of a hash. Those are stored as the
 * difference from the one before.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Node, Parser } from './parse.ts'

type Json = null | number | string | Json[] | { [key: string]: Json }
interface Code {
  name: string
  native?: boolean
  pkg: string
  text: string
  outer: Record<string, Json>
  calls: Record<string, number>
  vars: Record<string, string>
}
interface Source {
  version: string
  tables: Record<string, { attrs: Record<string, Json>; tags: [string, boolean, Record<string, Json>[]][] }>
  structs: Record<string, Record<string, Json>>
  shared: Record<string, Json>
  code: Record<string, Code>
  globals: Record<string, Json>
}
const source = JSON.parse(readFileSync(process.argv[2] ?? '.cache/tables.json', 'utf8')) as Source
const out = join(import.meta.dirname, '../data')

// ---------------------------------------------------------------- shared constants
const OPS = [
  'undef',
  'int',
  'float',
  'str',
  'concat',
  'list',
  'lexs',
  'lexa',
  'lexh',
  'mys',
  'mya',
  'myh',
  'globs',
  'globa',
  'globh',
  'topic',
  'capture',
  'error',
  'sorta',
  'sortb',
  'derefs',
  'derefa',
  'derefh',
  'index',
  'elem',
  'slice',
  'hslice',
  'lslice',
  'lastindex',
  'refof',
  'anonarr',
  'anonhash',
  'anonsub',
  'assign',
  'opassign',
  'and',
  'or',
  'dor',
  'not',
  'cond',
  'neg',
  'bitnot',
  'inc',
  'add',
  'sub',
  'mul',
  'div',
  'mod',
  'pow',
  'cat',
  'repeat',
  'lt',
  'gt',
  'le',
  'ge',
  'eq',
  'ne',
  'cmp',
  'slt',
  'sgt',
  'sle',
  'sge',
  'seq',
  'sne',
  'scmp',
  'band',
  'bor',
  'bxor',
  'shl',
  'shr',
  'range',
  'xor',
  'match',
  'subst',
  'trans',
  'qr',
  'call',
  'native',
  'callref',
  'builtin',
  'method',
  'sort',
  'map',
  'grep',
  'block',
  'if',
  'while',
  'foreach',
  'return',
  'next',
  'last',
  'local',
  'eval',
  'do',
  'wantarray',
  'bare',
  'funcref',
  'nativeref',
  'die',
] as const
const BUILTINS = [
  'sprintf',
  'split',
  'shift',
  'defined',
  'unpack',
  'length',
  'join',
  'substr',
  'int',
  'push',
  'exp',
  'abs',
  'ref',
  'pack',
  'ord',
  'lc',
  'log',
  'keys',
  'uc',
  'pos',
  'reverse',
  'delete',
  'hex',
  'ucfirst',
  'chr',
  'sqrt',
  'scalar',
  'pop',
  'gmtime',
  'localtime',
  'atan2',
  'splice',
  'unshift',
  'oct',
  'sin',
  'cos',
  'index',
  'rindex',
  'exists',
  'values',
  'undef',
  'warn',
  'lcfirst',
  'quotemeta',
  'time',
  'print',
] as const
/** Functions that Rust provides. Everything else that conversions call is compiled from ExifTool. */
const NATIVES = [
  'Decode',
  'Encode',
  'Options',
  'Warn',
  'Error',
  'FoundTag',
  'HandleTag',
  'GetValue',
  'ExtractBinary',
  'SetByteOrder',
  'GetByteOrder',
  'ToggleByteOrder',
  'Get8u',
  'Get8s',
  'Get16u',
  'Get16s',
  'Get32u',
  'Get32s',
  'Get64u',
  'GetFloat',
  'GetDouble',
  'GetRational64u',
  'GetRational64s',
  'Set16u',
  'Set32u',
  'ReadValue',
  'GetTagTable',
  'GetGroup',
  'SetFileType',
  'OverrideFileType',
  'IsUTF8',
  'MakeTiffHeader',
  'GetTagName',
  'SetPriorityDir',
  'VPrint',
  'HDump',
  'ExtractImage',
  'RebuildTIFF',
  'ExtractMPImages',
  'ReadHiddenData',
  'timegm',
  'timelocal',
  'DecodeBase64',
  'EncodeBase64',
  'NextTagKey',
  'GroupMatches',
  'FindValue',
  'ProcessBinaryPLIST',
  'GetGUID',
  'ParseItemLocation',
  'ParseItemInfoEntry',
  'ParseItemPropAssoc',
  'ParseContentDescribes',
  'CalcRotation',
  'ReadODD',
  'FixOffsets',
  'EEWarn',
  'ProcessXMP',
  'ConvertDateTime',
  'TimeNow',
  'Nothing',
  'BuildCompositeTags',
  'GetTagInfo',
  'FindEntry',
  'ConvertFileName',
  'ExtractInfo',
  'DeleteTag',
  'ProcessDirectory',
  'SetARW',
  'Decipher',
] as const
const ALIAS: Record<string, (typeof NATIVES)[number]> = {
  'Time::Local::timegm': 'timegm',
  'Time::Local::timelocal': 'timelocal',
  TimeLocal: 'timelocal',
  ProcessGPSLog: 'Nothing',
  SetWarning: 'Nothing',
  ReverseLookup: 'Nothing',
  CheckXMP: 'Nothing',
  WriteXMP: 'Nothing',
  ParseArguments: 'Nothing',
  new: 'Nothing',
  DoAutoLoad: 'Nothing',
  Sanitize: 'Nothing',
  ShiftTime: 'Nothing',
  AddTagToTable: 'Nothing',
  GetLangInfo: 'Nothing',
  WriteValue: 'Nothing',
  GetTagID: 'Nothing',
  Add: 'Nothing',
  getgrgid: 'Nothing',
  getpwuid: 'Nothing',
}
/** Variables that code strings expect in scope, at fixed slots. `$et` is another name for `$self`. */
const ENV = [
  '$self',
  '$val',
  '@val',
  '@prt',
  '@raw',
  '%val',
  '$valPt',
  '$format',
  '$count',
  '$tag',
  '$size',
  '$start',
  '$base',
  '$valuePtr',
  '$dirData',
  '$subdirStart',
  '$dataPt',
  '$dataPos',
  '$dirStart',
  '$entry',
  '$varSize',
  '$increment',
  '$pos',
  '$valEnd',
  '$wFlag',
  '$tagInfo',
  '$dirInfo',
  '@grps',
  '$priority',
  '$subdirDataPt',
  '$dirName',
  '$index',
  '$dirEnd',
  '$offset',
  '$subSize',
  '$dirLen',
  '$dataLen',
  '$subdirBase',
  '$newBase',
  '$more',
  '$nextIndex',
  '$tagTablePtr',
  '$unknown',
  '$tagID',
  '$type',
] as const
type FieldType = 's' | 'i' | 'c' | 'v' | 'b'
const FIELDS: Record<string, FieldType> = {
  Name: 's',
  Description: 's',
  Group0: 's',
  Group1: 's',
  Format: 's',
  FlatName: 's',
  Namespace: 's',
  ByteOrder: 's',
  DataTag: 's',
  KeysID: 's',
  LangCode: 's',
  WriteType: 's',
  AllowGroup: 's',
  MediaType: 's',
  Priority: 'i',
  Mask: 'i',
  BitShift: 'i',
  BitsPerWord: 'i',
  BitsTotal: 'i',
  FixedSize: 'i',
  OffsetPair: 'i',
  Count: 'i',
  Struct: 'i',
  Unknown: 'i',
  Condition: 'c',
  RawConv: 'c',
  ValueConv: 'c',
  PrintConv: 'c',
  Hook: 'c',
  ChangeBase: 'c',
  WrongBase: 'c',
  IsOffset: 'c',
  FormatCount: 'c',
  Relist: 'v',
  Require: 'v',
  Desire: 'v',
  Inhibit: 'v',
  SubDoc: 'v',
  List: 'v',
  SetGroups: 'v',
  JUMBF_Suffix: 'v',
  IsOffsetValue: 'i',
  Binary: 'b',
  ConvertBinary: 'b',
  PrintHex: 'b',
  Avoid: 'b',
  SetBase: 'b',
  LookAhead: 'b',
  MakerNotes: 'b',
  EntryBased: 'b',
  NotIFD: 'b',
  LeicaTrailer: 'b',
  IsPhaseOne: 'b',
  PossiblePreview: 'b',
  Flat: 'b',
  Validate: 'b',
  SubIFD: 'b',
  ReadFromRAF: 'b',
  TruncateOK: 'b',
  LongBinary: 'b',
  LargeTag: 'b',
  PSRaw: 'b',
  BlockExtract: 'b',
  FixCount: 'b',
  Compressible: 'b',
  Encoding: 'b',
  AdjustSize: 'b',
  CompressedPLIST: 'b',
  NonStandard: 'b',
  PanasonicHack: 'b',
  DontRead: 'b',
  MakerPreview: 'b',
  NotFlat: 'b',
  AutoSplit: 'b',
  NoSubStruct: 'b',
  IncludeLengthBytes: 'b',
  IsImageData: 'b',
  BinaryData: 'b',
  RawJoin: 'b',
  Writable: 'b',
  LangAlt: 'b',
  AddUnits: 'b',
  Drop: 'b',
  IsDefault: 'b',
  StaticGroup1: 'b',
  SubDirectory: 'b',
  // SubDirectory
  TagTable: 'i',
  ProcessProc: 's',
  DirName: 's',
  Order: 's',
  Start: 'c',
  StartAt: 'i',
  ShiftTo: 'i',
  Base: 'c',
  OffsetPt: 'c',
  Valid: 'c',
  FixOffsets: 'c',
  MaxSubdirs: 'i',
  DecryptStart: 'i',
  DirOffset: 'i',
  FixBase: 'i',
  IgnoreProp: 'v',
  DirEntryBased: 'b',
  RelativeBase: 'b',
  HasData: 'b',
  Pruned: 'b',
  Multi: 'b',
  AutoFix: 'b',
  Magic: 's',
}
const FIELD_NAMES = Object.keys(FIELDS)
const IGNORED_FIELDS = new Set([
  'PutFirst',
  'FixFormat',
  'NestedHtmlDump',
  'Deletable',
  'WritePseudo',
  'WriteNothing',
  'KeepWhenDeleteAll',
  'Terminator',
  'IsProtobuf',
  'Subdirectory',
  'DelValue',
  'Prinonv',
  'FakeTag',
  'NotRealPair',
  'Note',
  'NOTES',
  'CanCreate',
  'Protectd',
  'Resource',
  'PreservePadding',
])
const op = (name: (typeof OPS)[number]) => OPS.indexOf(name)

// ---------------------------------------------------------------- byte writer
class Bytes {
  data: number[] = []
  u8(n: number) {
    this.data.push(n & 255)
  }
  /** LEB128 */
  u(n: number | bigint) {
    let v = BigInt(n)
    if (v < 0n) throw new Error(`negative varint ${n}`)
    do {
      const byte = Number(v & 127n)
      v >>= 7n
      this.data.push(v ? byte | 128 : byte)
    } while (v)
  }
  i(n: number | bigint) {
    const v = BigInt(n)
    this.u(v < 0n ? -v * 2n - 1n : v * 2n)
  }
  f(n: number) {
    this.data.push(...new Uint8Array(new Float64Array([n]).buffer))
  }
  add(other: Bytes) {
    for (const b of other.data) this.data.push(b)
  }
}

// ---------------------------------------------------------------- pools
/** Strings get their final number only after a first pass has seen them all. */
const seen = new Set<string>()
let order: Map<string, number> | null = null
const str = (s: string): number => {
  if (order) return order.get(s) as number
  seen.add(s)
  return 0
}
/** Writes the numbers of keys in order, and returns the entries in that order. The last of equal keys wins. */
function sortedKeys<T>(b: Bytes, entries: (readonly [string, T])[]): [string, T][] {
  const unique = [...new Map(entries)]
  if (order) unique.sort((x, y) => str(x[0]) - str(y[0]))
  b.u(unique.length)
  let last = 0
  for (const [k] of unique) {
    const n = str(k)
    b.u(n - last)
    last = n
  }
  return unique
}
class Pool<K> {
  readonly ids = new Map<K, number>()
  readonly items: K[] = []
  id(key: K): number {
    let n = this.ids.get(key)
    if (n === undefined) {
      n = this.items.length
      this.ids.set(key, n)
      this.items.push(key)
    }
    return n
  }
}
let values = new Pool<string>()
let codes = new Pool<string>()
let structs = new Pool<string>()
let globals = new Pool<string>()
let globalValues = new Map<string, Json>()
const problems = new Set<string>()

/** Structurally equal hashes share one entry. */
const canonical = new Map<string, string>()
const byContent = new Map<string, string>()
for (const [id, value] of Object.entries(source.shared)) {
  const text = JSON.stringify(value)
  const same = byContent.get(text)
  if (same) canonical.set(id, same)
  else {
    byContent.set(text, id)
    canonical.set(id, id)
  }
}

const isObject = (v: Json): v is { [key: string]: Json } => typeof v === 'object' && v !== null && !Array.isArray(v)
const nativeId = (name: string): number => {
  const short = name.replace(/^.*::/, '')
  return NATIVES.indexOf((ALIAS[name] ?? ALIAS[short] ?? short) as (typeof NATIVES)[number])
}

function writeValue(b: Bytes, v: Json) {
  if (v === null) b.u8(0)
  else if (typeof v === 'number') {
    b.u8(1)
    b.i(v)
  } else if (typeof v === 'string') {
    b.u8(2)
    b.u(str(v))
  } else if (isObject(v)) {
    if ('n' in v) {
      b.u8(3)
      b.f(Number(v.n))
    } else if ('r' in v) {
      b.u8(4)
      b.u(values.id(canonical.get(String(v.r)) as string))
    } else if ('c' in v) {
      const code = source.code[String(v.c)] as Code
      if (code.native || nativeId(code.name) >= 0) {
        b.u8(7)
        const n = nativeId(code.name)
        if (n < 0) problems.add(`no native for ${code.name}`)
        b.u(Math.max(0, n))
      } else {
        b.u8(5)
        b.u(codes.id(String(v.c)))
      }
    } else {
      b.u8(6)
      writeValue(b, v.s as Json)
    }
  } else throw new Error('unexpected value')
}

// ---------------------------------------------------------------- code
class Emitter {
  readonly b = new Bytes()
  readonly code: Code
  slots = 0
  scopes: Map<string, number>[] = [new Map()]
  /** Variables taken from the enclosing sub: outer slot → own slot. */
  readonly captured: [number, number][] = []
  readonly parent: Emitter | null
  constructor(code: Code, parent: Emitter | null = null) {
    this.code = code
    this.parent = parent
  }
  op(name: (typeof OPS)[number]) {
    const n = op(name)
    if (n < 0) throw new Error(`no op ${name}`)
    this.b.u8(n)
  }
  find(name: string): number | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const slot = this.scopes[i]?.get(name)
      if (slot !== undefined) return slot
    }
    if (this.parent) {
      const outer = this.parent.find(name)
      if (outer !== undefined) {
        const slot = this.slots++
        this.scopes[0]?.set(name, slot)
        this.captured.push([outer, slot])
        return slot
      }
    }
    return undefined
  }
  declare(name: string): number {
    const slot = this.slots++
    this.scopes.at(-1)?.set(name, slot)
    return slot
  }
  scoped(run: () => void) {
    this.scopes.push(new Map())
    run()
    this.scopes.pop()
  }
  body(nodes: Node[]) {
    this.op('block')
    this.b.u(nodes.length)
    this.scoped(() => {
      for (const n of nodes) this.node(n)
    })
  }
  optional(n: Node | null | undefined) {
    if (n) this.node(n)
    else this.op('undef')
  }
  list(items: Node[]) {
    this.b.u(items.length)
    for (const n of items) this.node(n)
  }
  sigilOp(kind: 'lex' | 'my' | 'glob' | 'deref', sigil: string) {
    this.op(`${kind}${sigil === '$' ? 's' : sigil === '@' ? 'a' : 'h'}` as (typeof OPS)[number])
  }
  variable(name: string): unknown {
    const sigil = name[0] as string
    const bare = name.slice(1).replace(/^.*::([ab])$/, '$1')
    if (/^[ab]$/.test(bare) && name.includes('::')) return this.op(bare === 'a' ? 'sorta' : 'sortb')
    if (/^\$\d+$/.test(name)) {
      this.op('capture')
      this.b.u(Number(bare))
      return
    }
    const slot = this.find(name === '$et' && this.find('$et') === undefined ? '$self' : name)
    if (slot !== undefined) {
      this.sigilOp('lex', sigil)
      this.b.u(slot)
      return
    }
    if (name === '$_') return this.op('topic')
    if (name === '$&') {
      this.op('capture')
      this.b.u(0)
      return
    }
    if (name === '$@') return this.op('error')
    if (name === '$a') return this.op('sorta')
    if (name === '$b') return this.op('sortb')
    if (name === '$"') return this.node({ k: 'str', v: ' ' })
    if (name === '$^O' || name === '$^W' || name === '$/') return this.node({ k: 'str', v: 'linux' })
    let key: string
    let value: Json
    if (name in this.code.outer) {
      const v = this.code.outer[name] as Json
      key = isObject(v) && 'r' in v ? `r${v.r}` : `${this.code.pkg}:${name}`
      value = v
    } else {
      key = this.code.vars[name] ?? (name.includes('::') ? name : `${sigil}${this.code.pkg}::${bare}`)
      value = source.globals[key] ?? null
      if (value === null && !globalValues.has(key)) problems.add(`unset global ${key} in ${this.code.name}`)
    }
    globalValues.set(key, value)
    this.sigilOp('glob', sigil)
    this.b.u(globals.id(key))
  }
  /** Splits "text $var text" into parts. Regexes keep their escapes, strings resolve them. */
  interpolate(text: string, regex: boolean): Node[] {
    const parts: Node[] = []
    let plain = ''
    let mode = ''
    let once = ''
    const push = (n: Node) => {
      let node = n
      if (mode) node = { k: 'call', name: { Q: 'quotemeta', U: 'uc', L: 'lc' }[mode] as string, args: [node] }
      if (once) node = { k: 'call', name: once === 'u' ? 'ucfirst' : 'lcfirst', args: [node] }
      once = ''
      parts.push(node)
    }
    const flush = () => {
      if (plain) push({ k: 'str', v: plain })
      plain = ''
    }
    for (let i = 0; i < text.length; ) {
      const c = text[i] as string
      if (c === '\\') {
        const n = text[i + 1] ?? ''
        if (/[QULE]/.test(n)) {
          flush()
          mode = n === 'E' ? '' : n
          i += 2
        } else if (!regex && (n === 'u' || n === 'l')) {
          flush()
          once = n
          i += 2
        } else if (regex) {
          plain += c + n
          i += 2
        } else {
          const m = /^\\(?:x\{([\da-f]+)\}|x([\da-f]{1,2})|([0-7]{1,3})|(?!c.)(.)|c(.))/is.exec(
            text.slice(i),
          ) as RegExpExecArray
          i += m[0].length
          if (m[1] ?? m[2]) plain += String.fromCharCode(Number.parseInt((m[1] ?? m[2]) as string, 16))
          else if (m[3]) plain += String.fromCharCode(Number.parseInt(m[3], 8))
          else if (m[5]) plain += String.fromCharCode(m[5].toUpperCase().charCodeAt(0) ^ 64)
          else
            plain +=
              ({ n: '\n', t: '\t', r: '\r', f: '\f', e: '\x1b', a: '\x07', b: '\b' } as Record<string, string>)[
                m[4] as string
              ] ?? m[4]
        }
      } else if (
        c === '$' &&
        /^\$(?:[\w{$&]|::)/.test(text.slice(i)) &&
        !(regex && /^\$(?:$|[)|])/.test(text.slice(i)))
      ) {
        flush()
        const p = new Parser(text)
        p.at = i
        let n = p.variableInString(regex)
        if (n.k === 'var' && n.name === '$') n = { k: 'str', v: '$' }
        i = p.at
        push(n)
      } else if (c === '@' && /^@[{$A-Za-z_]/.test(text.slice(i))) {
        flush()
        const p = new Parser(text)
        p.at = i
        const n = p.variable()
        i = p.at
        push({ k: 'call', name: 'join', args: [{ k: 'str', v: ' ' }, n] })
      } else {
        plain += c
        i++
      }
    }
    flush()
    return parts
  }
  interp(text: string, regex: boolean) {
    const parts = this.interpolate(text, regex)
    if (!parts.length) this.node({ k: 'str', v: '' })
    else if (parts.length === 1 && parts[0]?.k === 'str') this.node(parts[0])
    else {
      this.op('concat')
      this.list(parts)
    }
  }
  flags(text: string): number {
    return [...'gimsxerdc'].reduce((n, f, i) => (text.includes(f) ? n | (1 << i) : n), 0)
  }
  pattern(n: Node) {
    if (n.k === 'interp') this.interp(n.v as string, true)
    else this.node(n)
  }

  node(n: Node): unknown {
    const b = this.b
    const a = n.a as Node
    switch (n.k) {
      case 'undef':
        return this.op('undef')
      case 'num': {
        const text = String(n.text ?? n.v)
        if (/^\d{1,18}$/.test(text) || /^0x/.test(text)) {
          this.op('int')
          b.i(BigInt(text))
        } else {
          this.op('float')
          b.f(n.v as number)
        }
        return
      }
      case 'str':
        this.op('str')
        b.u(str(n.v as string))
        return
      case 'interp':
        return this.interp(n.v as string, n.re as boolean)
      case 'var':
        return this.variable(n.name as string)
      case 'my':
        this.sigilOp('my', (n.name as string)[0] as string)
        b.u(this.declare(n.name as string))
        return
      case 'list':
        if ((n.items as Node[]).length === 1 && !['list', 'my'].includes((n.items as Node[])[0]?.k as string)) {
          // Parentheses matter only around an assignment target; keep them for `(x) x 3` and `my ($a) =`.
        }
        this.op('list')
        return this.list(n.items as Node[])
      case 'deref':
        this.sigilOp('deref', n.t as string)
        return this.node(a)
      case 'index':
      case 'elem':
      case 'slice':
      case 'hslice':
      case 'lslice':
        this.op(n.k)
        this.node(a)
        return this.node(n.i as Node)
      case 'lastindex':
      case 'refof':
      case 'anonarr':
      case 'anonhash':
      case 'not':
      case 'neg':
      case 'bitnot':
      case 'local':
        if (n.k === 'refof' && a.k === 'func') return this.functionRef(a.name as string)
        this.op(n.k)
        return this.node(n.k === 'refof' ? this.unwrap(a) : a)
      case 'anonsub': {
        const inner = new Emitter({ ...this.code, name: `${this.code.name}/anon` }, this)
        inner.declare('@_')
        inner.body(n.body as Node[])
        this.op('anonsub')
        b.u(inner.slots)
        b.u(inner.captured.length)
        for (const [from, to] of inner.captured) {
          b.u(from)
          b.u(to)
        }
        b.add(inner.b)
        return
      }
      case 'assign': {
        // `my $x = ...$x...` must read the outer $x, so emit the right side first.
        this.op('assign')
        const isList = this.isList(a)
        b.u8(isList ? 1 : 0)
        this.node(isList ? (n.b as Node) : this.unwrap(n.b as Node))
        return this.node(isList ? a : this.unwrap(a))
      }
      case 'opassign':
        if (['||', '&&', '//'].includes(n.op as string)) {
          const t = { '||': 'or', '&&': 'and', '//': 'dor' }[n.op as string] as string
          return this.node({ k: t, a, b: { k: 'assign', a, b: n.b } })
        }
        this.op('opassign')
        this.binary(n.op as string)
        this.node(this.unwrap(a))
        return this.node(this.unwrap(n.b as Node))
      case 'and':
      case 'or':
      case 'dor':
        this.op(n.k)
        this.node(a)
        return this.node(n.b as Node)
      case 'cond':
        this.op('cond')
        this.node(this.unwrap(n.c as Node))
        this.node(a)
        return this.node(n.b as Node)
      case 'inc':
        this.op('inc')
        b.u8(((n.by as number) > 0 ? 1 : 0) | (n.post ? 2 : 0))
        return this.node(this.unwrap(a))
      case 'bin':
        this.binary(n.op as string)
        this.node(n.op === 'x' ? a : this.unwrap(a))
        return this.node(this.unwrap(n.b as Node))
      case 'match':
        this.op('match')
        b.u(this.flags(n.flags as string))
        this.node(n.target ? this.unwrap(n.target as Node) : { k: 'var', name: '$_' })
        return this.pattern(n.re as Node)
      case 'qr':
        this.op('qr')
        b.u(this.flags(n.flags as string))
        return this.pattern(n.re as Node)
      case 'subst':
        this.op('subst')
        b.u(this.flags(n.flags as string))
        this.node(n.target ? this.assignedTarget(n.target as Node) : { k: 'var', name: '$_' })
        this.pattern(n.re as Node)
        return this.node(n.by as Node)
      case 'trans': {
        this.op('trans')
        this.node(n.target ? this.assignedTarget(n.target as Node) : { k: 'var', name: '$_' })
        b.u([...'cdsr'].reduce((x, f, i) => ((n.flags as string).includes(f) ? x | (1 << i) : x), 0))
        b.u(str(this.ranges(n.from as string)))
        b.u(str(this.ranges(n.to as string)))
        return
      }
      case 'call':
        return this.call(n)
      case 'callref':
        this.op('callref')
        this.node(n.f as Node)
        return this.list(n.args as Node[])
      case 'method': {
        const id = nativeId(n.name as string)
        const name = n.name as string
        if (id >= 0) {
          this.op('native')
          b.u(id)
          return this.list([n.inv as Node, ...(n.args as Node[])])
        }
        const target = this.code.calls[name]
        if (target === undefined) {
          problems.add(`unknown method ${name} in ${this.code.name}`)
          return this.op('undef')
        }
        this.op('call')
        b.u(codes.id(String(target)))
        return this.list([n.inv as Node, ...(n.args as Node[])])
      }
      case 'sort':
      case 'map':
      case 'grep':
        this.op(n.k)
        this.optional(n.block as Node | null)
        return this.node(n.list as Node)
      case 'block':
        return this.body(n.body as Node[])
      case 'bare':
        this.op('bare')
        this.label(n.label)
        return this.node(n.body as Node)
      case 'if':
        this.op('if')
        this.scoped(() => {
          this.node(this.unwrap(n.cond as Node))
          this.node(n.then as Node)
          this.optional(n.else as Node | null)
        })
        return
      case 'while':
        this.op('while')
        this.label(n.label)
        b.u8(n.post ? 1 : 0)
        this.scoped(() => {
          this.node(this.unwrap(n.cond as Node))
          this.node(n.body as Node)
          this.optional(n.step as Node | null)
        })
        return
      case 'foreach':
        this.op('foreach')
        this.label(n.label)
        this.node(n.list as Node)
        this.scoped(() => {
          this.node((n.var as Node | null) ?? { k: 'var', name: '$_' })
          this.node(n.body as Node)
        })
        return
      case 'return':
      case 'die':
        this.op(n.k)
        return this.optional(a)
      case 'next':
      case 'last':
        this.op(n.k)
        return this.label(n.label)
      case 'eval':
      case 'do':
        this.op(n.k)
        return this.node(n.body as Node)
      case 'wantarray':
        return this.op('wantarray')
      case 'func':
        return this.functionRef(n.name as string)
      default:
        throw new Error(`cannot emit ${n.k}`)
    }
  }
  /** `($x = $y) =~ s/..//` edits $x. */
  assignedTarget(n: Node): Node {
    return this.unwrap(n)
  }
  /** Drops parentheses around a single value. */
  unwrap(n: Node): Node {
    return n.k === 'list' && n.paren && (n.items as Node[]).length === 1
      ? this.unwrap((n.items as Node[])[0] as Node)
      : n
  }
  isList(n: Node): boolean {
    if (n.k === 'local') return this.isList(n.a as Node)
    if (n.k === 'list') {
      const items = n.items as Node[]
      // Deparse wraps scalar targets too, as in `(($x = 1) = 2)`, but a plain `($x) = ` is a list.
      return !(items.length === 1 && ['assign', 'cond', 'opassign'].includes(items[0]?.k as string))
    }
    if (n.k === 'slice' || n.k === 'hslice') return true
    if (n.k === 'deref') return n.t !== '$'
    return (n.k === 'var' || n.k === 'my') && (n.name as string)[0] !== '$'
  }
  label(name: unknown) {
    this.b.u(name ? str(name as string) + 1 : 0)
  }
  ranges(text: string): string {
    const plain = (this.interpolateTr(text) as string).split('')
    let outText = ''
    for (let i = 0; i < plain.length; i++) {
      if (plain[i + 1] === '\u{ffff}' && plain[i + 2] !== undefined) {
        for (let c = (plain[i] as string).charCodeAt(0); c <= (plain[i + 2] as string).charCodeAt(0); c++)
          outText += String.fromCharCode(c)
        i += 2
      } else outText += plain[i] === '\u{ffff}' ? '-' : plain[i]
    }
    return outText
  }
  interpolateTr(text: string): string {
    return text.replace(
      /\\(?:x\{([\da-f]+)\}|x([\da-f]{1,2})|([0-7]{1,3})|c(.)|(.))|-/gis,
      (all, x1, x2, o, ctrl, c) => {
        if (all === '-') return '\u{ffff}'
        if (x1 ?? x2) return String.fromCharCode(Number.parseInt(x1 ?? x2, 16))
        if (o) return String.fromCharCode(Number.parseInt(o, 8))
        if (ctrl) return String.fromCharCode(ctrl.toUpperCase().charCodeAt(0) ^ 64)
        return ({ n: '\n', t: '\t', r: '\r', f: '\f', b: '\b', a: '\x07', e: '\x1b' } as Record<string, string>)[c] ?? c
      },
    )
  }
  binary(name: string) {
    const names: Record<string, (typeof OPS)[number]> = {
      '+': 'add',
      '-': 'sub',
      '*': 'mul',
      '/': 'div',
      '%': 'mod',
      '**': 'pow',
      '.': 'cat',
      x: 'repeat',
      '<': 'lt',
      '>': 'gt',
      '<=': 'le',
      '>=': 'ge',
      '==': 'eq',
      '!=': 'ne',
      '<=>': 'cmp',
      lt: 'slt',
      gt: 'sgt',
      le: 'sle',
      ge: 'sge',
      eq: 'seq',
      ne: 'sne',
      cmp: 'scmp',
      '&': 'band',
      '|': 'bor',
      '^': 'bxor',
      '<<': 'shl',
      '>>': 'shr',
      '..': 'range',
      xor: 'xor',
    }
    const o = names[name]
    if (!o) throw new Error(`no operator ${name}`)
    this.op(o)
  }
  functionRef(name: string) {
    const id = nativeId(name)
    if (id >= 0) {
      this.op('nativeref')
      this.b.u(id)
      return
    }
    const target = this.code.calls[name]
    if (target === undefined) {
      problems.add(`unknown function ref ${name} in ${this.code.name}`)
      return this.op('undef')
    }
    this.op('funcref')
    this.b.u(codes.id(String(target)))
  }
  call(n: Node): unknown {
    const name = n.name as string
    const args = n.args as Node[]
    const b = this.b
    const builtin = (BUILTINS as readonly string[]).indexOf(name)
    if (builtin >= 0) {
      if ((name === 'shift' || name === 'pop') && !args.length) args.push({ k: 'var', name: '@_' })
      this.op('builtin')
      b.u(builtin)
      if (name === 'split' && args[0]) {
        const p = args[0]
        b.u(args.length)
        if (p.k === 'match') {
          this.op('qr')
          b.u(this.flags(p.flags as string))
          this.pattern(p.re as Node)
        } else this.node(p)
        for (const x of args.slice(1)) this.node(x)
        return
      }
      return this.list(args)
    }
    const id = nativeId(name)
    if (id >= 0) {
      this.op('native')
      b.u(id)
      return this.list(args)
    }
    const target = this.code.calls[name]
    if (target !== undefined) {
      this.op('call')
      b.u(codes.id(String(target)))
      return this.list(args)
    }
    if (n.bare) return this.node({ k: 'str', v: name })
    problems.add(`unknown function ${name} in ${this.code.name}`)
    this.op('undef')
  }
}

function writeCode(b: Bytes, id: string) {
  const code = source.code[id] as Code
  const nodes = new Parser(code.text).program()
  const e = new Emitter(code)
  if (code.name === 'snippet') {
    nodes.shift() // the `my (...)` that only declares the environment
    for (const name of ENV) e.declare(name)
  } else e.declare('@_')
  e.body(nodes)
  // Perl passes arguments by reference. These few rely on it to change their caller's variable.
  const byReference = /::(ConvertRational|IsFloat|ToFloat)$/.test(code.name)
  b.u(e.slots * 2 + (byReference ? 1 : 0))
  b.add(e.b)
}

// ---------------------------------------------------------------- tables
function conv(b: Bytes, v: Json) {
  if (v === null) return b.u8(0)
  if (isObject(v)) {
    if ('e' in v) {
      b.u8(1)
      return b.u(codes.id(String(v.e)))
    }
    if ('l' in v) {
      const items = v.l as Json[]
      b.u8(4)
      b.u(items.length)
      for (const x of items) conv(b, x)
      return
    }
    if ('r' in v) {
      b.u8(2)
      return b.u(values.id(canonical.get(String(v.r)) as string))
    }
    if ('c' in v) {
      b.u8(3)
      return writeValue(b, v)
    }
  }
  throw new Error(`unexpected conversion ${JSON.stringify(v)}`)
}

/** Same as ExifTool's MakeDescription, so that only unusual descriptions need storing. */
const describe = (name: string) =>
  (name[0]?.toUpperCase() + name.slice(1))
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z\d])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .replace(/(\d)([A-Z]\S)/g, '$1 $2')

function field(b: Bytes, name: string, v: Json) {
  const type = FIELDS[name]
  if (!type) throw new Error(`unknown field ${name}`)
  if (type === 'b') {
    if (v && v !== '0') b.u8(FIELD_NAMES.indexOf(name) + 1)
    return
  }
  b.u8(FIELD_NAMES.indexOf(name) + 1)
  if (type === 's') b.u(str(String(v)))
  else if (type === 'i') b.i(typeof v === 'object' ? 0 : Math.trunc(Number(v)))
  else if (type === 'c') conv(b, v)
  else writeValue(b, v)
}

const shared = (v: Json): Record<string, Json> =>
  isObject(v) && 'r' in v
    ? Object.fromEntries(((source.shared[String(v.r)] as { h: [string, Json][] }).h ?? []) as [string, Json][])
    : {}

/** Whether a conversion is a piece of code that contains this text. */
const runs = (conversion: Json, text: string) =>
  isObject(conversion) && 'e' in conversion && !!source.code[String(conversion.e)]?.text?.includes(text)

const tableNames = Object.keys(source.tables)
const lite = (table: string) => table.replace('Image::ExifTool::', '')
function writeInfo(b: Bytes, info: Record<string, Json>, table: string) {
  for (const [key, v] of Object.entries(info)) {
    if (IGNORED_FIELDS.has(key)) continue
    if (key === 'Groups') {
      const g = shared(v)
      const own = shared(source.tables[table]?.attrs.GROUPS ?? null)
      if (g['0'] && g['0'] !== own['0']) field(b, 'Group0', g['0'])
      if (g['1'] && g['1'] !== own['1']) field(b, 'Group1', g['1'])
    } else if (key === 'Description') {
      if (v !== describe(String(info.Name))) field(b, key, v)
    } else if (key === 'Writable') {
      field(b, 'Writable', v)
      if (v === 'lang-alt') field(b, 'LangAlt', 1)
      if (table.endsWith('NikonCapture::Main') && !info.Format && v !== 1) field(b, 'Format', v)
      // Samsung's decryption wraps numbers around at the limits of the tag's own type.
      if (v === 'rational' || v === 'date' || runs(info.RawConv ?? null, 'Samsung::Crypt(')) field(b, 'WriteType', v)
    } else if (key === 'Struct') field(b, key, structs.id(String(v)))
    else if (key === 'IsOffset') field(b, key, v)
    else if (key === 'Count' && typeof v === 'string' && !/^-?\d+$/.test(v)) problems.add(`count ${v} in ${table}`)
    else if (key === 'SubDirectory') {
      const sub = v as Record<string, Json>
      field(b, 'SubDirectory', 1)
      if (sub.TagTable === '') field(b, 'Pruned', 1)
      for (const [k, x] of Object.entries(sub)) {
        if (k === 'TagTable') {
          if (x && !tableNames.includes(String(x))) problems.add(`no table ${x} for ${info.Name} in ${table}`)
          if (x) field(b, k, tableNames.indexOf(String(x)))
        } else if (k === 'ByteOrder') field(b, 'Order', x)
        else if (k === 'Validate') field(b, 'Valid', x)
        else if (k === 'EntryBased') field(b, 'DirEntryBased', x)
        else if (k === 'ProcessProc') field(b, k, lite(String(x)))
        else if (k === 'Start' && !isObject(x)) {
          const n = typeof x === 'string' && x.startsWith('0x') ? Number.parseInt(x, 16) : Number(x)
          field(b, 'StartAt', n)
        } else if (['Start', 'Base', 'OffsetPt', 'FixOffsets'].includes(k)) field(b, k, x)
        else field(b, k, x)
      }
    } else field(b, key, v)
  }
  b.u8(0)
}

function writeTable(b: Bytes, name: string) {
  const { attrs, tags } = source.tables[name] as Source['tables'][string]
  const groups = shared(attrs.GROUPS as Json)
  b.u(str(String(groups['0'] ?? '')))
  b.u(str(String(groups['1'] ?? '')))
  b.u(str(lite(String(attrs.PROCESS_PROC ?? ''))))
  b.u(str(String(attrs.FORMAT ?? '')))
  b.u(str(String(attrs.TAG_PREFIX ?? '')))
  b.u(str(String(attrs.NAMESPACE ?? '')))
  b.i(attrs.PRIORITY === undefined ? -1 : Number(attrs.PRIORITY))
  const vars = (attrs.VARS ?? {}) as Record<string, Json>
  const flags = ['AVOID', 'SET_GROUP1', 'FIRST_ENTRY'].map((k) => attrs[k] !== undefined)
  flags.push(Boolean(attrs.NAMESPACE))
  flags.push(Boolean(vars.ALLOW_REPROCESS), Boolean(vars.MAP_FORMAT), Boolean(vars.ID_FMT))
  b.u(flags.reduce((n, f, i) => (f ? n | (1 << i) : n), 0))
  writeValue(b, vars.MAP_FORMAT ?? null)
  b.u(Number(vars.NIKON_OFFSETS ?? 0))
  if (attrs.PRINT_CONV === undefined) b.u8(255)
  else conv(b, attrs.PRINT_CONV)
  const bodies = sortedKeys(
    b,
    tags.map(([id, , infos]) => [id, infos] as const),
  ).map(([, infos]) => {
    const body = new Bytes()
    body.u(infos.length)
    for (const info of infos) writeInfo(body, info, name)
    return body
  })
  for (const x of bodies) b.u(x.data.length)
  for (const x of bodies) b.add(x)
}

// ---------------------------------------------------------------- output
let lookups: [string, number][] = []
let exports: [string, number][] = []
function pack(): Buffer {
  values = new Pool()
  codes = new Pool()
  structs = new Pool()
  globals = new Pool()
  globalValues = new Map()
  const file = new Bytes()
  const section = (items: Bytes[]) => {
    file.u(items.length)
    for (const x of items) file.u(x.data.length)
    for (const x of items) file.add(x)
  }
  const tables = tableNames.map((name) => {
    const b = new Bytes()
    writeTable(b, name)
    return b
  })
  const names = new Bytes()
  names.u(tableNames.length)
  for (const n of tableNames) names.u(str(lite(n)))

  // Data that code asks for by name.
  const wanted = [
    ...['fileTypeLookup', 'mimeType', 'magicNumber', 'weakMagic'].map((n) => `%Image::ExifTool::${n}`),
    '@Image::ExifTool::fileTypes',
    '%fileTypeExt',
    '%Image::ExifTool::XMP::nsURI',
    '%Image::ExifTool::XMP::uri2ns',
    '%Image::ExifTool::PhotoMechanic::colorClasses',
    '@JIS',
  ].filter((k) => source.globals[k])
  lookups = wanted.map((k) => {
    const v = source.globals[k] as { r: Json }
    return [k.replace(/^[%@]/, '').replace(/^.*::/, ''), values.id(canonical.get(String(v.r)) as string)]
  })
  const exported = Object.entries(source.code).filter(
    ([, c]) => !c.native && c.name !== 'snippet' && !c.name.includes('__ANON__') && nativeId(c.name) < 0,
  )
  const reachable = new Set([
    'PrintLensID',
    'ConvertExifText',
    'ConvertXMPDate',
    'ConvertRational',
    'ConvertDuration',
    'ConvertUnixTime',
    'MakeDescription',
    'Canon::CanonEv',
    'ConvertPNGDate',
    'ConvertPLIST',
  ])
  const chosen = exported.filter(([, c]) => [...reachable].some((r) => c.name.endsWith(`::${r}`)))
  exports = chosen.map(([id, c]) => [lite(c.name), codes.id(id)])

  // Each of these can refer to more of the others, so keep going until nothing new appears.
  const packed = { values: [] as Bytes[], codes: [] as Bytes[], structs: [] as Bytes[], globals: [] as Bytes[] }
  for (let busy = true; busy; ) {
    busy = false
    while (packed.structs.length < structs.items.length) {
      const fields = source.structs[structs.items[packed.structs.length] as string] as Record<string, Json>
      const b = new Bytes()
      packed.structs.push(b)
      b.u(str(String(fields.STRUCT_NAME ?? '')))
      b.u('NAMESPACE' in fields ? str(String(fields.NAMESPACE ?? '')) + 1 : 0)
      const members = Object.entries(fields).filter(([k]) => !/^(STRUCT_NAME|NAMESPACE|TYPE|GROUPS)$/.test(k))
      const bodies = sortedKeys(b, members).map(([, v]) => {
        const body = new Bytes()
        writeInfo(body, v as Record<string, Json>, '')
        return body
      })
      for (const x of bodies) b.u(x.data.length)
      for (const x of bodies) b.add(x)
      busy = true
    }
    while (packed.values.length < values.items.length) {
      const v = source.shared[values.items[packed.values.length] as string] as Json
      const b = new Bytes()
      packed.values.push(b)
      if (Array.isArray(v)) {
        b.u8(0)
        b.u(v.length)
        for (const x of v) writeValue(b, x)
      } else {
        const entries = ((v as { h: [string, Json][] } | null)?.h ?? []) as [string, Json][]
        b.u8(1)
        const members = sortedKeys(b, entries).map(([, x]) => {
          const m = new Bytes()
          writeValue(m, x)
          return m
        })
        for (const m of members) b.add(m)
      }
      busy = true
    }
    while (packed.codes.length < codes.items.length) {
      const id = codes.items[packed.codes.length] as string
      const b = new Bytes()
      packed.codes.push(b)
      try {
        writeCode(b, id)
      } catch (error) {
        problems.add(`${source.code[id]?.name}: ${(error as Error).message}`)
        b.data = []
        b.u(2)
        b.u8(op('undef'))
      }
      busy = true
    }
    while (packed.globals.length < globals.items.length) {
      const b = new Bytes()
      packed.globals.push(b)
      writeValue(b, globalValues.get(globals.items[packed.globals.length - 1] as string) ?? null)
      busy = true
    }
  }
  const strings = new Bytes()
  if (order) {
    strings.u(order.size)
    const list = [...order.keys()]
    for (const s of list) strings.u(s.length)
    for (const s of list) for (let i = 0; i < s.length; i++) strings.u8(s.charCodeAt(i))
  }
  file.add(strings)
  file.add(names)
  section(tables)
  section(packed.values)
  section(packed.structs)
  section(packed.globals)
  section(packed.codes)
  if (order)
    console.log(
      `strings ${(strings.data.length / 1e3).toFixed(0)} kB, tables ${(tables.reduce((n, t) => n + t.data.length, 0) / 1e3).toFixed(0)} kB, values ${(packed.values.reduce((n, t) => n + t.data.length, 0) / 1e3).toFixed(0)} kB, code ${(packed.codes.reduce((n, t) => n + t.data.length, 0) / 1e3).toFixed(0)} kB in ${packed.codes.length} blocks`,
    )
  return Buffer.from(file.data)
}

pack() // The first pass collects the strings.
order = new Map([...seen].sort((a, b) => (a < b ? -1 : 1)).map((s, i) => [s, i]))
const binary = pack()
writeFileSync(join(out, 'tables.bin'), binary)

const constants = (type: string, what: string, names: (readonly [string, number])[], kind: string) =>
  `/// ${what}\npub mod ${type} {\n${names.map(([n, i]) => `    pub const ${n}: ${kind} = ${i};`).join('\n')}\n}\n`
const numbered = (names: readonly string[], from = 0) => names.map((n, i) => [n, i + from] as const)
const rename = (names: readonly string[]) =>
  names.map((n) => (['if', 'while', 'return', 'do', 'ref', 'match', 'mod'].includes(n) ? `${n}_` : n))
const variables = ENV.map((n) => n.replace(/^[$@%]/, (c) => ({ $: 's_', '@': 'a_', '%': 'h_' })[c] as string))
const constant = (n: string) => n.replaceAll('::', '_')
writeFileSync(
  join(import.meta.dirname, '../rattle/store/src/names.rt'),
  `// Generated by tables/pack.ts. Do not edit.
// Part of showexif-engine, a port of parts of ExifTool 13.70, Copyright 2003-2026, Phil Harvey.
// Changed in December 2026: rewritten from Perl in Rattle. This is not ExifTool itself. See LICENSE and NOTICE.md.
#![allow(non_upper_case_globals, dead_code)]

pub const VERSION: &[u8] = b"${source.version}";
pub const ENV_SLOTS: usize = ${ENV.length};
${[
  constants('op', 'The kinds of nodes in translated code.', numbered(rename(OPS)), 'u8'),
  constants('builtin', "Perl's own functions.", numbered(rename(BUILTINS)), 'u32'),
  constants('native', 'Functions of ExifTool that are written here.', numbered(NATIVES), 'u32'),
  constants('field', 'What a definition of a tag can have.', numbered(FIELD_NAMES, 1), 'u8'),
  constants('env', 'Variables that pieces of code find in place.', numbered(variables), 'usize'),
  constants('table', 'Tables of tags.', numbered(tableNames.map((n) => constant(lite(n)))), 'u32'),
  constants('lookup', 'Hashes and lists of ExifTool, as shared values.', lookups, 'u32'),
  constants(
    'function',
    'Translated functions.',
    exports.map(([n, i]) => [constant(n), i] as const),
    'u32',
  ),
].join('')}`,
)
console.log(`tables.bin ${(binary.length / 1e3).toFixed(0)} kB`)
for (const p of [...problems].sort()) console.log(`  ${p}`)
