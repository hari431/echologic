# EchoLogic — Expression DSL (normative semantics)

**Status:** fixed at EL-01. Every model expression (`guards`, `effects`, `derived`, `branchHypotheses`)
is written in this language and is parsed by `src/model/expr`. The DSL is closed: there is no
`eval`, no `new Function`, no code generation, and no way to reach the host environment.

An expression is a string of at most 512 characters. It is tokenized, parsed into an AST of
literal, identifier, unary, binary, conditional and call nodes, then type-checked before it can
execute.

---

## 1. Grammar

Lowest precedence first:

```
ternary    := or ( "?" ternary ":" ternary )?          right associative
or         := and ( "||" and )*                        left associative
and        := equality ( "&&" equality )*
equality   := relational ( ("==" | "!=") relational )*
relational := additive ( ("<" | "<=" | ">" | ">=") additive )*
additive   := multiplicative ( ("+" | "-") multiplicative )*
multiplicative := unary ( ("*" | "/" | "%") unary )*
unary      := ("!" | "-") unary | postfix
postfix    := primary [ "(" arguments ")" ]            only directly after an identifier
primary    := number | string | "true" | "false" | identifier | "(" ternary ")"
arguments  := ternary ( "," ternary )*
```

Tokens: decimal numbers (`12`, `12.5`, `1e3`), single- or double-quoted strings with the escapes
`\\ \" \' \n \t \r`, identifiers (`[A-Za-z_][A-Za-z0-9_]*`, at most 48 characters), operators and
parentheses. Whitespace is insignificant. There are no comments, no assignments, no statements and no
arrays or objects.

## 2. Types and operators

The type system is three scalar types: `number`, `string`, `boolean`. There is no implicit
conversion anywhere.

| Operator | Operand types | Result | Notes |
|---|---|---|---|
| `!x` | boolean | boolean | |
| `-x` | number | number | |
| `&&`, `\|\|` | boolean × boolean | boolean | short-circuit, left to right |
| `==`, `!=` | same type × same type | boolean | scalar equality |
| `<`, `<=`, `>`, `>=` | number × number | boolean | strings are not ordered |
| `+`, `-`, `*`, `/`, `%` | number × number | number | IEEE-754 doubles |
| `test ? a : b` | boolean test, both branches same type | that type | only the taken branch is evaluated |
| `round2(x)` | number | number | half-up to two decimals, §4 |
| `len(s)` | string | number | number of Unicode code points |
| `matches(s, pattern)` | string, string **literal** | boolean | safe regex subset, §5 |

Identifiers resolve to declared `variables` and to `derived` values declared **before** the
expression that uses them. Nothing else is in scope.

## 3. Numeric semantics

Numbers are IEEE-754 doubles. Arithmetic never throws:

- `x / 0` is `Infinity` for `x > 0`, `-Infinity` for `x < 0`, and `NaN` for `x == 0`; `x % 0` is `NaN`.
- Any comparison or equality involving `NaN` is `false` (so `NaN != NaN` is `true`).
- Overflow produces `Infinity`. Non-finite numbers stay non-finite until an explicit `round2` or a
  comparison; they are never silently clamped.

Canonical JSON and every digest encode `NaN`, `Infinity` and `-Infinity` as the strings `"NaN"`,
`"Infinity"` and `"-Infinity"`, and normalize `-0` to `0`.

## 4. `round2` — half-up to two decimals, and its limitation

```
round2(x) = sign(x) × floor(|x| × 100 + 0.5) / 100
```

- Ties round away from zero: `2.115` → 2.12, `-2.115` → -2.12 (by the formula on the stored double).
- `-0` is normalized to `0`. Non-finite inputs are returned unchanged.
- **Limitation:** the input is a binary double, not a decimal. A decimal literal such as `1.005` is
  stored as `1.00499999999999989…`, so `round2(1.005)` is `1`, not `1.01`. Likewise `round2(1.255)`
  is `1.25` and `round2(10.075)` is `10.07`, while `round2(2.675)` is `2.68` because that double is
  slightly above the tie. This is deliberate, documented and unit-tested: the model rounds the value
  the application actually holds, not the decimal text a human reads. Exact decimal arithmetic
  (currency-grade rounding of decimal strings) is out of scope for the MVP; if a target application
  rounds decimal strings instead of binary values, that is a documented approximation risk the
  verification harness can expose. The boundary cases are fixed by test in
  `tests/expr.evaluate.test.ts`.

## 5. `matches(text, pattern)` — safe regular-expression subset

The pattern must be a **string literal** and is validated at compile time. It is compiled to a
Thompson NFA and simulated without backtracking, so matching is linear in `states × subject` and
cannot blow up on adversarial input; the syntactic restrictions below are an additional, explicit
abstraction boundary.

Supported: concatenation, alternation `a|b`, groups `(...)` and `(?:...)`, quantifiers `* + ? {m}
{m,} {m,n}`, character classes `[a-z0-9_]` and negated classes `[^...]`, shorthands `\d \D \w \W
\s \S` (outside classes), escapes `\\ \. \* \+ \? \( \) \[ \] \{ \} \| \^ \$ \/ \- \n \t \r \f \v`,
anchors `^` and `$` (start/end of subject, not multiline), `.` (any code point except newline).
Matching is an unanchored search unless the pattern anchors itself, so `b` matches `"ab"`.

Refused as **unsupported** (the guard becomes `unsupported-guard`):

| Feature | Code |
|---|---|
| lookahead / lookbehind `(?=`, `(?!`, `(?<=`, `(?<!` | `REGEX_UNSUPPORTED_LOOKAROUND` |
| backreferences `\1`…`\9` | `REGEX_UNSUPPORTED_BACKREFERENCE` |
| word boundaries `\b`, `\B` | `REGEX_UNSUPPORTED_ESCAPE` |
| named groups, inline flags | `REGEX_UNSUPPORTED_GROUP` |
| lazy quantifiers `a*?` | `REGEX_UNSUPPORTED_MODIFIER` |
| unbounded quantifier on a group that contains a quantifier `(a+)+` | `REGEX_NESTED_QUANTIFIER` |
| unbounded quantifier on a group that contains alternation `(a\|aa)*` | `REGEX_QUANTIFIED_ALTERNATION` |
| class shorthand inside `[...]` (`[\d]`) | `REGEX_SHORTHAND_IN_CLASS` |
| counted repeat above 32, or pattern above 128 characters | `REGEX_REPEAT_BOUND`, `REGEX_TOO_LONG` |
| expansion beyond 2048 automaton states | `REGEX_TOO_COMPLEX` |

Malformed patterns (`[z-a]`, `(abc`, `*a`, `\q`, `a{3,2}`) are reported as malformed and reject the
model instead of becoming an unsupported guard.

Runtime rule: a subject longer than 256 code points is refused with `ExpressionValueError`
(`REGEX_SUBJECT_LIMIT`) instead of running the pattern. The simulator surfaces this as
`unsupported-guard` when it occurs in a guard and `unsupported-value` when it occurs in a derived
expression or effect, never as a silent `false`.

## 6. Bounds

| Bound | Value |
|---|---|
| expression source length | 512 characters |
| tokens per expression | 256 |
| AST depth | 32 |
| AST nodes | 512 |
| string literal length | 200 characters |
| identifier length | 48 characters |
| regex pattern / subject | 128 / 256 characters |
| regex repeat bound / automaton states | 32 / 2048 |

Exceeding a compile-time bound is a malformed expression: the model is rejected with a located
diagnostic. The regex subject length is a runtime bound and produces the explicit
`REGEX_SUBJECT_LIMIT` error described in §5.

## 7. Malformed versus unsupported

This distinction is normative — it decides whether a model is rejected or compiles with an
abstention.

| Category | Meaning | Consequence |
|---|---|---|
| `malformed` | the text is not a valid expression of the DSL: syntax error, unknown character, exceed bound, type error, undeclared identifier, non-boolean guard, wrong arity, non-literal `matches` pattern, malformed regex pattern | compile error; the model is rejected with a located diagnostic and the expression is never evaluated |
| `unsupported` | the text is well-formed but uses a construct outside the DSL: unknown function, member or index access, array/object literal, `null`, regex feature outside the subset | for a **guard**: the transition compiles with an `unsupported-guard` marker and simulation returns `unsupported-guard` when that transition is reached. Anywhere else (effects, derived, hypotheses) it is a compile error, because those values cannot be partially executed |

A guard is a conjunction of expressions; each is type-checked as boolean.

## 8. Worked examples

```
guests >= 1 && guests <= 6 && nights >= 1 && nights <= 14
!(promo == "" || promo == "STAY10" || (promo == "GROUP" && guests >= 4))
round2(guests * nights * baseRate)
promo == "STAY10" ? round2(roomTotal * 0.10) : 0
insurance ? round2(guests * 4.5) : 0
!matches(coupon, "^[A-Z0-9]{0,10}$")
len(code) <= 10 && matches(code, "^[A-Z0-9]+$")
```

`matches(coupon, "^(?=.*[0-9]).{4,}$")` is valid regex syntax outside the subset: it compiles to
`unsupported-guard` (see `fixtures/synthetic/checkout/model.json`, transition `tr-coupon-format`).
