// Inlined into the HTML report by html.ts. Everything in the data comes from lockfiles
// and the npm registry, so it reaches the DOM only as text, never as markup.
/** @import { Outdated, Severity, Vulnerability } from '../audit.ts' */
/** @import { PageData, PageUpdate } from '../html.ts' */
/** @typedef {PageData['projects'][number]} Run */
/** @typedef {Node | string | number | null | false | undefined} Child */
/** @template T @typedef {{ run: Run, item: T }} Entry */
/** @template T @typedef {{ name: string, entries: Entry<T>[] }} Group */

/** @type {PageData} */
const data = JSON.parse(/** @type {HTMLElement} */ (document.getElementById('data')).textContent ?? '')

const SEVERITIES = /** @type {const} */ (['critical', 'high', 'moderate', 'low', 'info'])
const BUMPS = /** @type {const} */ (['major', 'minor', 'patch'])
const STATUS = { failed: 'Failed', incomplete: 'Incomplete', vulnerable: 'Vulnerable', outdated: 'Outdated', clean: 'Clean' }
const PAGE_SIZE = 200
/** Pull requests of one project in the table of all projects. */
const PULLS = 6
/** Pull requests of one package in a list; the opened row has all of them. */
const BADGES = 3

/* ---------- DOM helpers ---------- */

/**
 * @param {string} tag
 * @param {Record<string, string | boolean | ((event: Event) => void)>} attrs
 * @param {Child[]} children
 */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (typeof value === 'function') el.addEventListener(key, value)
    else if (value !== false) el.setAttribute(key, value === true ? '' : value)
  }
  el.append(...children.filter((c) => c !== null && c !== false && c !== undefined).map((c) => (typeof c === 'number' ? String(c) : c)))
  return el
}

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
  circleAlert: `${CIRCLE}M12 8v4M12 16h.01`,
  circleCheck: `${CIRCLE}M16 9l-5.5 5.5L8 12`,
  circleDown: `${CIRCLE}M12 8v8M8 12l4 4 4-4`,
  circleUp: `${CIRCLE}M16 12l-4-4-4 4M12 16V8`,
  circleX: `${CIRCLE}M15 9l-6 6M9 9l6 6`,
  dot: 'M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  external: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  flame: 'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z',
  folder: 'M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z',
  info: `${CIRCLE}M12 16v-4M12 8h.01`,
  list: 'M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13',
  package: 'M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73zM12 22V12M3.29 7 12 12l8.71-5M7.5 4.27l9 5.15',
  pull: 'M15 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M13 6h3a2 2 0 0 1 2 2v7M6 9v12',
  question: `${CIRCLE}M9 9.5a3 2.5 0 0 1 6 0c0 2-2 2-3 3.5M12 17h.01`,
  search: 'm21 21-4.34-4.34M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0',
  shield: `${SHIELD}M12 8v4M12 16h.01`,
  tree: 'M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1ZM20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1ZM3 5a2 2 0 0 0 2 2h3M3 3v13a2 2 0 0 0 2 2h3',
  triangle: 'm21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01',
  up: 'm18 15-6-6-6 6',
  upUp: 'm17 11-5-5-5 5M17 18l-5-5-5 5',
  x: 'M18 6 6 18M6 6l12 12',
}
/** @typedef {keyof typeof ICONS} IconName */
/** Levels and states differ by shape too, not only by color. @type {Record<string, IconName>} */
const KIND_ICONS = {
  critical: 'flame', high: 'triangle', moderate: 'circleAlert', low: 'circleDown', info: 'info',
  major: 'upUp', minor: 'up', patch: 'dot', deprecated: 'archive',
  failed: 'circleX', incomplete: 'question', vulnerable: 'shield', outdated: 'circleUp', clean: 'circleCheck', fixed: 'check',
}

/** Decoration only: the meaning must also be in the text or in `hidden`. @param {IconName} name */
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', ICONS[name])
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'icon')
  svg.setAttribute('aria-hidden', 'true')
  svg.append(path)
  return svg
}
/** Text for screen readers only. @param {string} text */
const hidden = (text) => h('span', { class: 'hidden' }, text)
/** An icon that replaces a label: the label is a tooltip and is read aloud. @param {IconName} name @param {string} label @param {Child[]} content */
const labelled = (name, label, ...content) => h('span', { class: 'labelled', title: label }, icon(name), hidden(`${label} `), ...content)

/** @param {string} kind @param {string} [text] */
const tag = (kind, text = kind) => {
  const name = KIND_ICONS[kind]
  return h('span', { class: `tag ${kind}` }, name && icon(name), text)
}
/** The number of findings of one level, short. @param {string} kind @param {number} n */
const levelCount = (kind, n) => h('span', { class: `tag ${kind}`, title: `${n} ${kind}` }, icon(KIND_ICONS[kind] ?? 'info'), n, hidden(` ${kind}`))

/** Links only to web pages; anything else (javascript:, file:) stays plain text. @param {string} url @param {string} text @param {IconName} [before] */
function externalLink(url, text, before) {
  const ok = URL.canParse(url) && ['http:', 'https:'].includes(new URL(url).protocol)
  return ok ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, before && icon(before), text, !before && h('span', { class: 'after' }, icon('external'))) : h('span', {}, text)
}

/** "#12" from the address of a pull request. @param {string} url */
const pullNumber = (url) => `#${url.match(/\/pull\/(\d+)/)?.[1] ?? '?'}`
/** @param {PageUpdate} update @param {string} [text] */
const pullLink = (update, text = '') => update.url && externalLink(update.url, `${text}${pullNumber(update.url)}`, 'pull')

/** Adds rows in portions, so thousands of them stay fast. @template T @param {HTMLElement} parent @param {T[]} items @param {(item: T) => Node} render */
function addRows(parent, items, render) {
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
function table(label, head, items, cells) {
  const body = h('tbody')
  const more = addRows(body, items, (item) => h('tr', {}, ...cells(item).map((c) => (c instanceof HTMLTableCellElement ? c : h('td', {}, c)))))
  return h('div', {},
    h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': label },
      h('table', {}, h('thead', {}, h('tr', {}, ...head.map((t) => h('th', { scope: 'col' }, t)))), body)),
    more)
}

/* ---------- Data helpers ---------- */

/** @param {string} root @param {string} path */
const join = (root, path) => [root, path].filter((part) => part !== '.').join('/') || '(root)'
/** @param {number} n @param {string} one @param {string} [many] */
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** @template T @param {T[]} items */
const unique = (items) => [...new Set(items)]
/** @param {Run} run */
const warningsOf = (run) => (run.ok ? unique(run.result.warnings) : [])
/** Entries that are only deprecated have nothing newer to move to. @param {Outdated} o */
const isOutdated = (o) => o.latest !== o.current
/** The audit counts a minor step below 1.0 as major too. @param {Outdated} o */
const isRisky = (o) => isOutdated(o) && o.bump === 'major'
/** @param {Run} run */
const outdatedIn = (run) => (run.ok ? run.result.outdated.filter(isOutdated).length : 0)

const audited = data.projects.filter((run) => run.ok)
const failed = data.projects.filter((run) => !run.ok)
const incomplete = data.projects.filter((run) => run.status === 'incomplete')
/** @type {Entry<Vulnerability>[]} */
const allVulnerabilities = audited.flatMap((run) => run.result.vulnerabilities.map((item) => ({ run, item })))
/** The first pull request that fixes it, and the versions that replace it there; null if none does. @param {Entry<Vulnerability>} entry */
function fixedTo({ run, item }) {
  const i = run.ok ? run.result.vulnerabilities.indexOf(item) : -1
  for (const update of run.updates) {
    const to = update.fixed[i]
    if (to) return { update, to }
  }
  return null
}
/** The same for an outdated dependency. @param {Entry<Outdated>} entry */
function upgradedTo({ run, item }) {
  const i = run.ok ? run.result.outdated.indexOf(item) : -1
  for (const update of run.updates) {
    const to = update.upgraded[i]
    if (to) return { update, to }
  }
  return null
}
const updated = data.projects.some((run) => run.updates.length)
const upgrading = data.projects.some((run) => run.updates.some((u) => u.goal === 'latest'))
/** @type {Entry<Outdated>[]} */
const allOutdated = audited.flatMap((run) => run.result.outdated.map((item) => ({ run, item })))

/** Most urgent first, then the most widely shared. @template T @param {Entry<T>[]} entries @param {(item: T) => string} nameOf @param {(item: T) => number} rank */
function groupByName(entries, nameOf, rank) {
  /** @type {Map<string, Group<T>>} */
  const groups = new Map()
  for (const entry of entries) {
    const name = nameOf(entry.item)
    const group = groups.get(name)
    if (group) group.entries.push(entry)
    else groups.set(name, { name, entries: [entry] })
  }
  return [...groups.values()]
    .map((group) => ({ group, rank: Math.min(...group.entries.map((e) => rank(e.item))), shared: projectsOf(group).length }))
    .sort((a, b) => a.rank - b.rank || b.shared - a.shared || a.group.name.localeCompare(b.group.name))
    .map((x) => x.group)
}
/** @template T @param {Group<T>} group */
const projectsOf = (group) => unique(group.entries.map((e) => e.run))

/* ---------- Links and filters in the URL hash ---------- */

/** `view` is 'list', or empty for the default: grouped by project. */
/** @typedef {{ q: string, project: string, level: string, type: string, shared: string, view: string }} Filters */
const NO_FILTERS = { q: '', project: '', level: '', type: '', shared: '', view: '' }

/** @param {string} view @param {Partial<Filters>} [filters] */
function hashFor(view, filters = {}) {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString()
  return `#/${view}${query && `?${query}`}`
}
/** @param {Run} run */
const projectHash = (run) => `#/project/${encodeURIComponent(run.project.name)}`
/** @param {Run} run */
const projectLink = (run) => h('a', { href: projectHash(run) }, run.project.name)

/* ---------- Packages ---------- */

/** A few distinct values, the rest as a number. @param {string[]} values */
function few(values, max = 3) {
  const all = unique(values)
  return all.slice(0, max).join(', ') + (all.length > max ? ` and ${all.length - max} more` : '')
}
/** @param {{ dev: boolean }} x */
const typeOf = (x) => (x.dev ? 'dev' : 'production')
const breaking = () => h('span', { class: 'tag breaking', title: 'The new version may contain breaking changes' }, 'may break')
/** Its own column, empty without a risk, so the badges line up. @param {boolean} risky */
const riskCell = (risky) => h('span', { class: 'risk' }, risky && breaking())
/** @param {Vulnerability} v */
const fixText = (v) => (v.fix ? h('span', {}, h('code', {}, v.fix), v.fixIsBreaking && ' ', v.fixIsBreaking && breaking()) : 'no fix yet')

/** @param {Entry<Vulnerability>} entry */
function fixedCell(entry) {
  const fix = fixedTo(entry)
  return fix ? h('span', {}, labelled('check', 'Fixed:'), fix.to.length ? h('code', {}, fix.to.join(', ')) : 'removed', ' in ', pullLink(fix.update)) : 'not fixed'
}
/** @param {Entry<Outdated>} entry */
function upgradedCell(entry) {
  const upgrade = upgradedTo(entry)
  return upgrade ? h('span', {}, labelled('check', 'Upgraded:'), h('code', {}, upgrade.to.join(', ')), ' in ', pullLink(upgrade.update)) : 'not upgraded'
}

/** The columns of a package list. @param {boolean} across */
const listClass = (across) => `list${across ? '' : ' alone'}${updated ? ' updated' : ''}`

/** One row per package; details are built when opened. @param {Child[]} cells @param {() => Child[]} body */
function disclosure(cells, body) {
  const details = h('details', {
    toggle: () => {
      if (details.childElementCount === 1) details.append(h('div', { class: 'body' }, ...body()))
    },
  }, h('summary', {}, ...cells))
  return details
}

/** @template T @param {Group<T>} group @param {boolean} across */
const projectsCell = (group, across) =>
  across && h('span', { class: 'where' }, few(projectsOf(group).map((r) => r.project.name)))

/**
 * Badges that open the pull requests of a package. The green tick only if every finding is done.
 * @template T @param {Entry<T>[]} entries @param {(entry: Entry<T>) => { update: PageUpdate } | null} find @param {string} done
 */
function pullsCell(entries, find, done) {
  if (!updated) return null
  /** @type {Map<PageUpdate, Run>} */
  const pulls = new Map()
  let n = 0
  for (const entry of entries) {
    const update = find(entry)?.update
    if (!update) continue
    n++
    pulls.set(update, entry.run)
  }
  const all = n === entries.length
  const badges = [...pulls].slice(0, BADGES).map(([{ url }, run], i) => {
    const number = pullNumber(url ?? '')
    const text = i ? number : `${all ? done : `${n} of ${entries.length} ${done.toLowerCase()}`} in ${number}`
    const badge = externalLink(url ?? '', text, all ? 'check' : 'pull')
    badge.setAttribute('class', `tag ${all ? 'fixed' : 'partly'}`)
    badge.setAttribute('title', `Open pull request ${number} of ${run.project.name}`)
    return badge
  })
  return h('span', { class: 'pulls' }, ...badges, pulls.size > BADGES && `and ${pulls.size - BADGES} more`)
}

/** @param {PageUpdate} update @param {Run} run */
function updateNotice(update, run) {
  const latest = update.goal === 'latest'
  const n = update.fixed.filter(Boolean).length
  const newer = update.upgraded.filter(Boolean).length
  const subject = `${latest ? 'Latest versions' : 'Vulnerable dependencies'}${update.package ? `, ${update.package}` : ''}`
  const title = { ready: 'Pull request ready for review', draft: 'Pull request opened, NOT READY to merge', existing: 'Earlier pull request is open', none: 'Not updated' }[update.state]
  return h('div', { class: `notice ${update.state === 'ready' ? 'done' : ''}` },
    h('h2', {}, icon(update.state === 'ready' ? 'circleCheck' : update.state === 'none' ? 'info' : 'pull'), `${subject}: ${title}`),
    newer > 0 && h('p', {}, tag('fixed', `${newer} of ${count(outdatedIn(run), 'outdated dependency', 'outdated dependencies')} upgraded`)),
    n > 0 && h('p', {}, tag('fixed', `${n} of ${count(update.fixed.length, 'vulnerable package version')} fixed`), ` The default branch stays vulnerable until you merge it.`),
    h('ul', {}, ...update.notes.map((note) => h('li', {}, note))),
    update.url && h('p', { class: 'open' }, pullLink(update, 'Open pull request ')))
}

/** @param {Group<Vulnerability>} group @param {boolean} across show projects */
function vulnerabilityRow(group, across) {
  const items = group.entries.map((e) => e.item)
  const severity = SEVERITIES.find((s) => items.some((v) => v.severity === s)) ?? 'info'
  const versions = unique(items.map((v) => v.version))
  const fixes = unique(items.map((v) => v.fix))
  return disclosure(
    [
      h('span', {}, tag(severity)),
      h('span', { class: 'package' }, h('b', {}, group.name), ' ', h('code', {}, few(versions))),
      h('span', { class: 'change' }, fixes.some(Boolean) && labelled('arrow', 'Fix:'),
        ...fixes.slice(0, 2).flatMap((fix, i) => [i > 0 && ', ', fix ? h('code', {}, fix) : 'no fix yet']),
        fixes.length > 2 && ` and ${fixes.length - 2} more`),
      riskCell(items.some((v) => v.fixIsBreaking)),
      pullsCell(group.entries, fixedTo, 'Fixed'),
      projectsCell(group, across),
    ],
    () => {
      /** @type {Map<string, { advisory: Vulnerability['advisories'][number], versions: string[] }>} */
      const advisories = new Map()
      for (const v of items) {
        for (const advisory of v.advisories) {
          const key = JSON.stringify([advisory.url, advisory.title])
          const known = advisories.get(key) ?? { advisory, versions: [] }
          known.versions.push(v.version)
          advisories.set(key, known)
        }
      }
      const usage = group.entries.flatMap(({ run, item }) =>
        (item.usedBy.length ? item.usedBy : [null]).map((use) => ({ run, item, use })))
      return [
        h('ul', { class: 'advisories' }, ...[...advisories.values()].map(({ advisory, versions: affected }) =>
          h('li', {}, tag(advisory.severity), h('span', {}, externalLink(advisory.url, advisory.title),
            versions.length > 1 && h('small', {}, ` affects ${unique(affected).join(', ')}`))))),
        table(`Where ${group.name} is used`, [...(across ? ['Project'] : []), 'Version', 'Fix', ...(updated ? ['Pull request'] : []), 'Workspace', 'Type', 'Dependency path'], usage,
          ({ run, item, use }) => [
            ...(across ? [projectLink(run)] : []),
            h('code', {}, item.version), fixText(item),
            ...(updated ? [fixedCell({ run, item })] : []),
            join(item.root, use?.workspace ?? '.'),
            use ? typeOf(use) : 'unused',
            use ? h('td', { class: 'long' }, use.path.join(' > ')) : h('td', { class: 'long' }, 'In the lockfile, but no workspace appears to use it'),
          ]),
      ]
    },
  )
}

/** @param {Entry<Outdated>[]} entries @param {string} label @param {boolean} across */
const outdatedTable = (entries, label, across) =>
  table(label, [across ? 'Project' : 'Package', 'Current', 'Compatible', 'Latest', 'Update', ...(upgrading ? ['Pull request'] : []), 'Type', 'Used by'], entries, ({ run, item }) => [
    across ? projectLink(run) : h('b', {}, item.name),
    h('code', {}, item.current), item.compatible ? h('code', {}, item.compatible) : '-', h('code', {}, item.latest),
    isOutdated(item) ? h('span', {}, tag(item.bump), isRisky(item) && ' ', isRisky(item) && breaking()) : '-', ...(upgrading ? [isOutdated(item) ? upgradedCell({ run, item }) : '-'] : []), typeOf(item),
    h('td', { class: 'long' }, item.workspaces.map((w) => join(item.root, w)).join(', ')),
  ])

/** @param {Entry<Outdated>[]} entries @param {boolean} across */
const deprecations = (entries, across) =>
  h('ul', { class: 'notes' }, ...entries.filter((e) => e.item.deprecated).map(({ run, item }) =>
    h('li', {}, across ? `${run.project.name}: ` : '', h('b', {}, item.name), ' ', h('code', {}, item.current), ` is deprecated: ${item.deprecated}`)))

/** @param {Group<Outdated>} group @param {boolean} across show projects */
function outdatedRow(group, across) {
  const items = group.entries.map((e) => e.item)
  const bump = BUMPS.find((b) => items.some((o) => isOutdated(o) && o.bump === b))
  const deprecated = items.some((o) => o.deprecated)
  return disclosure(
    [
      h('span', {}, bump ? tag(bump) : tag('deprecated')),
      h('span', { class: 'package' }, h('b', {}, group.name), ' ', h('code', {}, few(items.map((o) => o.current))), bump && deprecated && tag('deprecated')),
      h('span', { class: 'change' }, labelled('arrow', 'Latest:'), h('code', {}, few(items.map((o) => o.latest)))),
      riskCell(items.some(isRisky)),
      pullsCell(group.entries.filter((e) => isOutdated(e.item)), upgradedTo, 'Upgraded'),
      projectsCell(group, across),
    ],
    () => [deprecated && deprecations(group.entries, across), outdatedTable(group.entries, across ? `Projects with ${group.name}` : `Where ${group.name} is used`, across)],
  )
}

const severityRank = (/** @type {Vulnerability} */ v) => SEVERITIES.indexOf(v.severity)
const bumpRank = (/** @type {Outdated} */ o) => (isOutdated(o) ? BUMPS.indexOf(o.bump) : BUMPS.length)

/* ---------- Views ---------- */

/** What the numbers do not cover. Shown wherever an empty or short list could look like good news. */
function coverage() {
  if (!failed.length && !incomplete.length) return null
  /** @param {string} text @param {Run[]} runs */
  const line = (text, runs) => runs.length > 0 && h('p', {}, icon('triangle'), h('b', {}, text), ' ',
    ...runs.flatMap((run, i) => [i ? ', ' : '', projectLink(run)]))
  return h('div', { class: 'notice' }, line('Not audited, missing from all numbers:', failed), line('Not fully checked, may have more problems:', incomplete))
}

function projectsView() {
  const order = Object.keys(STATUS)
  const runs = [...data.projects].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.project.name.localeCompare(b.project.name))
  /** @param {number} n @param {string} kind @param {string} label @param {string} [href] */
  const number = (n, kind, label, href) =>
    h('td', { class: n ? `n ${kind}` : 'n zero' }, n && href ? h('a', { href, 'aria-label': label }, n) : n)
  /** @param {Run | null} run null for all projects */
  const numbers = (run) => {
    const project = run?.project.name ?? ''
    const vulnerabilities = allVulnerabilities.filter((e) => !run || e.run === run)
    const outdated = allOutdated.filter((e) => (!run || e.run === run) && isOutdated(e.item))
    return [
      ...SEVERITIES.map((level) => {
        const n = vulnerabilities.filter((e) => e.item.severity === level).length
        return number(n, level, `${n} ${level} in ${project || 'all projects'}`, hashFor('vulnerabilities', { project, level }))
      }),
      ...BUMPS.map((level) => {
        const n = outdated.filter((e) => e.item.bump === level).length
        return number(n, level, `${n} ${level} in ${project || 'all projects'}`, hashFor('outdated', { project, level }))
      }),
    ]
  }
  /** @param {PageUpdate} update @param {Run} run */
  const pullState = (update, run) => {
    const latest = update.goal === 'latest'
    if (!update.url) return h('div', {}, update.package && `${update.package}: `, latest ? 'not upgraded' : 'not updated')
    const items = !run.ok ? [] : latest ? run.result.outdated : run.result.vulnerabilities
    const own = [...items.entries()].filter(([, item]) => (!update.package || item.name === update.package) && (!('latest' in item) || isOutdated(item)))
    const n = own.filter(([i]) => (latest ? update.upgraded : update.fixed)[i]).length
    const total = own.length
    const done = `${latest ? 'upgraded' : 'fixed'}${update.package ? `: ${update.package}` : ''}`
    return h('div', {}, pullLink(update), ' ',
      update.state === 'existing' ? 'opened earlier' : n === total ? tag('fixed', `${n} of ${n} ${done}`) : `${n} of ${total} ${done}`,
      update.state === 'draft' && ' ', update.state === 'draft' && tag('incomplete', 'Not ready'))
  }
  /** @param {Run} run */
  const pullCell = (run) => (run.updates.length ? h('div', {}, ...run.updates.slice(0, PULLS).map((u) => pullState(u, run)), run.updates.length > PULLS && h('div', {}, `and ${run.updates.length - PULLS} more, see the project`)) : '-')
  const warnings = data.projects.reduce((n, run) => n + warningsOf(run).length, 0)
  const outdated = allOutdated.filter((e) => isOutdated(e.item))
  /** Packages, and how many of them are done everywhere. @template T @param {Entry<T>[]} entries @param {(item: T) => string} nameOf @param {(entry: Entry<T>) => unknown} find */
  const progress = (entries, nameOf, find) => {
    const left = new Set(entries.filter((e) => !find(e)).map((e) => nameOf(e.item)))
    const total = unique(entries.map((e) => nameOf(e.item))).length
    return { total, done: total - left.size }
  }
  const vulnerable = progress(allVulnerabilities, (v) => v.name, fixedTo)
  const newer = progress(outdated, (o) => o.name, upgradedTo)
  const changed = allVulnerabilities.some(fixedTo) || outdated.some(upgradedTo)
  const headline = !audited.length ? 'No project could be audited'
    : vulnerable.total ? count(vulnerable.total, 'vulnerable package')
    : failed.length || incomplete.length ? 'No known vulnerabilities in what was checked'
    : 'No known vulnerabilities'

  return [
    h('div', { class: 'summary' },
      h('h1', { tabindex: '-1' }, headline),
      audited.length > 0 && h('span', {}, newer.total ? `${count(newer.total, 'package')} can be updated` : 'No updates found'),
      vulnerable.done > 0 && tag('fixed', `${vulnerable.done} of ${vulnerable.total} fixed in pull requests`),
      newer.done > 0 && tag('fixed', `${newer.done} of ${newer.total} updated in pull requests`)),
    changed && h('p', { class: 'path' }, 'The numbers below are from before the update.'),
    coverage(),
    h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Projects' }, h('table', { class: 'matrix' },
      h('thead', {},
        h('tr', {}, h('th', { rowspan: '2', scope: 'col' }, 'Project'), h('th', { rowspan: '2', scope: 'col' }, 'Status'),
          updated && h('th', { rowspan: '2', scope: 'col' }, 'Pull request'),
          h('th', { colspan: '5', scope: 'colgroup' }, icon('shield'), 'Vulnerable packages'), h('th', { colspan: '3', scope: 'colgroup' }, icon('circleUp'), 'Outdated dependencies'),
          h('th', { rowspan: '2', scope: 'col', class: 'n' }, 'Warnings')),
        h('tr', {}, ...[...SEVERITIES, ...BUMPS].map((t) => h('th', { scope: 'col', class: 'n' }, icon(KIND_ICONS[t] ?? 'info'), t)))),
      h('tbody', {}, ...runs.map((run) => h('tr', {},
        h('th', { scope: 'row' }, projectLink(run)), h('td', {}, tag(run.status, STATUS[run.status])), updated && h('td', { class: 'pull' }, pullCell(run)),
        ...(run.ok
          ? [...numbers(run), number(warningsOf(run).length, 'incomplete', `${warningsOf(run).length} warnings in ${run.project.name}`, projectHash(run))]
          : [h('td', { colspan: '9', class: 'error' }, run.error)])))),
      audited.length > 0 && data.projects.length > 1 && h('tfoot', {}, h('tr', {},
        h('th', { scope: 'row' }, 'Total'), h('td', {}, failed.length ? `${audited.length} of ${data.projects.length}` : ''), updated && h('td'),
        ...numbers(null), number(warnings, 'incomplete', ''))))),
  ]
}

/** @typedef {{ view: string, title: string, none: string, levelLabel: string, icon: IconName, levels: readonly string[] }} ListOptions */
/**
 * @template T
 * @param {ListOptions} options
 * @param {Filters} filters
 * @param {Entry<T>[]} entries
 * @param {{ name: (item: T) => string, text: (item: T) => string, level: (item: T, level: string) => boolean, type: (item: T, type: string) => boolean, rank: (item: T) => number, row: (group: Group<T>, across: boolean) => Node }} by
 */
function listView(options, filters, entries, by) {
  const several = data.projects.length > 1
  const results = h('div')
  const status = h('p', { class: 'count', role: 'status' })
  const haystacks = new Map(entries.map((e) => [e, `${e.run.project.name} ${by.name(e.item)} ${by.text(e.item)}`.toLowerCase()]))
  const names = unique(entries.map((e) => by.name(e.item))).length

  /** Projects that the reader closed; they stay closed when the filters change. @type {Set<Run>} */
  const closed = new Set()

  /** @param {Group<T>[]} groups @param {boolean} across */
  const packageList = (groups, across) => {
    const list = h('div', { class: listClass(across) })
    return [list, addRows(list, groups, (group) => by.row(group, across))]
  }

  /** One section per project, the most urgent first. @param {Entry<T>[]} found */
  const projectSections = (found) =>
    unique(found.map((e) => e.run))
      .map((run) => {
        const own = found.filter((e) => e.run === run)
        return { run, own, rank: Math.min(...own.map((e) => by.rank(e.item))) }
      })
      .sort((a, b) => a.rank - b.rank || b.own.length - a.own.length || a.run.project.name.localeCompare(b.run.project.name))
      .map(({ run, own }) => {
        const groups = groupByName(own, by.name, by.rank)
        const levels = options.levels.map((level) => ({ level, n: own.filter((e) => by.level(e.item, level)).length }))
        const section = h('details', {
          class: 'project', open: !closed.has(run),
          toggle: () => { section.hasAttribute('open') ? closed.delete(run) : closed.add(run) },
        },
        h('summary', {}, h('h2', {}, icon('folder'), run.project.name), h('span', { class: 'count', title: count(groups.length, 'package') }, icon('package'), groups.length, hidden(groups.length === 1 ? ' package' : ' packages')),
          ...levels.filter(({ n }) => n).map(({ level, n }) => levelCount(level, n))),
        ...packageList(groups, false))
        return section
      })

  const update = () => {
    const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean)
    const matching = entries.filter((e) =>
      (!filters.project || e.run.project.name === filters.project) &&
      (!filters.level || by.level(e.item, filters.level)) &&
      (!filters.type || by.type(e.item, filters.type)) &&
      words.every((word) => haystacks.get(e)?.includes(word)))
    const groups = groupByName(matching, by.name, by.rank).filter((g) => !filters.shared || projectsOf(g).length > 1)
    status.textContent = `${groups.length === names ? names : `${groups.length} of ${names}`} ${names === 1 ? 'package' : 'packages'}, ${count(groups.reduce((n, g) => n + g.entries.length, 0), 'finding')}`
    const content = several && filters.view !== 'list' ? projectSections(groups.flatMap((g) => g.entries)) : packageList(groups, true)
    results.replaceChildren(...content.filter((c) => c !== null))
    reset.setAttribute('href', hashFor(options.view, { view: filters.view }))
    reset.toggleAttribute('hidden', !Object.entries(filters).some(([key, value]) => key !== 'view' && value))
    keepView(filters.view)
    if (!groups.length) results.replaceChildren(h('p', { class: 'empty' }, failed.some((r) => r.project.name === filters.project) ? 'This project was not audited, so nothing is known about it.'
      : entries.length ? 'No package matches these filters.' : options.none))
  }
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer
  // Waits for a pause in typing: long lists take a moment, and browsers limit replaceState calls.
  const change = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (!results.isConnected) return
      history.replaceState(null, '', hashFor(options.view, filters))
      update()
    }, 120)
  }
  /** @param {keyof Filters} key @param {string} label @param {IconName} name @param {[string, string][]} choices */
  const select = (key, label, name, choices) => h('label', { class: 'field', title: label }, icon(name), h('select', {
    'aria-label': label,
    change: (event) => { filters[key] = /** @type {HTMLSelectElement} */ (event.target).value; change() },
  }, ...choices.map(([value, text]) => h('option', { value, selected: filters[key] === value }, text))))

  const reset = h('a', { class: 'reset' }, icon('x'), 'Clear filters')
  const form = h('form', { class: 'filters', submit: (event) => event.preventDefault() },
    h('label', { class: 'field search' }, icon('search'), h('input', {
      type: 'search', 'aria-label': 'Search', value: filters.q, placeholder: 'Search package, title, path', autocomplete: 'off', spellcheck: 'false',
      input: (event) => { filters.q = /** @type {HTMLInputElement} */ (event.target).value; change() },
    })),
    select('project', 'Project', 'folder', [['', 'All projects'], .../** @type {[string, string][]} */ (data.projects.map((r) => [r.project.name, r.ok ? r.project.name : `${r.project.name} (failed)`]))]),
    select('level', options.levelLabel, options.icon, [['', `Any ${options.levelLabel.toLowerCase()}`], .../** @type {[string, string][]} */ (options.levels.map((l) => [l, l]))]),
    select('type', 'Type', 'package', [['', 'Any type'], ['production', 'production'], ['dev', 'dev'], ...(options.view === 'vulnerabilities' ? [/** @type {[string, string]} */ (['unused', 'unused'])] : [])]),
    several && h('label', { class: 'check' }, h('input', {
      type: 'checkbox', checked: Boolean(filters.shared),
      change: (event) => { filters.shared = /** @type {HTMLInputElement} */ (event.target).checked ? '1' : ''; change() },
    }), 'In several projects'))
  const layout = several && h('fieldset', { class: 'layout' }, h('legend', {}, 'View'),
    ...[{ value: '', text: 'Grouped by project', name: /** @type {const} */ ('tree') }, { value: 'list', text: 'List', name: /** @type {const} */ ('list') }].map(({ value, text, name }) => h('label', { title: text }, h('input', {
      type: 'radio', name: 'view', value, 'aria-label': text, checked: (filters.view === 'list' ? 'list' : '') === value,
      change: () => { filters.view = value; change() },
    }), h('span', {}, icon(name)))))
  update()
  return [h('h1', { tabindex: '-1' }, options.title), coverage(), form, h('div', { class: 'bar' }, status, reset, layout), results]
}

/** @param {Filters} filters */
const vulnerabilitiesView = (filters) => listView(
  { view: 'vulnerabilities', title: 'Vulnerable packages', levelLabel: 'Severity', icon: 'shield', levels: SEVERITIES,
    none: audited.length ? 'No known vulnerabilities in what was checked.' : 'No project could be audited.' },
  filters, allVulnerabilities, {
    name: (v) => v.name,
    text: (v) => [v.version, ...v.advisories.flatMap((a) => [a.title, a.url]), ...v.usedBy.flatMap((u) => [join(v.root, u.workspace), u.path.join(' > ')])].join(' '),
    level: (v, level) => v.severity === level,
    type: (v, type) => (type === 'unused' ? !v.usedBy.length : v.usedBy.length > 0 && typeOf({ dev: v.usedBy.every((u) => u.dev) }) === type),
    rank: severityRank,
    row: vulnerabilityRow,
  })

/** @param {Filters} filters */
const outdatedView = (filters) => listView(
  { view: 'outdated', title: 'Outdated direct dependencies', levelLabel: 'Update', icon: 'circleUp', levels: [...BUMPS, 'deprecated'],
    none: audited.length ? 'No updates found in what was checked.' : 'No project could be audited.' },
  filters, allOutdated, {
    name: (o) => o.name,
    text: (o) => [o.current, o.latest, o.deprecated ? `deprecated ${o.deprecated}` : '', ...o.workspaces.map((w) => join(o.root, w))].join(' '),
    level: (o, level) => (level === 'deprecated' ? o.deprecated !== null : isOutdated(o) && o.bump === level),
    type: (o, type) => typeOf(o) === type,
    rank: bumpRank,
    row: outdatedRow,
  })

/** @param {Run} run */
function projectView(run) {
  const head = [
    h('h1', { tabindex: '-1' }, run.project.name, ' ', tag(run.status, STATUS[run.status])),
    h('p', { class: 'path' }, labelled('folder', 'Project folder:', run.project.path)),
  ]
  if (!run.ok) return [...head, h('div', { class: 'notice failed' }, h('p', {}, icon('circleX'), h('b', {}, 'This project was not audited.'), ' Nothing is known about its dependencies.'), h('p', {}, run.error))]

  const { result } = run
  const warnings = warningsOf(run)
  const vulnerabilities = groupByName(result.vulnerabilities.map((item) => ({ run, item })), (v) => v.name, severityRank)
  const outdated = result.outdated.map((item) => ({ run, item })).sort((a, b) => bumpRank(a.item) - bumpRank(b.item))
  const newer = outdated.filter((e) => isOutdated(e.item))
  const list = h('div', { class: listClass(false) })
  const more = addRows(list, vulnerabilities, (group) => vulnerabilityRow(group, false))
  return [
    ...head,
    result.source && h('p', { class: 'path' }, labelled('branch', 'Audited commit, the latest from origin:', result.source.branch, ' ', h('code', {}, result.source.commit.slice(0, 7)))),
    h('p', { class: 'path' }, labelled('bot', 'Markdown for AI agents:', run.report)),
    ...run.updates.map((u) => updateNotice(u, run)),
    warnings.length > 0 && h('div', { class: 'notice' }, h('h2', {}, icon('triangle'), 'Not fully checked'), h('ul', {}, ...warnings.map((w) => h('li', {}, w)))),
    h('h2', {}, icon('shield'), `Vulnerable packages (${vulnerabilities.length}${vulnerabilities.length < result.vulnerabilities.length ? `, in ${result.vulnerabilities.length} versions` : ''})`),
    vulnerabilities.length ? list : h('p', {}, warnings.length ? 'No known vulnerabilities in what was checked.' : 'No known vulnerabilities.'),
    more,
    h('h2', {}, icon('circleUp'), `Outdated direct dependencies (${newer.length})`),
    newer.length ? outdatedTable(newer, 'Outdated direct dependencies', false) : h('p', {}, warnings.length ? 'No updates found in what was checked.' : 'Everything is up to date.'),
    outdated.some((e) => e.item.deprecated) && h('h2', {}, icon('archive'), 'Deprecated'),
    outdated.some((e) => e.item.deprecated) && deprecations(outdated, false),
    h('h2', {}, icon('tree'), 'Workspaces'),
    table('Workspaces', ['Workspace', 'Package manager', 'Checks available'],
      result.roots.flatMap((root) => root.workspaces.map((workspace) => ({ root, workspace }))),
      ({ root, workspace }) => [join(root.path, workspace.path), root.pm, h('td', { class: 'long' }, workspace.scripts.join(', ') || '-')]),
  ]
}

/* ---------- Page ---------- */

const view = h('main')
/** @type {[string, string, IconName][]} */
const VIEWS = [['', 'Projects', 'folder'], ['vulnerabilities', 'Vulnerabilities', 'shield'], ['outdated', 'Outdated', 'circleUp']]
const links = VIEWS.map(([name, text, symbol]) => h('a', { href: hashFor(name) }, icon(symbol), h('span', { class: 'label', 'data-text': text }, text)))
/** "5 minutes ago", in the largest unit that fits. @param {string} date */
function ago(date) {
  const minutes = Math.floor((Date.now() - Date.parse(date)) / 60_000)
  if (minutes < 1) return 'just now'
  const format = new Intl.RelativeTimeFormat('en')
  if (minutes < 60) return format.format(-minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? format.format(-hours, 'hour') : format.format(-Math.floor(hours / 24), 'day')
}
const time = h('time', { datetime: data.date, title: new Date(data.date).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' }) }, ago(data.date))
// The page may stay open for hours. Browsers slow timers down in background tabs and stop them during sleep.
const refreshTime = () => { time.textContent = ago(data.date) }
setInterval(refreshTime, 30_000)
document.addEventListener('visibilitychange', refreshTime)
document.body.append(
  h('header', {}, h('span', { class: 'title' }, 'Dependency audit'), h('nav', { 'aria-label': 'Views' }, ...links),
    time),
  view)

/** The other tab opens in the same view, grouped or list. @param {string} layout */
function keepView(layout) {
  VIEWS.forEach(([name], i) => name && links[i]?.setAttribute('href', hashFor(name, { view: layout })))
}

function render() {
  const [path = '', query = ''] = location.hash.replace(/^#\/?/, '').split(/\?(.*)/s)
  const params = new URLSearchParams(query)
  const filters = /** @type {Filters} */ (Object.fromEntries(Object.keys(NO_FILTERS).map((key) => [key, params.get(key) ?? ''])))
  const run = path.startsWith('project/') && data.projects.find((r) => projectHash(r) === `#/${path}`)
  const content = run ? projectView(run) : path === 'vulnerabilities' ? vulnerabilitiesView(filters) : path === 'outdated' ? outdatedView(filters) : projectsView()
  view.replaceChildren(...content.filter((c) => c instanceof Node))
  VIEWS.forEach(([name], i) => {
    if (name === (run ? null : path)) links[i]?.setAttribute('aria-current', 'page')
    else links[i]?.removeAttribute('aria-current')
  })
  document.title = `${run ? run.project.name : VIEWS.find(([name]) => name === path)?.[1] ?? 'Projects'} - Dependency audit`
}
render()
addEventListener('hashchange', () => {
  render()
  scrollTo(0, 0)
  view.querySelector('h1')?.focus()
})
