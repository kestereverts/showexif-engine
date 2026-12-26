/**
 * Parses the fully parenthesised Perl that B::Deparse prints into a small syntax tree.
 * Covers what ExifTool's conversions use, and throws on anything else.
 */
export type Node = { k: string; [key: string]: unknown }

const CLOSE: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' }
const BINARY: [string[], 'l' | 'r' | 'n'][] = [
  [['or', 'xor'], 'l'],
  [['and'], 'l'],
  [['not'], 'n'],
  [[','], 'l'],
  [['=', '+=', '-=', '*=', '/=', '.=', '%=', 'x=', '&=', '|=', '^=', '<<=', '>>=', '**=', '||=', '&&=', '//='], 'r'],
  [['?'], 'r'],
  [['..'], 'n'],
  [['||', '//'], 'l'],
  [['&&'], 'l'],
  [['|', '^'], 'l'],
  [['&'], 'l'],
  [['==', '!=', '<=>', 'eq', 'ne', 'cmp'], 'n'],
  [['<', '>', '<=', '>=', 'lt', 'gt', 'le', 'ge'], 'n'],
  [['<<', '>>'], 'l'],
  [['+', '-', '.'], 'l'],
  [['*', '/', '%', 'x'], 'l'],
  [['=~', '!~'], 'l'],
]
const COMMA = 3
const OPERATORS = BINARY.flatMap(([ops]) => ops)
  .concat('->', '++', '--', '**', '=>')
  .sort((a, b) => b.length - a.length)
const NAMED_UNARY = new Set([
  'defined',
  'ref',
  'delete',
  'exists',
  'local',
  'shift',
  'pop',
  'undef',
  'lc',
  'uc',
  'length',
  'scalar',
  'ord',
  'chr',
])

export class Parser {
  at = 0
  readonly src: string
  constructor(src: string) {
    this.src = src
  }

  fail(message: string): never {
    throw new Error(
      `${message} near <${this.src.slice(Math.max(0, this.at - 60), this.at)} >>> ${this.src.slice(this.at, this.at + 60)}>`,
    )
  }
  ws() {
    while (/\s/.test(this.src[this.at] ?? '')) this.at++
  }
  peek(text: string): boolean {
    this.ws()
    if (!this.src.startsWith(text, this.at)) return false
    return !(/\w$/.test(text) && /\w/.test(this.src[this.at + text.length] ?? ''))
  }
  eat(text: string): boolean {
    if (!this.peek(text)) return false
    this.at += text.length
    return true
  }
  want(text: string) {
    if (!this.eat(text)) this.fail(`expected ${text}`)
  }
  match(re: RegExp): RegExpExecArray | null {
    this.ws()
    const sticky = new RegExp(re.source, `${re.flags}y`)
    sticky.lastIndex = this.at
    const m = sticky.exec(this.src)
    if (m) this.at = sticky.lastIndex
    return m
  }

  program(): Node[] {
    this.match(/\([$@%;&*\\]*\)/) // the prototype
    this.want('{')
    const body = this.statements()
    this.want('}')
    return body
  }
  statements(): Node[] {
    const out: Node[] = []
    for (;;) {
      this.ws()
      if (this.at >= this.src.length || this.src[this.at] === '}') return out
      const s = this.statement()
      if (s) out.push(s)
    }
  }
  block(): Node {
    this.want('{')
    const body = this.statements()
    this.want('}')
    return { k: 'block', body }
  }
  statement(): Node | null {
    if (this.eat(';')) return null
    if (this.match(/(package|use|no)\b[^;]*;/)) return null
    const label = this.match(/([A-Za-z_]\w*):(?!:)/)?.[1]
    if (this.peek('{')) return { k: 'bare', body: this.block(), label }
    const branch = this.match(/(if|unless)\b/)?.[1]
    if (branch) {
      this.want('(')
      const cond = this.expr()
      this.want(')')
      const then = this.block()
      return { k: 'if', cond: branch === 'if' ? cond : { k: 'not', a: cond }, then, else: this.otherwise() }
    }
    const loop = this.match(/(while|until)\b/)?.[1]
    if (loop) {
      this.want('(')
      const cond = this.peek(')') ? { k: 'num', v: 1 } : this.expr()
      this.want(')')
      const body = this.block()
      const step = this.eat('continue') ? this.block() : null
      return { k: 'while', cond: loop === 'while' ? cond : { k: 'not', a: cond }, body, step, label }
    }
    if (this.match(/for(each)?\b/)) {
      let variable: Node | null = null
      if (!this.peek('(')) variable = this.primary()
      this.want('(')
      if (!variable) {
        const init = this.peek(';') ? null : this.expr()
        if (this.eat(';')) {
          const cond = this.peek(';') ? null : this.expr()
          this.want(';')
          const step = this.peek(')') ? null : this.expr()
          this.want(')')
          const body = this.block()
          return {
            k: 'bare',
            body: {
              k: 'block',
              body: [...(init ? [init] : []), { k: 'while', cond: cond ?? { k: 'num', v: 1 }, body, step, label }],
            },
          }
        }
        this.want(')')
        return { k: 'foreach', var: null, list: init, body: this.block(), label }
      }
      const list = this.peek(')') ? { k: 'list', items: [] } : this.expr()
      this.want(')')
      return { k: 'foreach', var: variable, list, body: this.block(), label }
    }
    let e = this.expr()
    const modifier = this.match(/(foreach|while|until|if|unless|for)\b/)?.[1]
    if (modifier) {
      const c = this.expr()
      const body = { k: 'block', body: [e] }
      if (modifier === 'foreach' || modifier === 'for') e = { k: 'foreach', var: null, list: c, body }
      else if (modifier === 'if') e = { k: 'and', a: c, b: e }
      else if (modifier === 'unless') e = { k: 'or', a: c, b: e }
      else e = { k: 'while', cond: modifier === 'while' ? c : { k: 'not', a: c }, body, post: e.k === 'do' }
    }
    if (!this.peek('}')) this.want(';')
    return e
  }
  otherwise(): Node | null {
    if (this.eat('elsif')) {
      this.want('(')
      const cond = this.expr()
      this.want(')')
      const then = this.block()
      return { k: 'if', cond, then, else: this.otherwise() }
    }
    return this.eat('else') ? this.block() : null
  }

  operator(): string | null {
    this.ws()
    for (const op of OPERATORS) if (this.peek(op)) return op
    return null
  }
  expr(level = 0): Node {
    if (level >= BINARY.length) return this.unary()
    const [ops, assoc] = BINARY[level] as [string[], string]
    if (ops[0] === 'not') return this.eat('not') ? { k: 'not', a: this.expr(level) } : this.expr(level + 1)
    if (level === COMMA) return this.commas()
    let left = this.expr(level + 1)
    for (;;) {
      const op = this.operator()
      if (!op || !ops.includes(op)) return left
      this.at += op.length
      if (op === '?') {
        const a = this.expr(COMMA + 1)
        this.want(':')
        return { k: 'cond', c: left, a, b: this.expr(level) }
      }
      const right = this.expr(assoc === 'r' ? level : level + 1)
      left = this.join(op, left, right)
      if (assoc !== 'l') return left
    }
  }
  join(op: string, a: Node, b: Node): Node {
    if (op === 'and' || op === '&&') return { k: 'and', a, b }
    if (op === 'or' || op === '||') return { k: 'or', a, b }
    if (op === '//') return { k: 'dor', a, b }
    if (op === '=') return { k: 'assign', a, b }
    if (op === '=~' || op === '!~') {
      const bound: Node = ['match', 'subst', 'trans'].includes(b.k)
        ? { ...b, target: a }
        : { k: 'match', target: a, re: b, flags: '' }
      return op === '=~' ? bound : { k: 'not', a: bound }
    }
    if (op.endsWith('=') && !['==', '!=', '<=', '>='].includes(op)) return { k: 'opassign', op: op.slice(0, -1), a, b }
    return { k: 'bin', op, a, b }
  }
  commas(): Node {
    const items: Node[] = [this.expr(COMMA + 1)]
    while (this.eat(',') || this.eat('=>')) {
      if (this.peek(')') || this.peek(']') || this.peek('}') || this.peek(';')) break
      items.push(this.expr(COMMA + 1))
    }
    return items.length === 1 ? (items[0] as Node) : { k: 'list', items }
  }
  unary(): Node {
    this.ws()
    const m = this.match(/\+\+|--|!|~|\\|-(?=[\s\d$(@&'"A-Za-z])|\+(?=[\d$(])/)
    if (!m) return this.power()
    const a = this.unary()
    if (m[0] === '++' || m[0] === '--') return { k: 'inc', by: m[0] === '++' ? 1 : -1, post: false, a }
    if (m[0] === '!') return { k: 'not', a }
    if (m[0] === '\\') return { k: 'refof', a }
    if (m[0] === '+') return a
    return { k: m[0] === '-' ? 'neg' : 'bitnot', a }
  }
  power(): Node {
    const a = this.postfix()
    return this.eat('**') ? { k: 'bin', op: '**', a, b: this.unary() } : a
  }
  postfix(): Node {
    let a = this.primary()
    for (;;) {
      if (this.src.startsWith('++', this.at)) a = { k: 'inc', by: 1, post: true, a }
      else if (this.src.startsWith('--', this.at)) a = { k: 'inc', by: -1, post: true, a }
      else return a
      this.at += 2
    }
  }
  /** A variable inside a string, where `$x[1]` and `$x{a}` subscript but a regex may mean a character class. */
  variableInString(regex: boolean): Node {
    const start = this.at
    if (regex) {
      const m = /^\$(\w+)(?=\[(?!-?\d+\]|\$)|\{(?=\d+,?\d*\}))/.exec(this.src.slice(start))
      if (m) {
        this.at += m[0].length
        return { k: 'var', name: `$${m[1]}` }
      }
    }
    return this.variable()
  }
  /** Follows `[..]`, `{..}`, `->` after a value that refers to an array, hash or sub. */
  subscripts(a: Node, direct: boolean): Node {
    for (;;) {
      const c = this.src[this.at]
      if (this.src.startsWith('->', this.at)) {
        this.at += 2
        const next = this.src[this.at]
        if (next === '[') a = { k: 'index', a: { k: 'deref', t: '@', a }, i: this.bracket() }
        else if (next === '{') a = { k: 'elem', a: { k: 'deref', t: '%', a }, i: this.key() }
        else if (next === '(') a = { k: 'callref', f: a, args: this.args() }
        else if (this.src.startsWith('$#*', this.at)) {
          this.at += 3
          a = { k: 'lastindex', a: { k: 'deref', t: '@', a } }
        } else {
          const dynamic = this.match(/\$(\w+)/)
          if (dynamic) this.fail('dynamic method')
          const name = this.match(/[A-Za-z_][\w:]*/)?.[0] ?? this.fail('method name')
          a = { k: 'method', inv: a, name, args: this.src[this.at] === '(' ? this.args() : [] }
        }
      } else if (direct && c === '[') a = { k: 'index', a: { k: 'deref', t: '@', a }, i: this.bracket() }
      else if (direct && c === '{') a = { k: 'elem', a: { k: 'deref', t: '%', a }, i: this.key() }
      else if (direct && c === '(' && ['index', 'elem', 'callref'].includes(a.k))
        a = { k: 'callref', f: a, args: this.args() }
      else return a
      direct = true
    }
  }
  bracket(): Node {
    this.want('[')
    const e = this.expr()
    this.want(']')
    return e
  }
  key(): Node {
    this.want('{')
    const word = this.match(/-?[A-Za-z_]\w*(?=\s*\})/)
    const e = word ? { k: 'str', v: word[0] } : this.expr()
    this.want('}')
    return e
  }
  args(): Node[] {
    this.want('(')
    if (this.eat(')')) return []
    const e = this.expr()
    this.want(')')
    return e.k === 'list' && !e.paren ? (e.items as Node[]) : [e]
  }

  /** A `$x`, `@x`, `%x`, `$#x` or a dereference of an expression in braces. */
  variable(): Node {
    const src = this.src
    if (src.startsWith('$#', this.at)) {
      this.at += 2
      if (src[this.at] === '{') return { k: 'lastindex', a: { k: 'deref', t: '@', a: this.braced() } }
      if (src[this.at] === '$') return { k: 'lastindex', a: { k: 'deref', t: '@', a: this.plainScalar() } }
      return { k: 'lastindex', a: { k: 'var', name: `@${this.match(/[\w:]+/)?.[0]}` } }
    }
    const sigil = src[this.at] as string
    this.at++
    const rest = src.slice(this.at)
    let base: Node | null = null
    let name = ''
    let m: RegExpExecArray | null
    if (rest.startsWith('{')) {
      m = /^\{(\^?\w+)\}/.exec(rest)
      if (m) {
        name = m[1] as string
        this.at += m[0].length
      } else base = this.braced()
    } else if (rest.startsWith('$') && /^\$[\w{$:]/.test(rest)) base = this.plainScalar()
    else {
      m = /^(?:(?:::)?[A-Za-z_]\w*(?:::\w+)*|\d+|\^\w|[&"@!/;,.0$_])/.exec(rest)
      if (!m) this.fail('variable name')
      name = (m as RegExpExecArray)[0]
      this.at += name.length
    }
    const c = src[this.at]
    const container = (t: string): Node => (base ? { k: 'deref', t, a: base } : { k: 'var', name: t + name })
    if (sigil === '$') {
      if (c === '[') return this.subscripts({ k: 'index', a: container('@'), i: this.bracket() }, true)
      if (c === '{') return this.subscripts({ k: 'elem', a: container('%'), i: this.key() }, true)
      return this.subscripts(container('$'), false)
    }
    if (sigil === '@') {
      if (c === '[') return { k: 'slice', a: container('@'), i: this.bracket() }
      if (c === '{') return { k: 'hslice', a: container('%'), i: this.key() }
    }
    return container(sigil)
  }
  plainScalar(): Node {
    this.at++ // $
    if (this.src[this.at] === '$') return { k: 'deref', t: '$', a: this.plainScalar() }
    if (this.src[this.at] === '{') return { k: 'deref', t: '$', a: this.braced() }
    return { k: 'var', name: `$${this.match(/[\w:]+/)?.[0]}` }
  }
  braced(): Node {
    const { body } = this.block() as unknown as { body: Node[] }
    return body.length === 1 ? (body[0] as Node) : { k: 'do', body: { k: 'block', body } }
  }

  delimited(open = this.src[this.at] as string): string {
    const close = CLOSE[open] ?? open
    this.at++
    const start = this.at
    let depth = 1
    for (; this.at < this.src.length; this.at++) {
      const c = this.src[this.at]
      if (c === '\\') this.at++
      else if (c === close && --depth === 0) break
      else if (c === open && close !== open) depth++
    }
    return this.src.slice(start, this.at++)
  }
  regex(flagsAllowed = true): { source: string; flags: string } {
    const source = this.delimited()
    return { source, flags: flagsAllowed ? (/^[a-z]*/.exec(this.src.slice(this.at))?.[0] ?? '') : '' }
  }

  primary(): Node {
    this.ws()
    const src = this.src
    const c = src[this.at] ?? this.fail('unexpected end')
    if (c === '(') {
      this.at++
      const e: Node = this.eat(')') ? { k: 'list', items: [] } : this.expr()
      if (src[this.at - 1] !== ')' || e.k !== 'list' || (e.items as Node[]).length) this.want(')')
      const wrapped: Node = e.k === 'list' ? { ...e, paren: true } : { k: 'list', items: [e], paren: true }
      if (src[this.at] === '[') return { k: 'lslice', a: wrapped, i: this.bracket() }
      return this.subscripts(wrapped, false)
    }
    if (c === '$' || c === '@' || (c === '%' && /[\w${:]/.test(src[this.at + 1] ?? ''))) return this.variable()
    if (c === '&') {
      this.at++
      let f: Node
      if (src[this.at] === '$') f = this.plainScalar()
      else if (src[this.at] === '{') f = this.braced()
      else f = { k: 'func', name: this.match(/[\w:]+/)?.[0] }
      if (src[this.at] !== '(') return f.k === 'func' ? f : { k: 'callref', f, args: [{ k: 'var', name: '@_' }] }
      return f.k === 'func'
        ? this.subscripts({ k: 'call', name: f.name, args: this.args() }, false)
        : { k: 'callref', f, args: this.args() }
    }
    if (c === "'") return { k: 'str', v: this.delimited().replace(/\\([\\'])/g, '$1') }
    if (c === '"') return { k: 'interp', v: this.delimited(), re: false }
    if (c === '/') {
      const { source, flags } = this.regex()
      this.at += flags.length
      return { k: 'match', re: { k: 'interp', v: source, re: true }, flags }
    }
    if (c === '[') {
      this.at++
      const e: Node = this.peek(']') ? { k: 'list', items: [] } : this.expr()
      this.want(']')
      return this.subscripts({ k: 'anonarr', a: e }, false)
    }
    if (c === '{') {
      this.at++
      const e: Node = this.peek('}') ? { k: 'list', items: [] } : this.expr()
      this.want('}')
      return this.subscripts({ k: 'anonhash', a: e }, false)
    }
    const number = this.match(/0x[\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/)
    if (number) return { k: 'num', v: Number(number[0]), text: number[0] }
    if (c === '<') this.fail('file handle')
    const word = this.match(/[A-Za-z_][\w:]*/)?.[0] ?? this.fail('unexpected token')
    return this.word(word)
  }

  word(word: string): Node {
    const src = this.src
    const next = src[this.at] ?? ''
    if (/^(m|qr)$/.test(word) && /[^\w\s,;=)]/.test(next)) {
      const { source, flags } = this.regex()
      this.at += flags.length
      return { k: word === 'm' ? 'match' : 'qr', re: { k: 'interp', v: source, re: true }, flags }
    }
    if (word === 's' && /[^\w\s,;=)]/.test(next)) {
      const open = next
      const source = this.delimited()
      if (CLOSE[open]) this.ws()
      else this.at--
      const replacement = this.delimited(CLOSE[open] ? (src[this.at] as string) : open)
      const flags = /^[a-z]*/.exec(src.slice(this.at))?.[0] ?? ''
      this.at += flags.length
      const by: Node = flags.includes('e')
        ? { k: 'do', body: { k: 'block', body: new Parser(replacement).statementsLoose() } }
        : { k: 'interp', v: replacement, re: false }
      return { k: 'subst', re: { k: 'interp', v: source, re: true }, by, flags }
    }
    if (/^(tr|y)$/.test(word) && /[^\w\s,;=)]/.test(next)) {
      const open = next
      const from = this.delimited()
      if (CLOSE[open]) this.ws()
      else this.at--
      const to = this.delimited(CLOSE[open] ? (src[this.at] as string) : open)
      const flags = /^[a-z]*/.exec(src.slice(this.at))?.[0] ?? ''
      this.at += flags.length
      return { k: 'trans', from, to, flags }
    }
    if (word === 'qw')
      return {
        k: 'list',
        paren: true,
        items: this.delimited()
          .trim()
          .split(/\s+/)
          .map((v) => ({ k: 'str', v })),
      }
    if (word === 'q') return { k: 'str', v: this.delimited().replace(/\\([\\{}()'])/g, '$1') }
    if (word === 'qq') return { k: 'interp', v: this.delimited(), re: false }
    if (word === 'my' || word === 'our' || word === 'state') {
      if (this.eat('(')) {
        const items: Node[] = []
        while (!this.eat(')')) {
          items.push(
            this.eat('undef') ? { k: 'undef' } : { k: 'my', name: this.match(/[$@%]\w+/)?.[0] ?? this.fail('my') },
          )
          this.eat(',')
        }
        return { k: 'list', items, paren: true }
      }
      return { k: 'my', name: this.match(/[$@%]\w+/)?.[0] ?? this.fail('my') }
    }
    if (word === 'local') return { k: 'local', a: this.primary() }
    if (word === 'do' && this.peek('{')) return this.subscripts({ k: 'do', body: this.block() }, false)
    if (word === 'eval' && this.peek('{')) return { k: 'eval', body: this.block() }
    if (word === 'sub') return { k: 'anonsub', body: this.anonymous() }
    if (word === 'require') {
      this.match(/[\w:]+|'[^']*'|\([^)]*\)/)
      return { k: 'num', v: 1 }
    }
    if (/^(return|next|last|redo|die)$/.test(word)) {
      if (word === 'next' || word === 'last') return { k: word, label: this.match(/[A-Za-z_]\w*/)?.[0] }
      this.ws()
      const bare = /[);}]/.test(src[this.at] ?? ';')
      return { k: word, a: bare ? null : this.expr(COMMA) }
    }
    if (word === 'wantarray') {
      this.match(/\(\)/)
      return { k: 'wantarray' }
    }
    if (/^(sort|map|grep)$/.test(word)) {
      const wrapped = this.eat('(')
      let block: Node | null = null
      if (this.peek('{')) block = this.block()
      else if (word === 'sort' && this.match(/(?=\$?\w+ [(@])/)) this.fail('named sort')
      else if (word !== 'sort') {
        block = this.expr(COMMA + 1)
        this.want(',')
      }
      this.eat(',')
      const list = this.expr(COMMA)
      if (wrapped) this.want(')')
      return { k: word, block, list }
    }
    if (word === '__PACKAGE__') return { k: 'str', v: 'Image::ExifTool' }
    if (this.src.startsWith('->', this.at)) return this.subscripts({ k: 'str', v: word }, false)
    if (this.src[this.at] === '(' || this.peek('('))
      return this.subscripts({ k: 'call', name: word, args: this.args() }, false)
    if (NAMED_UNARY.has(word)) {
      this.ws()
      return { k: 'call', name: word, args: /[;)},]/.test(src[this.at] ?? ';') ? [] : [this.unary()] }
    }
    return { k: 'call', name: word, args: [], bare: true }
  }
  anonymous(): Node[] {
    this.match(/\([$@%;&*\\]*\)/)
    this.want('{')
    const body = this.statements()
    this.want('}')
    return body
  }
  statementsLoose(): Node[] {
    this.src.length
    const out: Node[] = []
    while (this.at < this.src.length) {
      out.push(this.expr())
      this.eat(';')
      this.ws()
    }
    return out
  }
}
