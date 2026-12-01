/**
 * Parsing of Flow JSON dynamic values: `${...}` references, `If` conditions and 6.0+ nested
 * expressions (`` `...` ``). Pure functions, no reporting: rules turn the results into diagnostics.
 */

/** A parsed `${...}` reference. */
export interface ParsedRef {
  /** The text as written, e.g. `${screen.WELCOME.form.name}`. */
  raw: string;
  /** `data`/`form` for local refs, the screen id for global refs. */
  screen?: string;
  scope: "data" | "form";
  /** First path segment after the scope: the data field or input name. */
  field: string;
  /** All segments after the scope. */
  path: string[];
}

const SEGMENT = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** Parses the inside of `${...}`. Returns `null` when it is not a valid reference. */
export function parseRef(body: string, raw = `\${${body}}`): ParsedRef | null {
  const parts = body.trim().split(".");
  let screen: string | undefined;
  if (parts[0] === "screen") {
    screen = parts[1];
    parts.splice(0, 2);
    if (!screen || !/^[A-Za-z_]+$/.test(screen)) return null;
  }
  const [scope, ...path] = parts;
  if (scope !== "data" && scope !== "form") return null;
  if (path.length === 0 || !path.every((p) => SEGMENT.test(p) || /^\d+$/.test(p))) return null;
  const field = path[0] as string;
  return { raw, scope, field, path, ...(screen !== undefined && { screen }) };
}

/** Every `${...}` occurrence in a string, valid or not (`ref` is `null` when malformed). */
export function extractRefs(text: string): Array<{ raw: string; ref: ParsedRef | null }> {
  const out: Array<{ raw: string; ref: ParsedRef | null }> = [];
  for (const match of text.matchAll(/\$\{([^}]*)\}/g)) {
    out.push({ raw: match[0], ref: parseRef(match[1] ?? "", match[0]) });
  }
  return out;
}

export type ValueKind = "static" | "ref" | "expression" | "mixed";

/**
 * True for a 6.0+ nested expression: a string wrapped in backticks that references a value.
 * Backticked text without `${...}` (inline code in markdown, say) is plain text.
 */
export function isExpression(text: string): boolean {
  return text.length >= 2 && text.startsWith("`") && text.endsWith("`") && text.includes("${");
}

/** Whether a string is static, one reference, a nested expression, or (invalid) mixed text. */
export function classifyValue(text: string): ValueKind {
  if (isExpression(text)) return "expression";
  if (!text.includes("${")) return "static";
  return /^\$\{[^}]*\}$/.test(text) ? "ref" : "mixed";
}

/** True when a property value is resolved at runtime, so static checks do not apply. */
export function isDynamic(value: unknown): value is string {
  return typeof value === "string" && classifyValue(value) !== "static";
}

// ---------------------------------------------------------------------------------------------
// Expressions

export type ExprNode =
  | { kind: "literal"; type: "string" | "number" | "boolean"; value: string | number | boolean }
  | { kind: "ref"; raw: string; ref: ParsedRef | null }
  | { kind: "unary"; op: "!" | "-"; arg: ExprNode }
  | { kind: "binary"; op: string; left: ExprNode; right: ExprNode }
  | { kind: "concat"; parts: ExprNode[] };

type Token =
  | { t: "ref"; raw: string; body: string; at: number }
  | { t: "str"; value: string; at: number }
  | { t: "num"; value: number; at: number }
  | { t: "bool"; value: boolean; at: number }
  | { t: "op"; value: string; at: number };

export class ExpressionError extends Error {
  override name = "ExpressionError";
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
  }
}

const OPERATORS = [
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "<",
  ">",
  "!",
  "+",
  "-",
  "*",
  "/",
  "%",
  "(",
  ")",
];

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i] as string;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (src.startsWith("${", i)) {
      const end = src.indexOf("}", i);
      if (end < 0) throw new ExpressionError("Unclosed `${`.", i);
      tokens.push({ t: "ref", raw: src.slice(i, end + 1), body: src.slice(i + 2, end), at: i });
      i = end + 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      let j = i + 1;
      let value = "";
      while (j < src.length && src[j] !== ch) {
        if (src[j] === "\\" && j + 1 < src.length) j++;
        value += src[j];
        j++;
      }
      if (j >= src.length) throw new ExpressionError("Unterminated string literal.", i);
      tokens.push({ t: "str", value, at: i });
      i = j + 1;
      continue;
    }
    const num = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (num) {
      tokens.push({ t: "num", value: Number(num[0]), at: i });
      i += num[0].length;
      continue;
    }
    const word = /^[A-Za-z_]+/.exec(src.slice(i));
    if (word) {
      if (word[0] !== "true" && word[0] !== "false") {
        throw new ExpressionError(
          `Unexpected word "${word[0]}". Quote text as '${word[0]}' or reference a value with \${...}.`,
          i,
        );
      }
      tokens.push({ t: "bool", value: word[0] === "true", at: i });
      i += word[0].length;
      continue;
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (!op) throw new ExpressionError(`Unexpected character "${ch}".`, i);
    tokens.push({ t: "op", value: op, at: i });
    i += op.length;
  }
  return tokens;
}

/** Binary operator levels, lowest precedence first. Concatenation sits between 3 and 4. */
const LEVELS: string[][] = [["||"], ["&&"], ["==", "!="], ["<", "<=", ">", ">="]];
const ARITHMETIC: string[][] = [
  ["+", "-"],
  ["*", "/", "%"],
];

class Parser {
  private pos = 0;
  constructor(
    private readonly tokens: Token[],
    private readonly length: number,
  ) {}

  parse(): ExprNode {
    if (this.tokens.length === 0) throw new ExpressionError("The expression is empty.", 0);
    const node = this.level(0);
    const extra = this.tokens[this.pos];
    if (extra) throw new ExpressionError(`Unexpected ${describe(extra)}.`, extra.at);
    return node;
  }

  private peekOp(ops: string[]): string | undefined {
    const tok = this.tokens[this.pos];
    return tok?.t === "op" && ops.includes(tok.value) ? tok.value : undefined;
  }

  private level(n: number): ExprNode {
    if (n === LEVELS.length) return this.concat();
    const ops = LEVELS[n] as string[];
    let left = this.level(n + 1);
    for (let op = this.peekOp(ops); op; op = this.peekOp(ops)) {
      this.pos++;
      left = { kind: "binary", op, left, right: this.level(n + 1) };
    }
    return left;
  }

  /** Space-separated members form a string concatenation. */
  private concat(): ExprNode {
    const parts = [this.arithmetic(0)];
    while (this.startsOperand()) parts.push(this.arithmetic(0));
    return parts.length === 1 ? (parts[0] as ExprNode) : { kind: "concat", parts };
  }

  private startsOperand(): boolean {
    const tok = this.tokens[this.pos];
    if (!tok) return false;
    return tok.t !== "op" || tok.value === "(" || tok.value === "!";
  }

  private arithmetic(n: number): ExprNode {
    if (n === ARITHMETIC.length) return this.unary();
    const ops = ARITHMETIC[n] as string[];
    let left = this.arithmetic(n + 1);
    for (let op = this.peekOp(ops); op; op = this.peekOp(ops)) {
      this.pos++;
      left = { kind: "binary", op, left, right: this.arithmetic(n + 1) };
    }
    return left;
  }

  private unary(): ExprNode {
    const op = this.peekOp(["!", "-"]);
    if (op === "!" || op === "-") {
      this.pos++;
      return { kind: "unary", op, arg: this.unary() };
    }
    return this.primary();
  }

  private primary(): ExprNode {
    const tok = this.tokens[this.pos];
    if (!tok)
      throw new ExpressionError("The expression ends where a value was expected.", this.length);
    this.pos++;
    switch (tok.t) {
      case "ref":
        return { kind: "ref", raw: tok.raw, ref: parseRef(tok.body, tok.raw) };
      case "str":
        return { kind: "literal", type: "string", value: tok.value };
      case "num":
        return { kind: "literal", type: "number", value: tok.value };
      case "bool":
        return { kind: "literal", type: "boolean", value: tok.value };
      case "op": {
        if (tok.value !== "(") {
          throw new ExpressionError(`Operator "${tok.value}" is missing its left operand.`, tok.at);
        }
        if (this.peekOp([")"])) throw new ExpressionError("Empty parentheses.", tok.at);
        const inner = this.level(0);
        if (!this.peekOp([")"]))
          throw new ExpressionError("Unbalanced parentheses: missing `)`.", tok.at);
        this.pos++;
        return inner;
      }
    }
  }
}

function describe(tok: Token): string {
  switch (tok.t) {
    case "op":
      return tok.value === ")" ? "`)` without a matching `(`" : `operator "${tok.value}"`;
    case "ref":
      return `reference ${tok.raw}`;
    default:
      return `value ${JSON.stringify(tok.value)}`;
  }
}

/** Parses a condition or the inside of a nested expression. Throws `ExpressionError`. */
export function parseExpression(src: string): ExprNode {
  return new Parser(tokenize(src), src.length).parse();
}

/** Every reference in an expression tree. */
export function expressionRefs(node: ExprNode): Array<{ raw: string; ref: ParsedRef | null }> {
  switch (node.kind) {
    case "ref":
      return [{ raw: node.raw, ref: node.ref }];
    case "unary":
      return expressionRefs(node.arg);
    case "binary":
      return [...expressionRefs(node.left), ...expressionRefs(node.right)];
    case "concat":
      return node.parts.flatMap(expressionRefs);
    default:
      return [];
  }
}

const BOOLEAN_OPS = new Set(["==", "!=", "<", "<=", ">", ">=", "&&", "||"]);

/** Problems with an `If` condition beyond syntax, such as comparing two literals. */
function conditionProblems(node: ExprNode, top: boolean): string[] {
  const problems: string[] = [];
  if (top && node.kind === "literal" && node.type !== "boolean") {
    problems.push(`A condition must be boolean; ${JSON.stringify(node.value)} is a ${node.type}.`);
  }
  if (top && (node.kind === "concat" || (node.kind === "binary" && !BOOLEAN_OPS.has(node.op)))) {
    problems.push("A condition must evaluate to a boolean, not a string or number.");
  }
  if (node.kind === "binary") {
    if (BOOLEAN_OPS.has(node.op) && node.left.kind === "literal" && node.right.kind === "literal") {
      problems.push(
        `Both sides of "${node.op}" are literals, so the condition never changes. Compare against a \${form...} or \${data...} value.`,
      );
    }
    problems.push(...conditionProblems(node.left, false), ...conditionProblems(node.right, false));
  } else if (node.kind === "unary") {
    problems.push(...conditionProblems(node.arg, false));
  } else if (node.kind === "concat") {
    for (const part of node.parts) problems.push(...conditionProblems(part, false));
  }
  return problems;
}

export interface AnalyzedExpression {
  refs: Array<{ raw: string; ref: ParsedRef | null }>;
  /** Syntax or semantic problems; empty when the expression is fine. */
  problems: string[];
}

/** Checks an `If` condition such as `${form.age} >= 18 && ${form.accept}`. */
export function analyzeCondition(condition: string): AnalyzedExpression {
  const src = isExpression(condition) ? condition.slice(1, -1) : condition;
  if (src.trim() === "") return { refs: [], problems: ["The condition is empty."] };
  try {
    const ast = parseExpression(src);
    return { refs: expressionRefs(ast), problems: conditionProblems(ast, true) };
  } catch (error) {
    if (error instanceof ExpressionError)
      return { refs: extractRefs(src), problems: [error.message] };
    throw error;
  }
}

/** Checks a nested expression such as `` `'Hello ' ${form.name}` `` (backticks included). */
export function analyzeExpression(expression: string): AnalyzedExpression {
  const src = expression.slice(1, -1).replace(/\\`/g, "'");
  if (src.trim() === "") return { refs: [], problems: ["The expression is empty."] };
  try {
    return { refs: expressionRefs(parseExpression(src)), problems: [] };
  } catch (error) {
    if (error instanceof ExpressionError)
      return { refs: extractRefs(src), problems: [error.message] };
    throw error;
  }
}
