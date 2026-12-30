// Shared by the pages, see `script` in html.ts. Untrusted data reaches the DOM only as text, never as markup.
/** @typedef {Node | string | number | null | false | undefined} Child */

export const SEVERITIES = /** @type {const} */ (['critical', 'high', 'moderate', 'low', 'info'])
export const BUMPS = /** @type {const} */ (['major', 'minor', 'patch'])
export const STATUS = { failed: 'Failed', incomplete: 'Incomplete', vulnerable: 'Vulnerable', outdated: 'Outdated', clean: 'Clean' }
const PAGE_SIZE = 200

/* ---------- DOM helpers ---------- */

/**
 * @param {string} tag
 * @param {Record<string, string | boolean | ((event: Event) => void)>} attrs
 * @param {Child[]} children
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (typeof value === 'function') el.addEventListener(key, value)
    else if (value !== false) el.setAttribute(key, value === true ? '' : value)
  }
  el.append(...children.filter((c) => c !== null && c !== false && c !== undefined).map((c) => (typeof c === 'number' ? String(c) : c)))
  return el
}

/** The logo beside the product name. The page holds the picture once, as its tab icon. */
export const logo = () =>
  h('img', { class: 'logo', src: document.querySelector('link[rel="icon"]')?.getAttribute('href') ?? '', alt: '' })

/*
 * Icons from Lucide (https://lucide.dev), as one path each on a 24x24 grid.
 * ISC License. Copyright (c) 2026 Lucide Icons and Contributors. Permission to use, copy, modify, and/or distribute
 * this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and
 * this permission notice appear in all copies. THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE
 * AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
 * LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
 * IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 */
const CIRCLE = 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0'
const SHIELD = 'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z'
const ICONS = {
  arrow: 'M5 12h14m-7-7 7 7-7 7',
  archive: 'M3 3h18a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8M10 12h4',
  bot: 'M12 8V4H8M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2M2 14h2M20 14h2M15 13v2M9 13v2',
  branch: 'M15 6a9 9 0 0 0-9 9V3M15 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  check: 'M20 6 9 17l-5-5',
  chevronDown: 'm6 9 6 6 6-6',
  chevronLeft: 'm15 18-6-6 6-6',
  circleAlert: `${CIRCLE}M12 8v4M12 16h.01`,
  circleCheck: `${CIRCLE}M16 9l-5.5 5.5L8 12`,
  circleDown: `${CIRCLE}M12 8v8M8 12l4 4 4-4`,
  circleUp: `${CIRCLE}M16 12l-4-4-4 4M12 16V8`,
  circleX: `${CIRCLE}M15 9l-6 6M9 9l6 6`,
  clock: `${CIRCLE}M12 6v6l4 2`,
  dot: 'M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  external: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  flame: 'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z',
  folder: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
  // Not from Lucide: GitHub's own mark, from its Octicons (https://github.com/primer/octicons). Filled, see `.github .icon`.
  github: 'M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943',
  info: `${CIRCLE}M12 16v-4M12 8h.01`,
  list: 'M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13',
  package: 'M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73zM12 22V12M3.29 7 12 12l8.71-5M7.5 4.27l9 5.15',
  pull: 'M15 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M13 6h3a2 2 0 0 1 2 2v7M6 9v12',
  question: `${CIRCLE}M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5M12 17h.01`,
  search: 'm21 21-4.34-4.34M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0',
  shield: `${SHIELD}M12 8v4M12 16h.01`,
  terminal: 'm4 17 6-6-6-6M12 19h8',
  tree: 'M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1ZM20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1ZM3 5a2 2 0 0 0 2 2h3M3 3v13a2 2 0 0 0 2 2h3',
  triangle: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01',
  up: 'm18 15-6-6-6 6',
  upUp: 'm17 11-5-5-5 5M17 18l-5-5-5 5',
  x: 'M18 6 6 18M6 6l12 12',
}
/** @typedef {keyof typeof ICONS} IconName */
/** Levels and states differ by shape too, not only by color. @type {Record<string, IconName>} */
export const KIND_ICONS = {
  critical: 'flame', high: 'triangle', moderate: 'circleAlert', low: 'circleDown', info: 'info',
  major: 'upUp', minor: 'up', patch: 'dot', deprecated: 'archive', waiting: 'clock',
  failed: 'circleX', incomplete: 'question', vulnerable: 'shield', outdated: 'circleUp', clean: 'circleCheck', fixed: 'check',
  eol: 'circleX', unchecked: 'question', unset: 'question', current: 'circleCheck',
}

/** Decoration only: the meaning must also be in the text or in `hidden`. @param {IconName} name */
export function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', ICONS[name])
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  svg.append(path)
  return svg
}
/** The link in the header to the project of this program. */
export const githubLink = () => h('a', {
  class: 'github', href: 'https://github.com/sabbaken/dependa-warden', target: '_blank', rel: 'noopener noreferrer',
  title: 'Dependa Warden on GitHub', 'aria-label': 'Dependa Warden on GitHub',
}, icon('github'))
/** Text for screen readers only. @param {string} text */
export const hidden = (text) => h('span', { class: 'hidden' }, text)
/** An icon that replaces a label: the label is a tooltip and is read aloud. @param {IconName} name @param {string} label @param {Child[]} content */
export const labelled = (name, label, ...content) => h('span', { class: 'labelled', title: label }, icon(name), hidden(`${label} `), ...content)

let hints = 0
/**
 * Text with an explanation that shows only on hover or keyboard focus. Not for warnings: those must always be visible.
 * @param {string} text @param {string[]} lines @param {boolean} [focusable] false inside a summary, which takes the focus itself
 */
export function hint(text, lines, focusable = true) {
  if (!lines.length) return h('span', {}, text)
  const id = `hint-${++hints}`
  return h('span', { class: 'hint', tabindex: focusable && '0', 'aria-describedby': id }, h('span', { class: 'term' }, text),
    h('span', { class: 'tip', role: 'tooltip', id }, ...lines.map((line) => h('span', {}, line))))
}

/** @param {string} kind @param {string} [text] */
export const tag = (kind, text = kind) => {
  const name = KIND_ICONS[kind]
  return h('span', { class: `tag ${kind}` }, name && icon(name), text)
}
/** The number of findings of one level, short. @param {string} kind @param {number} n */
export const levelCount = (kind, n) => h('span', { class: `tag ${kind}`, title: `${n} ${kind}` }, icon(KIND_ICONS[kind] ?? 'info'), n, hidden(` ${kind}`))

/**
 * Takes the place of a list or table without rows. Green only for `clean`: what was not checked must not look like good news.
 * @param {'clean' | 'waiting' | 'incomplete' | 'none'} kind @param {string} title @param {Child[]} details one line each
 */
export const emptyState = (kind, title, ...details) => h('div', { class: 'empty' },
  h('span', { class: `badge ${kind}` }, icon(KIND_ICONS[kind] ?? 'search')),
  h('div', {}, h('p', { class: 'headline' }, title), ...details.filter(Boolean).map((detail) => h('p', {}, detail))))

/** Links only to web pages; anything else (javascript:, file:) stays plain text. @param {string} url @param {string} text @param {IconName} [before] */
export function externalLink(url, text, before) {
  const ok = URL.canParse(url) && ['http:', 'https:'].includes(new URL(url).protocol)
  return ok ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, before && icon(before), text, !before && h('span', { class: 'after' }, icon('external'))) : h('span', {}, text)
}

/** "#12" from the address of a pull request. @param {string} url */
export const pullNumber = (url) => `#${url.match(/\/pull\/(\d+)/)?.[1] ?? '?'}`
/** Adds rows in portions, so thousands of them stay fast. @template T @param {HTMLElement} parent @param {T[]} items @param {(item: T) => Node} render */
export function addRows(parent, items, render) {
  let shown = 0
  const label = document.createTextNode('')
  const button = h('button', { type: 'button', class: 'more', click: () => more() }, label)
  const more = () => {
    const from = shown
    parent.append(...items.slice(shown, (shown += PAGE_SIZE)).map(render))
    label.data = `Show ${Math.min(PAGE_SIZE, items.length - shown)} more of ${items.length - shown} remaining`
    if (shown >= items.length) button.remove()
    // The button may be gone; move keyboard users to the first new row.
    const row = from ? parent.children[from] : null
    if (row instanceof HTMLElement) {
      row.tabIndex = -1
      row.focus()
    }
  }
  more()
  return shown < items.length ? button : null
}

/** @template T @param {string} label @param {string[]} head @param {T[]} items @param {(item: T) => Child[]} cells */
export function table(label, head, items, cells) {
  const body = h('tbody')
  const more = addRows(body, items, (item) => h('tr', {}, ...cells(item).map((c) => (c instanceof HTMLTableCellElement ? c : h('td', {}, c)))))
  return h('div', {},
    h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': label },
      h('table', {}, h('thead', {}, h('tr', {}, ...head.map((t) => h('th', { scope: 'col' }, t)))), body)),
    more)
}

/* ---------- Text ---------- */

/** @param {number} n @param {string} one @param {string} [many] */
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** @template T @param {T[]} items */
export const unique = (items) => [...new Set(items)]
/** "5 minutes ago", in the largest unit that fits. @param {string} date */
function ago(date) {
  const minutes = Math.floor((Date.now() - Date.parse(date)) / 60_000)
  if (minutes < 1) return 'just now'
  const format = new Intl.RelativeTimeFormat('en')
  if (minutes < 60) return format.format(-minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? format.format(-hours, 'hour') : format.format(-Math.floor(hours / 24), 'day')
}
/** The age of a report, with the exact time as a tooltip. @param {string} date */
export const timeAgo = (date) => h('time', { datetime: date, title: exactTime(date) }, ago(date))
/** @param {string} date */
export const exactTime = (date) => new Date(date).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })
// The page may stay open for hours. Browsers slow timers down in background tabs and stop them during sleep.
const refreshTimes = () => { for (const el of document.querySelectorAll('time')) el.textContent = ago(el.dateTime) }
setInterval(refreshTimes, 30_000)
document.addEventListener('visibilitychange', refreshTimes)
