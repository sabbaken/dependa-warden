// Inlined into the HTML report by html.ts. Everything in the data comes from lockfiles
// and the npm registry, so it reaches the DOM only as text, never as markup.
/** @import { Outdated, Severity, Vulnerability } from '../audit.ts' */
/** @import { Tool } from '../toolchain.ts' */
/** @import { Child, IconName } from './common.js' */
/** @import { PageData, PageUpdate } from '../html.ts' */
/** @typedef {PageData['projects'][number]} Run */
/** @template T @typedef {{ run: Run, item: T }} Entry */
/** @template T @typedef {{ name: string, entries: Entry<T>[] }} Group */

import { SEVERITIES, BUMPS, STATUS, h, KIND_ICONS, icon, hidden, labelled, tag, levelCount, emptyState, externalLink, pullNumber, addRows, table, count, unique, timeAgo, exactTime, logo } from './common.js'

/** @type {PageData} */
const data = JSON.parse(/** @type {HTMLElement} */ (document.getElementById('data')).textContent ?? '')

/** Pull requests of one project in the table of all projects. */
const PULLS = 6
/** Pull requests of one package in a list; the opened row has all of them. */
const BADGES = 3

/** @param {PageUpdate} update @param {string} [text] */
const pullLink = (update, text = '') => update.url && externalLink(update.url, `${text}${pullNumber(update.url)}`, 'pull')

/* ---------- Data helpers ---------- */

/** @param {string} root @param {string} path */
const join = (root, path) => [root, path].filter((part) => part !== '.').join('/') || '(root)'
/** @param {Run} run */
const warningsOf = (run) => (run.ok ? unique(run.result.warnings) : [])
/** Entries that are only deprecated or waiting have nothing newer to move to now. @param {Outdated} o */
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
/** A column only for those who set a minimum release age. */
const anyWaiting = allOutdated.some((e) => e.item.waiting)
/** No safe version may be installed yet, so nothing can be done now. @param {Vulnerability} v */
const isFixWaiting = (v) => !v.fix && Boolean(v.waiting)
/** Vulnerabilities in the column "waiting", also while the switch counts them by severity. */
const waitingFixes = allVulnerabilities.filter((e) => isFixWaiting(e.item))
const anyFixWaiting = waitingFixes.length > 0
const waitingSet = new Set(waitingFixes.map((e) => e.item))
/** All with a safe version that is too new, also those with another fix. */
const waitingEntries = allVulnerabilities.filter((e) => e.item.waiting)

/** Whether versions that are too new to install count as updates. The reader can switch it; it is kept in the URL hash. */
let countNew = false
/** What the audit says, without them. */
const original = new Map(allOutdated.map(({ item }) => [item, { latest: item.latest, bump: item.bump, compatible: item.compatible }]))
const originalFix = new Map(allVulnerabilities.map(({ item }) => [item, { fix: item.fix, fixIsBreaking: item.fixIsBreaking }]))
const originalStatus = new Map(data.projects.map((run) => [run, run.status]))
/** Changes the findings in place, so every number, list and status follows, and pull requests still find their entries. @param {boolean} on */
function showNew(on) {
  for (const { item } of allOutdated) {
    const { waiting } = item
    Object.assign(item, on && waiting ? { latest: waiting.version, bump: waiting.bump, compatible: waiting.compatible } : original.get(item))
  }
  for (const { item } of allVulnerabilities) {
    const { waiting } = item
    Object.assign(item, on && waiting ? { fix: waiting.version, fixIsBreaking: waiting.isBreaking } : originalFix.get(item))
  }
  for (const run of audited) {
    const status = originalStatus.get(run) ?? run.status
    run.status = on && status === 'clean' && run.result.outdated.some((o) => o.waiting) ? 'outdated' : status
  }
}

/** Node.js and package managers are not packages, but lists show them too, before the packages. */
const allTools = audited.flatMap((run) => (run.result.tools ?? []).map((item) => ({ run, item })))
/** @param {Tool} t */
const isUnsafe = (t) => t.state === 'eol' || t.state === 'vulnerable'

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
  const query = new URLSearchParams(Object.entries({ ...filters, new: countNew ? '1' : '' }).filter(([, value]) => value)).toString()
  return `#/${view}${query && `?${query}`}`
}
/** @param {Run} run */
const projectHash = (run) => hashFor(`project/${encodeURIComponent(run.project.name)}`)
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
const fixText = (v) => {
  const risky = v.fix ? v.fixIsBreaking : v.waiting?.isBreaking
  return v.fix || v.waiting ? h('span', {}, v.fix && h('code', {}, v.fix), !v.fix && waitingText(v), risky && ' ', risky && breaking(), v.fix && v.waiting && h('br'), v.fix && waitingText(v)) : 'no fix yet'
}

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
  const now = items.filter((v) => !isFixWaiting(v))
  const severity = SEVERITIES.find((s) => (now.length ? now : items).some((v) => v.severity === s)) ?? 'info'
  const waiting = lastWaiting(items)
  const versions = unique(items.map((v) => v.version))
  const fixes = unique(now.map((v) => v.fix))
  return disclosure(
    [
      h('span', {}, tag(now.length ? severity : 'waiting')),
      h('span', { class: 'package' }, h('b', {}, group.name), ' ', h('code', {}, few(versions)), !now.length && ' ', !now.length && tag(severity)),
      h('span', { class: 'change' }, fixes.some(Boolean) && labelled('arrow', 'Fix:'),
        ...fixes.slice(0, 2).flatMap((fix, i) => [i > 0 && ', ', fix ? h('code', {}, fix) : 'no fix yet']),
        fixes.length > 2 && ` and ${fixes.length - 2} more`,
        waiting && fixes.length > 0 && h('br'), waiting && waitingText(waiting)),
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

const WAITING = 'Too new for the minimum release age of the project, so the package manager does not install it yet'
/** The newest version, if it may not be installed yet, and when it may. @param {Outdated | Vulnerability} o */
const waitingText = (o) => o.waiting && h('span', { class: 'until', title: `${WAITING}. It can from ${exactTime(o.waiting.until)}.` }, icon('clock'), countNew ? 'can be installed' : h('code', {}, o.waiting.version), ` from ${new Date(o.waiting.until).toLocaleDateString('en', { month: 'short', day: 'numeric' })}`)

/** The one that waits longest. @template {Outdated | Vulnerability} T @param {T[]} items */
const lastWaiting = (items) => items.filter((o) => o.waiting).sort((a, b) => (b.waiting?.until ?? '').localeCompare(a.waiting?.until ?? ''))[0]

const hideNew = /** @type {HTMLInputElement} */ (h('input', {
  type: 'checkbox',
  change: () => {
    const [path = '', query = ''] = location.hash.replace(/^#\/?/, '').split(/\?(.*)/s)
    const params = new URLSearchParams(query)
    if (hideNew.checked) params.delete('new')
    else params.set('new', '1')
    history.replaceState(null, '', `#/${path}${params.size ? `?${params}` : ''}`)
    render()
    // It moved into the new content.
    hideNew.focus()
  },
}))
/** How many versions wait, and the switch that counts them, at the right above a table. @param {Entry<Outdated | Vulnerability>[]} entries */
function waitingSwitch(entries) {
  const n = unique(entries.filter((e) => e.item.waiting).map((e) => e.item.name)).length
  return n > 0 && h('label', { class: 'switch', title: 'They are newer than the minimum release age of their project allows. Switch this off to count them as if they could be installed.' },
    hideNew, h('span', {}, icon('clock'), `Hide versions too new to install (${n})`))
}

/** Why versions wait. @param {Extract<Run, { ok: true }>} run @param {string} effect */
const agePolicy = (run, effect) => run.result.roots.flatMap(({ path, pm, releaseAge }) => (releaseAge
    ? [h('p', { class: 'path' }, `${path === '.' ? '' : `${path}: `}${pm} installs a release only when it is ${ageText(releaseAge.minutes)} old, set in ${releaseAge.from}. ${effect}`)] : []))
/** @param {number} minutes */
const ageText = (minutes) => (minutes % 1440 === 0 ? count(minutes / 1440, 'day') : minutes % 60 === 0 ? count(minutes / 60, 'hour') : count(Math.round(minutes), 'minute'))

/**
 * The two tables of a project have the same columns in the same places: what can be installed now, and what is too new.
 * @param {Entry<Outdated>[]} entries @param {string} label @param {boolean} later the versions that wait @param {Tool[]} [tools] rows before the packages
 */
function projectTable(entries, label, later, tools = []) {
  const columns = [['Package', 'name'], ['Current', 'version'], ['Compatible', 'version'], ['Latest', 'version'], ['Update', 'update'],
    ...(upgrading ? [['Pull request', 'pr']] : []), ['Type', 'type'], ['Used by', 'used'], ...(later ? [['Can be installed from', 'date']] : [])]
  /** @param {string} name @param {(string | null)[]} versions @param {typeof BUMPS[number] | null} bump @param {Child} pull @param {string} type @param {string[]} places @param {string} [until] */
  const row = (name, versions, bump, pull, type, places, until) => [
    h('b', {}, name), ...versions.map((v) => (v ? h('code', {}, v) : '-')),
    h('span', {}, bump && tag(bump), bump === 'major' && ' ', bump === 'major' && breaking()),
    ...(upgrading ? [pull] : []), type, places.join(', '), ...(until ? [exactTime(until)] : []),
  ]
  const box = table(label, columns.map(([title = '']) => title), [
    ...tools.map((t) => () => row(toolName(t), [t.version, t.compatible, t.latest], t.bump, '-', 'tool', t.places)),
    ...entries.map(({ run, item: o }) => () => {
      const places = o.workspaces.map((w) => join(o.root, w))
      return later && o.waiting
        ? row(o.name, [o.current, o.waiting.compatible, o.waiting.version], o.waiting.bump, '-', typeOf(o), places, o.waiting.until)
        : row(o.name, [o.current, o.compatible, o.latest], o.bump, upgradedCell({ run, item: o }), typeOf(o), places)
    }),
  ], (cells) => cells())
  const grid = box.querySelector('table')
  grid?.classList.add('aligned')
  grid?.prepend(h('colgroup', {}, ...columns.map(([, kind = '']) => h('col', { class: `col-${kind}` }))))
  return box
}

/** @param {Entry<Outdated>[]} entries @param {string} label @param {boolean} across */
const outdatedTable = (entries, label, across) =>
  table(label, [across ? 'Project' : 'Package', 'Current', 'Compatible', 'Latest', 'Update', ...(upgrading ? ['Pull request'] : []), 'Type', 'Used by'], [
    ...entries.map(({ run, item }) => () => [
      across ? projectLink(run) : h('b', {}, item.name),
      h('code', {}, item.current), item.compatible ? h('code', {}, item.compatible) : '-',
      h('span', {}, (isOutdated(item) || !item.waiting) && h('code', {}, item.latest), isOutdated(item) && item.waiting && h('br'), waitingText(item)),
      isOutdated(item) ? h('span', {}, tag(item.bump), isRisky(item) && ' ', isRisky(item) && breaking()) : item.waiting ? tag('waiting') : '-', ...(upgrading ? [isOutdated(item) ? upgradedCell({ run, item }) : '-'] : []), typeOf(item),
      h('td', { class: 'long' }, item.workspaces.map((w) => join(item.root, w)).join(', ')),
    ]),
  ], (cells) => cells())

/** @param {Entry<Outdated>[]} entries @param {boolean} across */
const deprecations = (entries, across) =>
  h('ul', { class: 'notes' }, ...entries.filter((e) => e.item.deprecated).map(({ run, item }) =>
    h('li', {}, across ? `${run.project.name}: ` : '', h('b', {}, item.name), ' ', h('code', {}, item.current), ` is deprecated: ${item.deprecated}`)))

/** @param {Group<Outdated>} group @param {boolean} across show projects */
function outdatedRow(group, across) {
  const items = group.entries.map((e) => e.item)
  const bump = BUMPS.find((b) => items.some((o) => isOutdated(o) && o.bump === b))
  const deprecated = items.some((o) => o.deprecated)
  const waiting = lastWaiting(items)
  const newer = bump ? items.filter(isOutdated) : waiting ? [] : items
  return disclosure(
    [
      h('span', {}, tag(bump ?? (waiting ? 'waiting' : 'deprecated'))),
      h('span', { class: 'package' }, h('b', {}, group.name), ' ', h('code', {}, few(items.map((o) => o.current))), (bump || waiting) && deprecated && tag('deprecated')),
      h('span', { class: 'change' }, newer.length > 0 && h('div', {}, labelled('arrow', 'Latest:'), h('code', {}, few(newer.map((o) => o.latest)))), waiting && waitingText(waiting)),
      riskCell(items.some(isRisky)),
      pullsCell(group.entries.filter((e) => isOutdated(e.item)), upgradedTo, 'Upgraded'),
      projectsCell(group, across),
    ],
    () => [deprecated && deprecations(group.entries, across), outdatedTable(group.entries, across ? `Projects with ${group.name}` : `Where ${group.name} is used`, across)],
  )
}

const severityRank = (/** @type {Vulnerability} */ v) => SEVERITIES.indexOf(v.severity) + (isFixWaiting(v) ? SEVERITIES.length : 0)
const bumpRank = (/** @type {Outdated} */ o) => (isOutdated(o) ? BUMPS.indexOf(o.bump) : o.deprecated ? BUMPS.length : BUMPS.length + 1)

/* ---------- Node.js and package managers ---------- */

/** @param {Tool} t */
const toolName = (t) => (t.name === 'node' ? 'Node.js' : t.name)
/** @param {Tool} t */
const toolState = (t) => (t.state === 'outdated' ? tag(t.bump ?? 'outdated')
  : tag(t.state, { eol: 'end of life', vulnerable: 'vulnerable', unchecked: 'not checked', unset: 'not set', current: 'up to date' }[t.state]))

/** Marks a cell as the first of a group of columns: a line separates it from the group before. @param {HTMLElement} cell */
function startGroup(cell) {
  cell.classList.add('start')
  return cell
}

/** The worst version of each tool in the table of all projects. The name, version and state have their own cells, so that they line up in all rows. @param {Run} run @param {boolean} node */
function toolCells(run, node) {
  const tools = run.ok ? (run.result.tools ?? []).filter((t) => (t.name === 'node') === node) : []
  // They are sorted, the worst first.
  const worst = tools.filter((t, i) => tools.findIndex((o) => o.name === t.name) === i)
  if (!worst.length) return [h('td', { colspan: node ? '2' : '3', class: node && 'start' }, '-')]
  /** @param {(tool: Tool) => Node | string | null | undefined | false} content @param {boolean} [first] of this group of cells */
  const cell = (content, first) => h('td', { class: first ? 'tool' : 'tool next' }, ...worst.map((t) => h('div', { title: t.latest ? `Latest: ${t.latest}` : '' }, content(t))))
  const version = cell((t) => t.version && h('code', {}, t.version), node)
  return [
    ...(node ? [startGroup(version)] : [cell((t) => t.name, true), version]),
    cell((t) => (t.state === 'current' ? h('span', { class: 'done', title: 'up to date' }, icon('check'), hidden('up to date')) : toolState(t))),
  ]
}

/** @param {Entry<Tool>[]} entries @param {boolean} across show projects */
const toolTable = (entries, across) =>
  table('Node.js and package manager', [across ? 'Project' : 'Tool', 'Set to', 'Version', 'Compatible', 'Latest', 'State', 'Where'], entries, ({ run, item: t }) => [
    across ? projectLink(run) : h('b', {}, toolName(t)), t.declared ? h('td', { class: 'long' }, h('code', {}, t.declared)) : '-',
    ...[t.version, t.compatible, t.latest].map((v) => (v ? h('code', {}, v) : '-')),
    h('span', {}, toolState(t), t.endOfLife && ` since ${t.endOfLife}`), h('td', { class: 'long' }, t.places.join(', ') || '-'),
  ])

/** Node.js first, then the package managers. @param {Entry<Tool>[]} entries */
const groupTools = (entries) => groupByName(entries, toolName, (t) => (t.name === 'node' ? 0 : 1))

/** @param {Group<Tool>} group @param {boolean} across show projects @param {boolean} byBump show the size of the update, not the danger */
function toolRow(group, across, byBump) {
  const items = group.entries.map((e) => e.item)
  const bump = byBump && BUMPS.find((b) => items.some((t) => t.bump === b))
  const unsafe = items.find((t) => t.state === 'eol') ?? items.find(isUnsafe)
  const latest = items.flatMap((t) => t.latest ?? [])
  return disclosure(
    [
      h('span', {}, bump ? tag(bump) : unsafe && toolState(unsafe)),
      h('span', { class: 'package' }, h('b', {}, group.name), ' ', h('code', {}, few(items.flatMap((t) => t.version ?? []))), bump && unsafe && toolState(unsafe)),
      h('span', { class: 'change' }, latest.length > 0 && labelled('arrow', 'Latest:'), h('code', {}, few(latest))),
      riskCell(items.some((t) => t.bump === 'major')),
      updated && h('span', { class: 'pulls' }),
      projectsCell(group, across),
    ],
    () => [toolTable(group.entries, across), h('p', { class: 'path' }, 'Updates do not change this version. Change it by hand in the files listed under "Where".')],
  )
}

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
    const vulnerabilityCells = SEVERITIES.map((level) => {
      const n = vulnerabilities.filter((e) => e.item.severity === level && !isFixWaiting(e.item)).length
      return number(n, level, `${n} ${level} in ${project || 'all projects'}`, hashFor('vulnerabilities', { project, level }))
    })
    if (anyFixWaiting) {
      const n = waitingFixes.filter((e) => !run || e.run === run).length
      vulnerabilityCells.push(number(n, 'later', `${n} waiting for a fix in ${project || 'all projects'}`, hashFor('vulnerabilities', { project, level: 'waiting' })))
    }
    const outdatedCells = BUMPS.map((level) => {
      const n = outdated.filter((e) => e.item.bump === level).length
      return number(n, level, `${n} ${level} in ${project || 'all projects'}`, hashFor('outdated', { project, level }))
    })
    if (anyWaiting) {
      const n = allOutdated.filter((e) => (!run || e.run === run) && e.item.waiting).length
      outdatedCells.push(number(n, 'later', `${n} waiting in ${project || 'all projects'}`, hashFor('outdated', { project, level: 'waiting' })))
    }
    for (const [first] of [vulnerabilityCells, outdatedCells]) if (first) startGroup(first)
    return [...vulnerabilityCells, ...outdatedCells]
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
  const waiting = unique(allOutdated.filter((e) => e.item.waiting).map((e) => e.item.name)).length
  const waitingFix = unique(allVulnerabilities.filter((e) => isFixWaiting(e.item)).map((e) => e.item.name)).length
  const changed = allVulnerabilities.some(fixedTo) || outdated.some(upgradedTo)
  const headline = !audited.length ? 'No project could be audited'
    : vulnerable.total ? count(vulnerable.total, 'vulnerable package')
    : failed.length || incomplete.length ? 'No known vulnerabilities in what was checked'
    : 'No known vulnerabilities in packages'

  return [
    h('div', { class: 'summary' },
      h('h1', { tabindex: '-1' }, headline),
      waitingFix > 0 && h('span', {}, `${waitingFix} waiting for a fix that can be installed`),
      audited.length > 0 && h('span', {}, newer.total ? `${count(newer.total, 'package')} ${countNew ? (newer.total === 1 ? 'has a newer version' : 'have newer versions') : 'can be updated'}` : waiting ? 'Nothing to update now' : 'No updates found'),
      vulnerable.done > 0 && tag('fixed', `${vulnerable.done} of ${vulnerable.total} fixed in pull requests`),
      newer.done > 0 && tag('fixed', `${newer.done} of ${newer.total} updated in pull requests`),
      waitingSwitch([...allOutdated, ...waitingEntries])),
    changed && h('p', { class: 'path' }, 'The numbers below are from before the update.'),
    coverage(),
    h('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Projects' }, h('table', { class: 'matrix' },
      h('thead', {},
        h('tr', {}, h('th', { rowspan: '2', scope: 'col' }, 'Project'), h('th', { rowspan: '2', scope: 'col' }, 'Status'),
          updated && h('th', { rowspan: '2', scope: 'col', class: 'start' }, 'Pull request'),
          h('th', { colspan: anyFixWaiting ? '6' : '5', scope: 'colgroup', class: 'start' }, icon('shield'), 'Vulnerable packages'), h('th', { colspan: anyWaiting ? '4' : '3', scope: 'colgroup', class: 'start' }, icon('circleUp'), 'Outdated dependencies'),
          h('th', { rowspan: '2', colspan: '2', scope: 'colgroup', class: 'start' }, 'Node.js'), h('th', { rowspan: '2', colspan: '3', scope: 'colgroup' }, 'Package manager'),
          h('th', { rowspan: '2', scope: 'col', class: 'n' }, 'Warnings')),
        h('tr', {}, ...[...SEVERITIES, ...(anyFixWaiting ? ['waiting'] : []), ...BUMPS, ...(anyWaiting ? ['waiting'] : [])].map((t) => h('th', { scope: 'col', title: t === 'waiting' ? WAITING : '', class: t === SEVERITIES[0] || t === BUMPS[0] ? 'n start' : 'n' }, icon(KIND_ICONS[t] ?? 'info'), t)))),
      h('tbody', {}, ...runs.map((run) => h('tr', {},
        h('th', { scope: 'row' }, projectLink(run)), h('td', {}, tag(run.status, STATUS[run.status])), updated && h('td', { class: 'pull start' }, pullCell(run)),
        ...(run.ok
          ? [...numbers(run), ...toolCells(run, true), ...toolCells(run, false), number(warningsOf(run).length, 'incomplete', `${warningsOf(run).length} warnings in ${run.project.name}`, projectHash(run))]
          : [h('td', { colspan: String(14 + Number(anyWaiting) + Number(anyFixWaiting)), class: 'error start' }, run.error)])))),
      audited.length > 0 && data.projects.length > 1 && h('tfoot', {}, h('tr', {},
        h('th', { scope: 'row' }, 'Total'), h('td', {}, failed.length ? `${audited.length} of ${data.projects.length}` : ''), updated && h('td', { class: 'start' }),
        ...numbers(null), h('td', { colspan: '5', class: 'start' }), number(warnings, 'incomplete', ''))))),
  ]
}

/** @typedef {{ view: string, title: string, none: () => Node, levelLabel: string, icon: IconName, levels: readonly string[] }} ListOptions */
/**
 * @template T
 * @param {ListOptions} options
 * @param {Filters} filters
 * @param {Entry<T>[]} entries
 * @param {{ entries: Entry<Tool>[], byBump: boolean, rank: (tool: Tool) => number }} tools shown before the packages
 * @param {{ name: (item: T) => string, text: (item: T) => string, level: (item: T, level: string) => boolean, type: (item: T, type: string) => boolean, rank: (item: T) => number, row: (group: Group<T>, across: boolean) => Node }} by
 */
function listView(options, filters, entries, tools, by) {
  const several = data.projects.length > 1
  const results = h('div')
  const status = h('p', { class: 'count', role: 'status' })
  const haystacks = new Map(entries.map((e) => [e, `${e.run.project.name} ${by.name(e.item)} ${by.text(e.item)}`.toLowerCase()]))
  const toolHaystacks = new Map(tools.entries.map((e) => [e, [e.run.project.name, toolName(e.item), e.item.name, e.item.declared, e.item.version, e.item.latest, e.item.state === 'eol' ? 'end of life' : e.item.state, ...e.item.places].join(' ').toLowerCase()]))
  const names = unique(entries.map((e) => by.name(e.item))).length

  /** Projects that the reader closed; they stay closed when the filters change. @type {Set<Run>} */
  const closed = new Set()

  /** @param {Group<Tool>[]} toolGroups @param {Group<T>[]} groups @param {boolean} across */
  const packageList = (toolGroups, groups, across) => {
    const list = h('div', { class: listClass(across) })
    return [list, addRows(list, [
      ...toolGroups.map((group) => () => toolRow(group, across, tools.byBump)),
      ...groups.map((group) => () => by.row(group, across)),
    ], (row) => row())]
  }

  /** One section per project, the most urgent first. @param {Entry<Tool>[]} foundTools @param {Entry<T>[]} found */
  const projectSections = (foundTools, found) =>
    unique([...foundTools, ...found].map((e) => e.run))
      .map((run) => {
        const own = found.filter((e) => e.run === run)
        const ownTools = foundTools.filter((e) => e.run === run)
        return { run, own, ownTools, rank: Math.min(...own.map((e) => by.rank(e.item)), ...ownTools.map((e) => tools.rank(e.item))) }
      })
      .sort((a, b) => a.rank - b.rank || b.own.length - a.own.length || a.run.project.name.localeCompare(b.run.project.name))
      .map(({ run, own, ownTools }) => {
        const groups = groupByName(own, by.name, by.rank)
        const toolGroups = groupTools(ownTools)
        const levels = options.levels.map((level) => ({ level, n: own.filter((e) => by.level(e.item, level)).length }))
        const toolNames = toolGroups.map((g) => g.name).join(', ')
        const section = h('details', {
          class: 'project', open: !closed.has(run),
          toggle: () => { section.hasAttribute('open') ? closed.delete(run) : closed.add(run) },
        },
        h('summary', {}, h('h2', {}, icon('folder'), run.project.name), h('span', { class: 'count', title: count(groups.length, 'package') }, icon('package'), groups.length, hidden(groups.length === 1 ? ' package' : ' packages')),
          toolGroups.length > 0 && h('span', { class: `tag ${tools.byBump ? 'outdated' : 'vulnerable'}` }, icon('terminal'), toolNames),
          ...levels.filter(({ n }) => n).map(({ level, n }) => levelCount(level, n))),
        ...packageList(toolGroups, groups, false))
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
    const toolGroups = groupTools(tools.entries.filter((e) =>
      (!filters.project || e.run.project.name === filters.project) &&
      (!filters.level || (tools.byBump && e.item.bump === filters.level)) &&
      (!filters.type || filters.type === 'tool') &&
      words.every((word) => toolHaystacks.get(e)?.includes(word)))).filter((g) => !filters.shared || projectsOf(g).length > 1)
    const foundTools = toolGroups.flatMap((g) => g.entries)
    const found = groups.flatMap((g) => g.entries)
    status.textContent = [
      ...toolGroups.map((g) => g.name),
      `${groups.length === names ? names : `${groups.length} of ${names}`} ${names === 1 ? 'package' : 'packages'}`,
      count(foundTools.length + found.length, 'finding'),
    ].join(', ')
    const content = several && filters.view !== 'list' ? projectSections(foundTools, found) : packageList(toolGroups, groups, true)
    results.replaceChildren(...content.filter((c) => c !== null))
    reset.setAttribute('href', hashFor(options.view, { view: filters.view }))
    reset.toggleAttribute('hidden', !Object.entries(filters).some(([key, value]) => key !== 'view' && value))
    keepView(filters.view)
    if (!groups.length && !toolGroups.length) results.replaceChildren(failed.some((r) => r.project.name === filters.project) ? emptyState('incomplete', 'This project was not audited', 'Nothing is known about its dependencies.')
      : entries.length || tools.entries.length ? emptyState('none', 'Nothing matches these filters') : options.none())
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
  }, ...choices.map(([value, text]) => h('option', { value, selected: filters[key] === value }, text))), icon('chevronDown'))

  const reset = h('a', { class: 'reset' }, icon('x'), 'Clear filters')
  const form = h('form', { class: 'filters', submit: (event) => event.preventDefault() },
    h('label', { class: 'field search' }, icon('search'), h('input', {
      type: 'search', 'aria-label': 'Search', value: filters.q, placeholder: 'Search package, title, path', autocomplete: 'off', spellcheck: 'false',
      input: (event) => { filters.q = /** @type {HTMLInputElement} */ (event.target).value; change() },
    })),
    select('project', 'Project', 'folder', [['', 'All projects'], .../** @type {[string, string][]} */ (data.projects.map((r) => [r.project.name, r.ok ? r.project.name : `${r.project.name} (failed)`]))]),
    select('level', options.levelLabel, options.icon, [['', `Any ${options.levelLabel.toLowerCase()}`], .../** @type {[string, string][]} */ (options.levels.map((l) => [l, l]))]),
    select('type', 'Type', 'package', [['', 'Any type'], ['production', 'production'], ['dev', 'dev'], ...(options.view === 'vulnerabilities' ? [/** @type {[string, string]} */ (['unused', 'unused'])] : []), ['tool', 'Node.js, package manager']]),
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
  return [h('div', { class: 'summary' }, h('h1', { tabindex: '-1' }, options.title), waitingSwitch(options.view === 'outdated' ? allOutdated : waitingEntries)), coverage(), form, h('div', { class: 'bar' }, status, reset, layout), results]
}

/** An empty list of all projects. @param {string} title */
const nothingFound = (title) => (!audited.length ? emptyState('incomplete', 'No project could be audited')
  : failed.length || incomplete.length || allTools.some((e) => e.item.state === 'unset') || audited.some((run) => !run.result.tools)
    ? emptyState('incomplete', title, 'Not everything could be checked. Open a project to see what is missing.')
    : emptyState('clean', title))

/** @param {Filters} filters */
const vulnerabilitiesView = (filters) => listView(
  { view: 'vulnerabilities', title: 'Vulnerabilities', levelLabel: 'Severity', icon: 'shield', levels: [...SEVERITIES, ...(anyFixWaiting ? ['waiting'] : [])],
    none: () => nothingFound('No known vulnerabilities in what was checked') },
  // Their severity is unknown. They rank like "high", which has the same color.
  filters, allVulnerabilities, { entries: allTools.filter((e) => isUnsafe(e.item)), byBump: false, rank: () => SEVERITIES.indexOf('high') }, {
    name: (v) => v.name,
    text: (v) => [v.version, v.waiting ? `waiting ${v.waiting.version}` : '', ...v.advisories.flatMap((a) => [a.title, a.url]), ...v.usedBy.flatMap((u) => [join(v.root, u.workspace), u.path.join(' > ')])].join(' '),
    level: (v, level) => (level === 'waiting' ? waitingSet.has(v) : v.severity === level && !isFixWaiting(v)),
    type: (v, type) => (type === 'unused' ? !v.usedBy.length : v.usedBy.length > 0 && typeOf({ dev: v.usedBy.every((u) => u.dev) }) === type),
    rank: severityRank,
    row: vulnerabilityRow,
  })

/** @param {Filters} filters */
const outdatedView = (filters) => listView(
  { view: 'outdated', title: 'Outdated', levelLabel: 'Update', icon: 'circleUp', levels: [...BUMPS, 'deprecated', ...(anyWaiting ? ['waiting'] : [])],
    none: () => nothingFound('No updates found in what was checked') },
  filters, allOutdated, { entries: allTools.filter((e) => e.item.bump), byBump: true, rank: (t) => (t.bump ? BUMPS.indexOf(t.bump) : BUMPS.length) }, {
    name: (o) => o.name,
    text: (o) => [o.current, o.latest, o.waiting ? `waiting ${o.waiting.version}` : '', o.deprecated ? `deprecated ${o.deprecated}` : '', ...o.workspaces.map((w) => join(o.root, w))].join(' '),
    level: (o, level) => (level === 'deprecated' ? o.deprecated !== null : level === 'waiting' ? Boolean(o.waiting) : isOutdated(o) && o.bump === level),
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
  const allFindings = result.vulnerabilities.map((item) => ({ run, item }))
  const findings = allFindings.filter((e) => !isFixWaiting(e.item))
  const vulnerabilities = groupByName(findings, (v) => v.name, severityRank)
  const early = groupByName(allFindings.filter((e) => isFixWaiting(e.item)), (v) => v.name, severityRank)
  const outdated = result.outdated.map((item) => ({ run, item })).sort((a, b) => bumpRank(a.item) - bumpRank(b.item))
  const newer = outdated.filter((e) => isOutdated(e.item))
  const waiting = outdated.filter((e) => e.item.waiting)
  const tools = (result.tools ?? []).map((item) => ({ run, item }))
  const unsafeTools = tools.filter((e) => isUnsafe(e.item))
  const unsafe = groupTools(unsafeTools)
  const newerTools = tools.map((e) => e.item).filter((t) => t.bump)
  const found = unsafe.length + vulnerabilities.length
  const versions = unsafeTools.length + findings.length
  const partly = warnings.length > 0 || !result.tools || tools.some((e) => e.item.state === 'unset')
  const gaps = [
    warnings.length > 0 && 'Not everything could be checked, see "Not fully checked" above.',
    !result.tools && 'The versions of Node.js and the package manager were not checked.',
    tools.some((e) => e.item.state === 'unset') && 'The project does not set every version of Node.js and the package manager, so those were not checked.',
  ]
  const later = waiting.length > 0 && `${count(waiting.length, 'newer version is', 'newer versions are')} too new to install yet, see below.`
  const earlyFixes = early.length > 0 && `${count(early.length, 'vulnerable package waits', 'vulnerable packages wait')} for a fix that is too new to install yet, see below.`
  const earlyList = h('div', { class: listClass(false) })
  const moreEarly = addRows(earlyList, early, (group) => vulnerabilityRow(group, false))
  const list = h('div', { class: listClass(false) })
  const more = addRows(list, [
    ...unsafe.map((group) => () => toolRow(group, false, false)),
    ...vulnerabilities.map((group) => () => vulnerabilityRow(group, false)),
  ], (row) => row())
  return [
    ...head,
    result.source && h('p', { class: 'path' }, labelled('branch', 'Audited commit, the latest from origin:', result.source.branch, ' ', h('code', {}, result.source.commit.slice(0, 7)))),
    h('p', { class: 'path' }, labelled('bot', 'Markdown for AI agents:', run.report)),
    ...run.updates.map((u) => updateNotice(u, run)),
    warnings.length > 0 && h('div', { class: 'notice' }, h('h2', {}, icon('triangle'), 'Not fully checked'), h('ul', {}, ...warnings.map((w) => h('li', {}, w)))),
    h('h2', {}, icon('shield'), `Vulnerabilities (${found}${found < versions ? `, in ${versions} versions` : ''})`),
    found ? list : earlyFixes ? emptyState('waiting', 'No vulnerability can be fixed now', earlyFixes, ...gaps)
      : partly ? emptyState('incomplete', 'No known vulnerabilities in what was checked', ...gaps) : emptyState('clean', 'No known vulnerabilities'),
    more,
    early.length > 0 && h('h2', {}, icon('clock'), `Vulnerable, fix too new to install yet (${early.length})`),
    ...(early.length ? [...agePolicy(run, 'Until then, these vulnerabilities cannot be fixed.'), earlyList, moreEarly] : []),
    result.tools && h('h2', {}, icon('terminal'), 'Node.js and package manager'),
    result.tools && h('p', { class: 'path' }, 'From package.json, version files, Dockerfiles and GitHub workflows. "Version" is the newest release that the project allows.'),
    result.tools && toolTable(tools, false),
    h('h2', {}, icon('circleUp'), `Outdated (${newerTools.length + newer.length})`),
    newerTools.length + newer.length ? projectTable(newer, 'Outdated', false, newerTools)
      : partly ? emptyState('incomplete', 'No updates found in what was checked', later, ...gaps)
      : later ? emptyState('waiting', 'No newer version can be installed now', later) : emptyState('clean', 'Everything is up to date'),
    waiting.length > 0 && h('h2', {}, icon('clock'), `Too new to install yet (${waiting.length})`),
    ...(waiting.length ? [...agePolicy(run, 'Until then, these versions do not count as outdated.'), projectTable(waiting, 'Too new to install yet', true)] : []),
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
const back = h('a', { class: 'back' }, icon('chevronLeft'), logo(), 'Dependa Warden')
document.body.append(
  h('header', {}, h('span', { class: 'title' }, back), h('nav', { 'aria-label': 'Views' }, ...links),
    timeAgo(data.date)),
  view)

let lastLayout = ''
/** The other tab opens in the same view, grouped or list. @param {string} layout */
function keepView(layout) {
  lastLayout = layout
  VIEWS.forEach(([name], i) => links[i]?.setAttribute('href', hashFor(name, name ? { view: layout } : {})))
}

function render() {
  const [path = '', query = ''] = location.hash.replace(/^#\/?/, '').split(/\?(.*)/s)
  const params = new URLSearchParams(query)
  const filters = /** @type {Filters} */ (Object.fromEntries(Object.keys(NO_FILTERS).map((key) => [key, params.get(key) ?? ''])))
  countNew = (anyWaiting || waitingEntries.length > 0) && params.get('new') === '1'
  hideNew.checked = !countNew
  keepView(lastLayout)
  const run = path.startsWith('project/') && data.projects.find((r) => `project/${encodeURIComponent(r.project.name)}` === path)
  // The page of a project has a table for each, so the switch is not there and changes nothing.
  showNew(countNew && !run)
  const content = run ? projectView(run) : path === 'vulnerabilities' ? vulnerabilitiesView(filters) : path === 'outdated' ? outdatedView(filters) : projectsView()
  view.replaceChildren(...content.filter((c) => c instanceof Node))
  VIEWS.forEach(([name], i) => {
    if (name === (run ? null : path)) links[i]?.setAttribute('aria-current', 'page')
    else links[i]?.removeAttribute('aria-current')
  })
  // One level up, wherever the user came from: to the projects of this report, and from there to all reports.
  const [parent, label] = run || path === 'vulnerabilities' || path === 'outdated' ? [hashFor(''), 'Projects'] : ['index.html', 'All reports']
  back.setAttribute('href', parent)
  back.title = label
  back.setAttribute('aria-label', `Dependa Warden, back to ${label}`)
  document.title = `${run ? run.project.name : VIEWS.find(([name]) => name === path)?.[1] ?? 'Projects'} - Dependa Warden`
}
render()
addEventListener('hashchange', () => {
  render()
  scrollTo(0, 0)
  view.querySelector('h1')?.focus()
})
