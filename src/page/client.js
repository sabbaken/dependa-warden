// Inlined into the HTML report by html.ts. Everything in the data comes from lockfiles
// and the npm registry, so it reaches the DOM only as text, never as markup.
/** @import { Outdated, Severity, Vulnerability } from '../audit.ts' */
/** @import { PageData } from '../html.ts' */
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

/** @param {string} kind @param {string} [text] */
const tag = (kind, text = kind) => h('span', { class: `tag ${kind}` }, text)

/** Links only to web pages; anything else (javascript:, file:) stays plain text. @param {string} url @param {string} text */
function externalLink(url, text) {
  const ok = URL.canParse(url) && ['http:', 'https:'].includes(new URL(url).protocol)
  return ok ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : h('span', {}, text)
}

/** "#12" from the address of a pull request. @param {string} url */
const pullNumber = (url) => `#${url.match(/\/pull\/(\d+)/)?.[1] ?? '?'}`
/** @param {Run} run @param {string} [text] */
const pullLink = ({ update }, text = '') => update?.url && externalLink(update.url, `${text}${pullNumber(update.url)}`)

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

const audited = data.projects.filter((run) => run.ok)
const failed = data.projects.filter((run) => !run.ok)
const incomplete = data.projects.filter((run) => run.status === 'incomplete')
/** @type {Entry<Vulnerability>[]} */
const allVulnerabilities = audited.flatMap((run) => run.result.vulnerabilities.map((item) => ({ run, item })))
/** The versions that replace it in the pull request, or null if that does not fix it. @param {Entry<Vulnerability>} entry */
const fixedTo = ({ run, item }) => (run.ok && run.update?.fixed[run.result.vulnerabilities.indexOf(item)]) || null
const updated = data.projects.some((run) => run.update)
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

/** @typedef {{ q: string, project: string, level: string, type: string, shared: string }} Filters */
const NO_FILTERS = { q: '', project: '', level: '', type: '', shared: '' }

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
/** @param {Vulnerability} v */
const fixText = (v) => (v.fix ? h('span', {}, h('code', {}, v.fix), v.fixIsBreaking && ' may break') : 'no fix yet')

/** @param {Entry<Vulnerability>} entry */
function fixedCell(entry) {
  const to = fixedTo(entry)
  return to ? h('span', {}, tag('fixed', '✓'), ' ', to.length ? h('code', {}, to.join(', ')) : 'removed', ' in ', pullLink(entry.run)) : 'not fixed'
}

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

/** The green tick only if every finding is fixed. @param {Entry<Vulnerability>[]} entries */
function fixedTag(entries) {
  const n = entries.filter(fixedTo).length
  if (!n) return null
  return n === entries.length ? tag('fixed', '✓ Fixed in pull request') : tag('partly', `${n} of ${entries.length} fixed in pull requests`)
}

/** @param {Run} run */
function updateNotice(run) {
  const { update } = run
  if (!update) return null
  const n = update.fixed.filter(Boolean).length
  const title = { ready: 'Pull request ready for review', draft: 'Pull request opened, NOT READY to merge', existing: 'Earlier pull request is open', none: 'Not updated' }[update.state]
  return h('div', { class: `notice ${update.state === 'ready' ? 'done' : ''}` },
    h('h2', {}, title),
    n > 0 && h('p', {}, tag('fixed', '✓'), ` ${n} of ${count(update.fixed.length, 'vulnerable package version')} fixed. The default branch stays vulnerable until you merge it.`),
    h('ul', {}, ...update.notes.map((note) => h('li', {}, note))),
    update.url && h('p', { class: 'open' }, pullLink(run, 'Open pull request ')))
}

/** @param {Group<Vulnerability>} group @param {boolean} across show projects */
function vulnerabilityRow(group, across) {
  const items = group.entries.map((e) => e.item)
  const severity = SEVERITIES.find((s) => items.some((v) => v.severity === s)) ?? 'info'
  const versions = unique(items.map((v) => v.version))
  const fixes = items.map((v) => (v.fix ? v.fix + (v.fixIsBreaking ? ' (may break)' : '') : 'no fix yet'))
  return disclosure(
    [
      h('span', {}, tag(severity)),
      h('span', { class: 'package' }, h('b', {}, group.name), ' ', h('code', {}, few(versions)), fixedTag(group.entries)),
      h('span', { class: 'change' }, 'Fix: ', few(fixes, 2)),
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
  table(label, [across ? 'Project' : 'Package', 'Current', 'Compatible', 'Latest', 'Update', 'Type', 'Used by'], entries, ({ run, item }) => [
    across ? projectLink(run) : h('b', {}, item.name),
    h('code', {}, item.current), item.compatible ? h('code', {}, item.compatible) : '-', h('code', {}, item.latest),
    isOutdated(item) ? tag(item.bump) : '-', typeOf(item),
    h('td', { class: 'long' }, item.workspaces.map((w) => join(item.root, w)).join(', ')),
  ])

/** @param {Entry<Outdated>[]} entries @param {boolean} across */
const deprecations = (entries, across) =>
  h('ul', { class: 'notes' }, ...entries.filter((e) => e.item.deprecated).map(({ run, item }) =>
    h('li', {}, across ? `${run.project.name}: ` : '', h('b', {}, item.name), ' ', h('code', {}, item.current), ` is deprecated: ${item.deprecated}`)))

/** @param {Group<Outdated>} group */
function outdatedRow(group) {
  const items = group.entries.map((e) => e.item)
  const bump = BUMPS.find((b) => items.some((o) => isOutdated(o) && o.bump === b))
  const deprecated = items.some((o) => o.deprecated)
  return disclosure(
    [
      h('span', {}, bump ? tag(bump) : tag('deprecated')),
      h('span', { class: 'package' }, h('b', {}, group.name), ' ', h('code', {}, few(items.map((o) => o.current))), bump && deprecated && tag('deprecated')),
      h('span', { class: 'change' }, 'Latest: ', few(items.map((o) => o.latest))),
      projectsCell(group, true),
    ],
    () => [deprecated && deprecations(group.entries, true), outdatedTable(group.entries, `Projects with ${group.name}`, true)],
  )
}

const severityRank = (/** @type {Vulnerability} */ v) => SEVERITIES.indexOf(v.severity)
const bumpRank = (/** @type {Outdated} */ o) => (isOutdated(o) ? BUMPS.indexOf(o.bump) : BUMPS.length)

/* ---------- Views ---------- */

/** What the numbers do not cover. Shown wherever an empty or short list could look like good news. */
function coverage() {
  if (!failed.length && !incomplete.length) return null
  /** @param {string} text @param {Run[]} runs */
  const line = (text, runs) => runs.length > 0 && h('p', {}, h('b', {}, text), ' ',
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
  /** @param {Run} run */
  const pullCell = (run) => {
    const { update } = run
    if (!update) return '-'
    if (!update.url) return 'not updated'
    const n = update.fixed.filter(Boolean).length
    return h('span', {}, pullLink(run, 'Open '), ' ',
      update.state === 'existing' ? 'opened earlier' : n === update.fixed.length ? tag('fixed', `✓ ${n} of ${n} fixed`) : `${n} of ${update.fixed.length} fixed`,
      update.state === 'draft' && ' ', update.state === 'draft' && tag('incomplete', 'Not ready'))
  }
  const fixed = allVulnerabilities.filter(fixedTo).length
  const warnings = data.projects.reduce((n, run) => n + warningsOf(run).length, 0)
  const packages = unique(allVulnerabilities.map((e) => e.item.name)).length
  const affected = unique(allVulnerabilities.map((e) => e.run)).length
  const outdated = allOutdated.filter((e) => isOutdated(e.item))
  const headline = !audited.length ? 'No project could be audited'
    : packages ? `${count(packages, 'distinct vulnerable package')} in ${affected} of ${count(audited.length, 'audited project')}`
    : failed.length || incomplete.length ? 'No known vulnerabilities in what was checked'
    : 'No known vulnerabilities'

  return [
    h('h1', { tabindex: '-1' }, headline),
    audited.length > 0 && h('p', {}, outdated.length
      ? `${count(unique(outdated.map((e) => e.item.name)).length, 'direct dependency', 'direct dependencies')} can be updated.`
      : 'No updates found for direct dependencies.'),
    fixed > 0 && h('p', {}, tag('fixed', '✓'), ` ${fixed} of ${count(allVulnerabilities.length, 'vulnerable finding')} fixed in pull requests. The numbers below are from before the update and hold until you merge.`),
    coverage(),
    h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Projects' }, h('table', { class: 'matrix' },
      h('thead', {},
        h('tr', {}, h('th', { rowspan: '2', scope: 'col' }, 'Project'), h('th', { rowspan: '2', scope: 'col' }, 'Status'),
          updated && h('th', { rowspan: '2', scope: 'col' }, 'Pull request'),
          h('th', { colspan: '5', scope: 'colgroup' }, 'Vulnerable packages'), h('th', { colspan: '3', scope: 'colgroup' }, 'Outdated dependencies'),
          h('th', { rowspan: '2', scope: 'col', class: 'n' }, 'Warnings')),
        h('tr', {}, ...[...SEVERITIES, ...BUMPS].map((t) => h('th', { scope: 'col', class: 'n' }, t)))),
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

/** @typedef {{ view: string, title: string, none: string, levelLabel: string, levels: readonly string[] }} ListOptions */
/**
 * @template T
 * @param {ListOptions} options
 * @param {Filters} filters
 * @param {Entry<T>[]} entries
 * @param {{ name: (item: T) => string, text: (item: T) => string, level: (item: T, level: string) => boolean, type: (item: T, type: string) => boolean, rank: (item: T) => number, row: (group: Group<T>) => Node }} by
 */
function listView(options, filters, entries, by) {
  const results = h('div', { class: 'list' })
  const status = h('p', { class: 'count', role: 'status' })
  const haystacks = new Map(entries.map((e) => [e, `${e.run.project.name} ${by.name(e.item)} ${by.text(e.item)}`.toLowerCase()]))
  const names = unique(entries.map((e) => by.name(e.item))).length

  const update = () => {
    const words = filters.q.toLowerCase().split(/\s+/).filter(Boolean)
    const matching = entries.filter((e) =>
      (!filters.project || e.run.project.name === filters.project) &&
      (!filters.level || by.level(e.item, filters.level)) &&
      (!filters.type || by.type(e.item, filters.type)) &&
      words.every((word) => haystacks.get(e)?.includes(word)))
    const groups = groupByName(matching, by.name, by.rank).filter((g) => !filters.shared || projectsOf(g).length > 1)
    status.textContent = `${groups.length === names ? names : `${groups.length} of ${names}`} ${names === 1 ? 'package' : 'packages'}, ${count(groups.reduce((n, g) => n + g.entries.length, 0), 'finding')}`
    view.querySelector('.list + .more')?.remove()
    results.replaceChildren()
    const more = addRows(results, groups, by.row)
    if (more) results.after(more)
    if (!groups.length) results.append(h('p', { class: 'empty' }, failed.some((r) => r.project.name === filters.project) ? 'This project was not audited, so nothing is known about it.'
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
  /** @param {keyof Filters} key @param {string} label @param {[string, string][]} choices */
  const select = (key, label, choices) => h('label', {}, label, h('select', {
    change: (event) => { filters[key] = /** @type {HTMLSelectElement} */ (event.target).value; change() },
  }, ...choices.map(([value, text]) => h('option', { value, selected: filters[key] === value }, text))))

  const form = h('form', { class: 'filters', submit: (event) => event.preventDefault() },
    h('label', { class: 'search' }, 'Search', h('input', {
      type: 'search', value: filters.q, placeholder: 'Package, title, path', autocomplete: 'off', spellcheck: 'false',
      input: (event) => { filters.q = /** @type {HTMLInputElement} */ (event.target).value; change() },
    })),
    select('project', 'Project', [['', 'All'], .../** @type {[string, string][]} */ (data.projects.map((r) => [r.project.name, r.ok ? r.project.name : `${r.project.name} (failed)`]))]),
    select('level', options.levelLabel, [['', 'All'], .../** @type {[string, string][]} */ (options.levels.map((l) => [l, l]))]),
    select('type', 'Type', [['', 'All'], ['production', 'production'], ['dev', 'dev'], ...(options.view === 'vulnerabilities' ? [/** @type {[string, string]} */ (['unused', 'unused'])] : [])]),
    data.projects.length > 1 && h('label', { class: 'check' }, h('input', {
      type: 'checkbox', checked: Boolean(filters.shared),
      change: (event) => { filters.shared = /** @type {HTMLInputElement} */ (event.target).checked ? '1' : ''; change() },
    }), 'In several projects'),
    h('a', { href: hashFor(options.view), class: 'reset' }, 'Clear filters'))
  // Rows are added after the view is in the document, so "Show more" can sit beside the list.
  queueMicrotask(update)
  return [h('h1', { tabindex: '-1' }, options.title), coverage(), form, status, results]
}

/** @param {Filters} filters */
const vulnerabilitiesView = (filters) => listView(
  { view: 'vulnerabilities', title: 'Vulnerable packages', levelLabel: 'Severity', levels: SEVERITIES,
    none: audited.length ? 'No known vulnerabilities in what was checked.' : 'No project could be audited.' },
  filters, allVulnerabilities, {
    name: (v) => v.name,
    text: (v) => [v.version, ...v.advisories.flatMap((a) => [a.title, a.url]), ...v.usedBy.flatMap((u) => [join(v.root, u.workspace), u.path.join(' > ')])].join(' '),
    level: (v, level) => v.severity === level,
    type: (v, type) => (type === 'unused' ? !v.usedBy.length : v.usedBy.length > 0 && typeOf({ dev: v.usedBy.every((u) => u.dev) }) === type),
    rank: severityRank,
    row: (group) => vulnerabilityRow(group, true),
  })

/** @param {Filters} filters */
const outdatedView = (filters) => listView(
  { view: 'outdated', title: 'Outdated direct dependencies', levelLabel: 'Update', levels: [...BUMPS, 'deprecated'],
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
    h('p', { class: 'path' }, run.project.path),
  ]
  if (!run.ok) return [...head, h('div', { class: 'notice failed' }, h('p', {}, h('b', {}, 'This project was not audited.'), ' Nothing is known about its dependencies.'), h('p', {}, run.error))]

  const { result } = run
  const warnings = warningsOf(run)
  const vulnerabilities = groupByName(result.vulnerabilities.map((item) => ({ run, item })), (v) => v.name, severityRank)
  const outdated = result.outdated.map((item) => ({ run, item })).sort((a, b) => bumpRank(a.item) - bumpRank(b.item))
  const newer = outdated.filter((e) => isOutdated(e.item))
  const list = h('div', { class: 'list alone' })
  const more = addRows(list, vulnerabilities, (group) => vulnerabilityRow(group, false))
  return [
    ...head,
    result.source && h('p', { class: 'path' }, `Audited: latest ${result.source.branch} at ${result.source.commit.slice(0, 7)} from origin`),
    h('p', { class: 'path' }, 'Markdown for AI agents: ', run.report),
    updateNotice(run),
    warnings.length > 0 && h('div', { class: 'notice' }, h('h2', {}, 'Not fully checked'), h('ul', {}, ...warnings.map((w) => h('li', {}, w)))),
    h('h2', {}, `Vulnerable packages (${vulnerabilities.length}${vulnerabilities.length < result.vulnerabilities.length ? `, in ${result.vulnerabilities.length} versions` : ''})`),
    vulnerabilities.length ? list : h('p', {}, warnings.length ? 'No known vulnerabilities in what was checked.' : 'No known vulnerabilities.'),
    more,
    h('h2', {}, `Outdated direct dependencies (${newer.length})`),
    newer.length ? outdatedTable(newer, 'Outdated direct dependencies', false) : h('p', {}, warnings.length ? 'No updates found in what was checked.' : 'Everything is up to date.'),
    outdated.some((e) => e.item.deprecated) && h('h2', {}, 'Deprecated'),
    outdated.some((e) => e.item.deprecated) && deprecations(outdated, false),
    h('h2', {}, 'Workspaces'),
    table('Workspaces', ['Workspace', 'Package manager', 'Checks available'],
      result.roots.flatMap((root) => root.workspaces.map((workspace) => ({ root, workspace }))),
      ({ root, workspace }) => [join(root.path, workspace.path), root.pm, h('td', { class: 'long' }, workspace.scripts.join(', ') || '-')]),
  ]
}

/* ---------- Page ---------- */

const view = h('main')
/** @type {[string, string][]} */
const VIEWS = [['', 'Projects'], ['vulnerabilities', 'Vulnerabilities'], ['outdated', 'Outdated']]
const links = VIEWS.map(([name, text]) => h('a', { href: hashFor(name) }, text))
document.body.append(
  h('header', {}, h('span', { class: 'title' }, 'Dependency audit'), h('nav', { 'aria-label': 'Views' }, ...links),
    h('time', { datetime: data.date }, new Date(data.date).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' }))),
  view)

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
