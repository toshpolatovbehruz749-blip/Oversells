/**
 * Questions with numbers that change from variant to variant:
 *
 *   \begin{savol}
 *     \parametrlar{a = 2..9, b = 11..30, c = a*b}
 *     \shart{a != b}
 *     $\son{a} \cdot \son{b}$ ni hisoblang.
 *     \togri{$\son{c}$}
 *     \variant{$\son{c+a}$}
 *     \variant{$\son{c-b}$}
 *     \variant{$\son{kasr(c, 4)}$}
 *   \end{savol}
 *
 * A parameter is a range (`2..9`, `-5..5`, `0.5..3 qadam 0.5`), a list (`{2, 3, 5, 7}`) or a
 * formula of the ones before it. \shart lists conditions the numbers must meet. \son{...}
 * puts in the value of a formula: whole numbers as they are, decimals with a comma, and
 * kasr(p, q) as a reduced fraction. A small evaluator of its own: no eval().
 */

export type ParamDef =
  | { name: string; kind: 'range'; from: number; to: number; step: number }
  | { name: string; kind: 'list'; values: number[] }
  | { name: string; kind: 'formula'; expr: Expr };

export interface ParamSpec {
  defs: ParamDef[];
  conditions: Expr[];
}

export type Values = Record<string, number>;

export class ParamError extends Error {}

// --- expressions -------------------------------------------------------------------------

export type Expr =
  | { t: 'num'; v: number }
  | { t: 'var'; name: string }
  | { t: 'neg'; a: Expr }
  | { t: 'not'; a: Expr }
  | { t: 'bin'; op: string; a: Expr; b: Expr }
  | { t: 'call'; fn: string; args: Expr[] };

const FUNCS: Record<string, (...a: number[]) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  floor: Math.floor,
  ceil: Math.ceil,
  round: (x, n = 0) => {
    const k = 10 ** n;
    return Math.round(x * k) / k;
  },
  min: Math.min,
  max: Math.max,
  gcd: (a, b) => gcd(a, b),
  ekub: (a, b) => gcd(a, b),
  lcm: (a, b) => (a && b ? Math.abs(a * b) / gcd(a, b) : 0),
  ekuk: (a, b) => (a && b ? Math.abs(a * b) / gcd(a, b) : 0),
  sin: (d) => Math.sin((d * Math.PI) / 180),
  cos: (d) => Math.cos((d * Math.PI) / 180),
  tg: (d) => Math.tan((d * Math.PI) / 180),
  ln: Math.log,
  log: (b, x) => Math.log(x) / Math.log(b),
  lg: Math.log10,
  // kasr(p, q): its value is p/q; \son{kasr(...)} writes it as a fraction.
  kasr: (p, q) => p / q,
  tub: (n) => (isPrime(n) ? 1 : 0),
};

function gcd(a: number, b: number): number {
  a = Math.abs(Math.round(a));
  b = Math.abs(Math.round(b));
  while (b) [a, b] = [b, a % b];
  return a;
}

function isPrime(n: number): boolean {
  if (!Number.isInteger(n) || n < 2) return false;
  for (let i = 2; i * i <= n; i++) if (n % i === 0) return false;
  return true;
}

const TOKEN = /\s*(\d+(?:[.,]\d+)?|[A-Za-z_][A-Za-z_0-9]*|\*\*|<=|>=|==|!=|<>|&&|\|\||[-+*/%^(),<>=!])/y;

function tokenize(src: string): string[] {
  const out: string[] = [];
  TOKEN.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    if (/^\s*$/.test(src.slice(pos))) break;
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) throw new ParamError(`Tushunilmadi: «${src.slice(pos).trim().slice(0, 20)}»`);
    out.push(m[1]!);
    pos = TOKEN.lastIndex;
  }
  return out;
}

/** Parses a formula: + - * / % ^, comparisons, va/yoki/emas (and, or, not), functions. */
export function parseExpression(src: string): Expr {
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i];
  const next = () => toks[i++];
  const expect = (t: string) => {
    if (next() !== t) throw new ParamError(`«${t}» kutilgan edi`);
  };
  const word = (w: string, ...alts: string[]) => peek() === w || alts.includes(peek() ?? '');

  function or(): Expr {
    let a = and();
    while (word('yoki', '||', 'or')) {
      next();
      a = { t: 'bin', op: '||', a, b: and() };
    }
    return a;
  }
  function and(): Expr {
    let a = not();
    while (word('va', '&&', 'and')) {
      next();
      a = { t: 'bin', op: '&&', a, b: not() };
    }
    return a;
  }
  function not(): Expr {
    if (word('emas', '!', 'not')) {
      next();
      return { t: 'not', a: not() };
    }
    return compare();
  }
  function compare(): Expr {
    let a = sum();
    while (['<', '>', '<=', '>=', '==', '!=', '<>', '='].includes(peek() ?? '')) {
      let op = next()!;
      if (op === '=') op = '==';
      if (op === '<>') op = '!=';
      a = { t: 'bin', op, a, b: sum() };
    }
    return a;
  }
  function sum(): Expr {
    let a = product();
    while (peek() === '+' || peek() === '-') {
      const op = next()!;
      a = { t: 'bin', op, a, b: product() };
    }
    return a;
  }
  function product(): Expr {
    let a = unary();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = next()!;
      a = { t: 'bin', op, a, b: unary() };
    }
    return a;
  }
  function unary(): Expr {
    if (peek() === '-') {
      next();
      return { t: 'neg', a: unary() };
    }
    if (peek() === '+') {
      next();
      return unary();
    }
    return power();
  }
  function power(): Expr {
    const a = atom();
    if (peek() === '^' || peek() === '**') {
      next();
      return { t: 'bin', op: '^', a, b: unary() };
    }
    return a;
  }
  function atom(): Expr {
    const t = next();
    if (t === undefined) throw new ParamError('Formula tugallanmagan');
    if (t === '(') {
      const e = or();
      expect(')');
      return e;
    }
    if (/^\d/.test(t)) return { t: 'num', v: Number(t.replace(',', '.')) };
    if (/^[A-Za-z_]/.test(t)) {
      if (peek() === '(') {
        next();
        if (!FUNCS[t]) throw new ParamError(`Nomaʼlum funksiya: ${t}`);
        const args: Expr[] = [];
        if (peek() !== ')') {
          args.push(or());
          while (peek() === ',') {
            next();
            args.push(or());
          }
        }
        expect(')');
        return { t: 'call', fn: t, args };
      }
      if (t === 'pi') return { t: 'num', v: Math.PI };
      return { t: 'var', name: t };
    }
    throw new ParamError(`Kutilmagan belgi: «${t}»`);
  }

  const e = or();
  if (i < toks.length) throw new ParamError(`Ortiqcha: «${toks.slice(i).join(' ')}»`);
  return e;
}

export function evaluate(e: Expr, vars: Values): number {
  switch (e.t) {
    case 'num':
      return e.v;
    case 'var': {
      const v = vars[e.name];
      if (v === undefined) throw new ParamError(`Nomaʼlum parametr: ${e.name}`);
      return v;
    }
    case 'neg':
      return -evaluate(e.a, vars);
    case 'not':
      return evaluate(e.a, vars) ? 0 : 1;
    case 'call':
      return FUNCS[e.fn]!(...e.args.map((a) => evaluate(a, vars)));
    case 'bin': {
      const a = evaluate(e.a, vars);
      if (e.op === '&&') return a && evaluate(e.b, vars) ? 1 : 0;
      if (e.op === '||') return a || evaluate(e.b, vars) ? 1 : 0;
      const b = evaluate(e.b, vars);
      switch (e.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return a / b;
        case '%':
          return ((a % b) + b) % b;
        case '^':
          return a ** b;
        case '<':
          return a < b ? 1 : 0;
        case '>':
          return a > b ? 1 : 0;
        case '<=':
          return a <= b + 1e-9 ? 1 : 0;
        case '>=':
          return a >= b - 1e-9 ? 1 : 0;
        case '==':
          return Math.abs(a - b) < 1e-9 ? 1 : 0;
        case '!=':
          return Math.abs(a - b) >= 1e-9 ? 1 : 0;
      }
    }
  }
  throw new ParamError('Formula hisoblanmadi');
}

/** Splits at commas that are not inside (), {}. */
function splitTop(s: string, sep = /[,;]/): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of s) {
    if (c === '(' || c === '{') depth++;
    if (c === ')' || c === '}') depth--;
    if (depth === 0 && sep.test(c)) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

const num = (s: string) => {
  const v = Number(s.trim().replace(',', '.'));
  if (!Number.isFinite(v)) throw new ParamError(`Son emas: «${s.trim()}»`);
  return v;
};

/** «a = 2..9, b = {1, 3, 5}, c = a*b» */
export function parseParams(spec: string, conditions = ''): ParamSpec {
  const defs: ParamDef[] = [];
  for (const part of splitTop(spec, /[,;\n]/)) {
    const m = /^([A-Za-z_][A-Za-z_0-9]*)\s*=\s*([\s\S]+)$/.exec(part);
    if (!m) throw new ParamError(`«${part}»: nom = qiymat boʻlishi kerak`);
    const [, name, value] = m as unknown as [string, string, string];
    if (FUNCS[name] || ['va', 'yoki', 'emas', 'pi'].includes(name)) throw new ParamError(`«${name}» nomini olib boʻlmaydi`);
    if (defs.some((d) => d.name === name)) throw new ParamError(`«${name}» ikki marta berilgan`);
    const range = /^(-?\s*\d+(?:[.,]\d+)?)\s*\.\.\s*(-?\s*\d+(?:[.,]\d+)?)(?:\s+(?:qadam|step)\s+(\d+(?:[.,]\d+)?))?$/.exec(value.trim());
    const list = /^\{([^}]*)\}$/.exec(value.trim());
    if (range) {
      const from = num(range[1]!.replace(/\s/g, ''));
      const to = num(range[2]!.replace(/\s/g, ''));
      const step = range[3] ? num(range[3]) : 1;
      if (to < from) throw new ParamError(`«${name}»: oraliq teskari`);
      if (step <= 0 || (to - from) / step > 100000) throw new ParamError(`«${name}»: qadam notoʻgʻri`);
      defs.push({ name, kind: 'range', from, to, step });
    } else if (list) {
      const values = splitTop(list[1]!, /[,;]/).map(num);
      if (values.length === 0) throw new ParamError(`«${name}»: roʻyxat boʻsh`);
      defs.push({ name, kind: 'list', values });
    } else {
      const expr = parseExpression(value);
      checkVars(expr, new Set(defs.map((d) => d.name)), name);
      defs.push({ name, kind: 'formula', expr });
    }
  }
  const names = new Set(defs.map((d) => d.name));
  const conds = splitTop(conditions, /[;\n]|,/).map((c) => {
    const e = parseExpression(c);
    checkVars(e, names, 'shart');
    return e;
  });
  return { defs, conditions: conds };
}

function checkVars(e: Expr, known: Set<string>, where: string) {
  const walk = (x: Expr) => {
    if (x.t === 'var' && !known.has(x.name)) throw new ParamError(`${where}: «${x.name}» hali berilmagan`);
    if (x.t === 'neg' || x.t === 'not') walk(x.a);
    if (x.t === 'bin') {
      walk(x.a);
      walk(x.b);
    }
    if (x.t === 'call') x.args.forEach(walk);
  };
  walk(e);
}

/** Values that meet the conditions, or null when none were found in `tries` attempts. */
export function sampleParams(spec: ParamSpec, rnd: () => number, tries = 500): Values | null {
  for (let t = 0; t < tries; t++) {
    const v: Values = {};
    let ok = true;
    for (const d of spec.defs) {
      let x: number;
      if (d.kind === 'range') {
        const n = Math.floor((d.to - d.from) / d.step + 1e-9) + 1;
        x = d.from + Math.floor(rnd() * n) * d.step;
        x = Math.round(x * 1e9) / 1e9;
      } else if (d.kind === 'list') x = d.values[Math.floor(rnd() * d.values.length)]!;
      else x = evaluate(d.expr, v);
      if (!Number.isFinite(x)) {
        ok = false;
        break;
      }
      v[d.name] = x;
    }
    if (ok && spec.conditions.every((c) => evaluate(c, v))) return v;
  }
  return null;
}

/** A number as a teacher writes it: 12, -3, 2{,}5 (decimal comma), at most 4 decimals. */
export function formatNumber(x: number): string {
  if (!Number.isFinite(x)) throw new ParamError('Natija son emas (masalan, nolga boʻlish)');
  const r = Math.round(x * 1e4) / 1e4;
  const s = Object.is(r, -0) ? '0' : String(r);
  return s.replace('.', '{,}');
}

/** p/q reduced, as \frac (or a whole number), with the sign in front. */
export function formatFraction(p: number, q: number): string {
  if (!Number.isInteger(p) || !Number.isInteger(q)) return formatNumber(p / q);
  if (q === 0) throw new ParamError('Kasr maxraji nol');
  const sign = p * q < 0 ? '-' : '';
  const g = gcd(p, q) || 1;
  const a = Math.abs(p) / g;
  const b = Math.abs(q) / g;
  return b === 1 ? `${sign}${a}` : `${sign}\\frac{${a}}{${b}}`;
}

/** The text of \son{...}'s formula with these values. */
export function formatValue(src: string, values: Values): string {
  const e = parseExpression(src);
  if (e.t === 'call' && e.fn === 'kasr' && e.args.length === 2) {
    return formatFraction(evaluate(e.args[0]!, values), evaluate(e.args[1]!, values));
  }
  return formatNumber(evaluate(e, values));
}

/** Index of the "}" closing the group that starts at `open` ("{"), or -1. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '\\') {
      i++;
      continue;
    }
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

/** Calls of \name{...} in the text: the argument and where the call is. */
export function commandArgs(text: string, name: string): Array<{ from: number; to: number; arg: string }> {
  const out: Array<{ from: number; to: number; arg: string }> = [];
  const re = new RegExp(`\\\\${name}\\s*\\{`, 'g');
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const open = m.index + m[0].length - 1;
    const close = closing(text, open);
    if (close === -1) break;
    out.push({ from: m.index, to: close + 1, arg: text.slice(open + 1, close) });
    re.lastIndex = close + 1;
  }
  return out;
}

/** Puts the values in for every \son{...}. */
export function instantiate(text: string, values: Values): string {
  let out = '';
  let last = 0;
  for (const c of commandArgs(text, 'son')) {
    out += text.slice(last, c.from) + formatValue(c.arg, values);
    last = c.to;
  }
  return out + text.slice(last);
}

/** \parametrlar{...} and \shart{...} of a question's body, or null when it has none. */
export function questionParams(body: string): { spec: ParamSpec; text: string } | null {
  const params = commandArgs(body, 'parametrlar');
  if (params.length === 0) return null;
  const conds = commandArgs(body, 'shart');
  const spec = parseParams(params.map((p) => p.arg).join(';'), conds.map((c) => c.arg).join(';'));
  // The body without the two commands.
  let text = body;
  for (const c of [...params, ...conds].sort((a, b) => b.from - a.from)) text = text.slice(0, c.from) + text.slice(c.to);
  return { spec, text };
}
