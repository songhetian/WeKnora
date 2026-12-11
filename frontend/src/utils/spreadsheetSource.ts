import {
  findInText,
  normalizeForMatch,
  sourceQuoteText,
  type SourceLocateRequest,
  type SourceLocator,
} from './sourceLocator'

export type SpreadsheetSourceRow = { number: number; cells: string[] }

// Backend fullQuote folds whitespace (including <br />), and joinQuote
// separates consecutive rows with a space. Keep escaped cell data distinct
// from structural delimiters in both stored and newline-separated quotes.
function tableText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\\[\\|]| *\| */g, (match) => match.trim())
}

function quoteText(text: string): string {
  return tableText(text.replace(/<br\s*\/?\s*>/gi, ' '))
}

// Some chunking pipelines drop leading or interior empty cells when emitting
// the stored quote, so a stored row can carry fewer `|` delimiters than the
// rendered grid (e.g. quote `|a|b|` vs rendered `|||a||b|`). Others render
// in-cell line breaks as spaces the xlsx itself does not contain. Empty
// cells and whitespace carry no matchable data: fold runs of bare delimiters
// and strip whitespace on both sides before comparing. Escaped `\|` cell
// data is untouched — `\|` never forms a run.
function collapseEmptyCells(text: string): string {
  return text.replace(/\|{2,}/g, '|')
}

/** Normalize for matching (fold delimiter runs, strip whitespace, unescape
 * markdown punctuation) with a prefix→output position map: `map[i]` is where
 * the first `i` raw code units land in the normalized string, so row
 * boundaries stay resolvable even though both normalization steps change
 * lengths. Every raw code unit inside a folded run maps to that run's output
 * position; stripped whitespace maps to the position right after the
 * preceding output.
 *
 * Unescaping matters because the two sides escape differently: stored quotes
 * markdown-escape `[`（ `\[自营]`）while rendered cells carry the literal
 * text. A literal in-cell `|` is `\|` on both sides, so it maps to a NUL
 * sentinel — distinct from structural delimiters, immune to run folding. */

function matchNormalize(raw: string): { text: string; map: Int32Array } {
  const map = new Int32Array(raw.length + 1)
  const out: string[] = []
  let i = 0
  let j = 0
  while (i < raw.length) {
    const ch = raw[i]!
    if (/\s/.test(ch)) {
      map[i + 1] = j
      i += 1
    } else if (ch === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1]!
      // `\|` → sentinel (literal pipe, both sides agree); other escaped
      // punctuation → the literal character the rendered cell shows.
      const literal = next === '|' ? '\x00' : /[!-/:-@[-`{-~]/.test(next) ? next : null
      if (literal !== null) {
        out.push(literal)
        j += 1
        map[i + 1] = j - 1
        map[i + 2] = j
        i += 2
      } else {
        out.push(ch)
        j += 1
        map[i + 1] = j
        i += 1
      }
    } else if (ch !== '|') {
      out.push(ch)
      j += 1
      map[i + 1] = j
      i += 1
    } else {
      let run = i
      while (run < raw.length && (raw[run] === '|' || /\s/.test(raw[run]!))) {
        map[run + 1] = j
        run += 1
      }
      out.push('|')
      j += 1
      map[run] = j
      i = run
    }
  }
  map[raw.length] = j
  return { text: out.join(''), map }
}

function rowText(cells: string[]): string {
  return (
    '| ' + cells.map((cell) => cell.replace(/\\/g, '\\\\').replace(/\|/g, '\\|')).join(' | ') + ' |'
  )
}

function matchTableRows(
  rows: SpreadsheetSourceRow[],
  quote: string,
  csv: boolean,
  sourceMarkdown: string,
): SpreadsheetSourceRow[] {
  // Explicit line breaks between Markdown rows still carry row identity.
  const lines = quote.split(/(?<=\|)[ \t]*\r?\n(?=[ \t]*\|)/)
  const separator = lines.length > 1 ? '\n' : ''
  const needle = matchNormalize(lines.map(quoteText).join(separator)).text
  // Row boundaries are recorded in raw space and mapped once afterwards:
  // appending a row can butt two bare delimiters together across the seam
  // (`|A|` + `|C|` → `|A||C|` → `|A|C|`), shifting every later position, so
  // incremental bookkeeping in normalized space cannot work.
  const rowStarts: Array<[number, number]> = []
  const rowEnds: Array<[number, number]> = []
  let raw = '',
    headerRule = ''
  for (const [index, row] of rows.entries()) {
    if (index) raw += separator
    rowStarts.push([raw.length, index])
    raw += tableText(rowText(row.cells))
    rowEnds.push([raw.length, index + 1])
    if (csv && row.number === 1) {
      const delimiter = tableText(rowText(row.cells.map(() => '---')))
      if (needle.startsWith(matchNormalize(raw + separator + delimiter).text)) {
        headerRule = matchNormalize(delimiter).text
        raw += separator + delimiter
        rowEnds.push([raw.length, index + 1])
      }
    }
  }
  const { text, map } = matchNormalize(raw)
  const offsets = new Map<number, number>()
  for (const [pos, index] of rowStarts) offsets.set(map[pos]!, index)
  // Exclusive row end: a row's last `|` may fuse with the next row's first
  // one, and that fused delimiter belongs to both rows, so it is this row's
  // own output (map[last] + 1). A stripped trailing whitespace produced
  // nothing — its map entry already IS the boundary.
  const ends = new Map<number, number>()
  for (const [pos, index] of rowEnds) {
    const last = map[pos - 1]!
    ends.set(/\s/.test(raw[pos - 1]!) ? last : last + 1, index)
  }
  let found: SpreadsheetSourceRow[] = []
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    const start = offsets.get(at)
    const end = ends.get(at + needle.length)
    if (start === undefined || end === undefined) continue
    if (rows[end - 1]!.number - rows[start]!.number !== end - start - 1) continue
    if (found.length) return []
    found = rows.slice(start, end)
  }
  // In folded quotes an empty cell and the boundary between two rows both
  // appear as adjacent pipes. Require the original chunk's physical lines
  // when a multi-row mapping would otherwise depend on that distinction.
  if (
    !separator &&
    rows.length > 1 &&
    found.some((row) => row.cells.some((cell) => !cell.trim()))
  ) {
    const original = sourceMarkdown
      .split(/\r?\n/)
      .map((line) => matchNormalize(quoteText(line)).text)
    const folded = matchNormalize(quoteText(sourceMarkdown)).text
    const first = folded.indexOf(needle)
    if (first < 0 || folded.indexOf(needle, first + 1) >= 0) return []
    const expected = found.map((row) => matchNormalize(tableText(rowText(row.cells))).text)
    if (headerRule && found[0]?.number === 1) expected.splice(1, 0, headerRule)
    if (!('\n' + original.join('\n') + '\n').includes('\n' + expected.join('\n') + '\n')) return []
  }
  return found.some((row) => row.cells.some((cell) => cell.trim())) ? found : []
}

/** A partial chunk can still contain verified row mappings. Recheck their
 * complete quote in the named row range before using those rows as evidence.
 */
export function matchSpreadsheetSourceRows(
  locator: SourceLocator,
  rows: SpreadsheetSourceRow[],
  csv = false,
  sourceMarkdown = '',
): SpreadsheetSourceRow[] {
  const start = locator.row_start,
    end = locator.row_end ?? start
  if (
    locator.type !== 'sheet' ||
    locator.mapping !== 'exact' ||
    !locator.sheet ||
    !start ||
    !end ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 1 ||
    end < start
  )
    return []
  const quote = sourceQuoteText(locator.quote || '')
  if (!quote) return []
  const candidates = rows
    .filter((row) => row.number >= start && row.number <= end)
    .sort((a, b) => a.number - b.number)
  const rawQuote = (locator.quote || '').trim()
  if (rawQuote.startsWith('|') && rawQuote.endsWith('|')) {
    return matchTableRows(candidates, rawQuote, csv, sourceMarkdown)
  }
  const texts = candidates.map((row) => '| ' + row.cells.join(' | ') + ' |')
  const text = texts.join('\n')
  const match = findInText(text, quote)
  if (!match) return []
  // Normalized text ignores whitespace and table markup. Keep numeric runs
  // separate so changed cells such as [1, 23] cannot match [12, 3].
  const numbers = (value: string) => value.normalize('NFKC').match(/\p{N}+/gu) || []
  if (numbers(quote).join(':') !== numbers(text.slice(match.start, match.end)).join(':')) return []
  let offset = 0
  return candidates.filter((_, index) => {
    const start = offset
    offset += texts[index]!.length + 1
    return start < match.end && start + texts[index]!.length > match.start
  })
}

/** Sheet headings describe workbook structure, not cell rows. They may be
 * excluded from coverage only when they name a sheet whose rows were verified.
 * Every other visible character must remain covered by the verified quotes.
 */
export function spreadsheetScopeCovered(
  request: SourceLocateRequest,
  verified: SourceLocator[],
): boolean {
  const scope = request.sourceMarkdown || request.scope || request.quotes.join('\n')
  if (!scope || !verified.length) return false
  const names = new Set(verified.map((locator) => locator.sheet))
  const body = scope
    .split('\n')
    .filter((line) => {
      const heading = /^\s{0,3}#{1,6}[ \t]+(.+?)[ \t]*$/.exec(line)
      // Closing ATX hashes require separating whitespace; Stock# is a literal
      // sheet name, while "Stock# ###" has a closing heading delimiter.
      return !heading || !names.has(heading[1]!.replace(/[ \t]+#+[ \t]*$/, ''))
    })
    .join('\n')
  const quotes = verified.map((locator) => (locator.quote || '').trim())
  if (quotes.every((quote) => quote.startsWith('|') && quote.endsWith('|'))) {
    // Stored quotes can carry fewer empty cells and different whitespace than
    // the source markdown the body text comes from; normalize both alike.
    const normalize = (value: string) => matchNormalize(quoteText(value)).text
    return normalize(body) === normalize(quotes.join(' '))
  }
  const text = normalizeForMatch(sourceQuoteText(body))
  return (
    !!text &&
    text ===
      normalizeForMatch(verified.map((locator) => sourceQuoteText(locator.quote || '')).join('\n'))
  )
}
