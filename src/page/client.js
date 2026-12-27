// Inlined into the HTML report by html.ts. Everything in the data comes from lockfiles
// and the npm registry, so it reaches the DOM only as text, never as markup.
/** @import { Outdated, Severity, Vulnerability } from '../audit.ts' */
/** @import { Tool } from '../toolchain.ts' */
/** @import { Child, IconName } from './common.js' */
/** @import { PageData, PageUpdate } from '../html.ts' */
/** @typedef {PageData['projects'][number]} Run */
/** @template T @typedef {{ run: Run, item: T }} Entry */
/** @template T @typedef {{ name: string, entries: Entry<T>[] }} Group */

import { SEVERITIES, BUMPS, STATUS, h, KIND_ICONS, icon, hidden, labelled, tag, levelCount, externalLink, pullNumber, addRows, table, count, unique, timeAgo, logo } from './common.js'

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

/** @param {Entry<Outdated>[]} entries @param {string} label @param {boolean} across @param {Tool[]} [tools] rows before the packages */
const outdatedTable = (entries, label, across, tools = []) =>
  table(label, [across ? 'Project' : 'Package', 'Current', 'Compatible', 'Latest', 'Update', ...(upgrading ? ['Pull request'] : []), 'Type', 'Used by'], [
    ...tools.map((t) => () => [
      h('b', {}, toolName(t)), ...[t.version, t.compatible, t.latest].map((v) => (v ? h('code', {}, v) : '-')),
      h('span', {}, t.bump && tag(t.bump), t.bump === 'major' && ' ', t.bump === 'major' && breaking()), ...(upgrading ? ['-'] : []), 'tool',
      h('td', { class: 'long' }, t.places.join(', ')),
    ]),
    ...entries.map(({ run, item }) => () => [
      across ? projectLink(run) : h('b', {}, item.name),
      h('code', {}, item.current), item.compatible ? h('code', {}, item.compatible) : '-', h('code', {}, item.latest),
      isOutdated(item) ? h('span', {}, tag(item.bump), isRisky(item) && ' ', isRisky(item) && breaking()) : '-', ...(upgrading ? [isOutdated(item) ? upgradedCell({ run, item }) : '-'] : []), typeOf(item),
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
      const n = vulnerabilities.filter((e) => e.item.severity === level).length
      return number(n, level, `${n} ${level} in ${project || 'all projects'}`, hashFor('vulnerabilities', { project, level }))
    })
    const outdatedCells = BUMPS.map((level) => {
      const n = outdated.filter((e) => e.item.bump === level).length
      return number(n, level, `${n} ${level} in ${project || 'all projects'}`, hashFor('outdated', { project, level }))
    })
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
  const changed = allVulnerabilities.some(fixedTo) || outdated.some(upgradedTo)
  const headline = !audited.length ? 'No project could be audited'
    : vulnerable.total ? count(vulnerable.total, 'vulnerable package')
    : failed.length || incomplete.length ? 'No known vulnerabilities in what was checked'
    : 'No known vulnerabilities in packages'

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
          updated && h('th', { rowspan: '2', scope: 'col', class: 'start' }, 'Pull request'),
          h('th', { colspan: '5', scope: 'colgroup', class: 'start' }, icon('shield'), 'Vulnerable packages'), h('th', { colspan: '3', scope: 'colgroup', class: 'start' }, icon('circleUp'), 'Outdated dependencies'),
          h('th', { rowspan: '2', colspan: '2', scope: 'colgroup', class: 'start' }, 'Node.js'), h('th', { rowspan: '2', colspan: '3', scope: 'colgroup' }, 'Package manager'),
          h('th', { rowspan: '2', scope: 'col', class: 'n' }, 'Warnings')),
        h('tr', {}, ...[...SEVERITIES, ...BUMPS].map((t) => h('th', { scope: 'col', class: t === SEVERITIES[0] || t === BUMPS[0] ? 'n start' : 'n' }, icon(KIND_ICONS[t] ?? 'info'), t)))),
      h('tbody', {}, ...runs.map((run) => h('tr', {},
        h('th', { scope: 'row' }, projectLink(run)), h('td', {}, tag(run.status, STATUS[run.status])), updated && h('td', { class: 'pull start' }, pullCell(run)),
        ...(run.ok
          ? [...numbers(run), ...toolCells(run, true), ...toolCells(run, false), number(warningsOf(run).length, 'incomplete', `${warningsOf(run).length} warnings in ${run.project.name}`, projectHash(run))]
          : [h('td', { colspan: '14', class: 'error start' }, run.error)])))),
      audited.length > 0 && data.projects.length > 1 && h('tfoot', {}, h('tr', {},
        h('th', { scope: 'row' }, 'Total'), h('td', {}, failed.length ? `${audited.length} of ${data.projects.length}` : ''), updated && h('td', { class: 'start' }),
        ...numbers(null), h('td', { colspan: '5', class: 'start' }), number(warnings, 'incomplete', ''))))),
  ]
}

/** @typedef {{ view: string, title: string, none: string, levelLabel: string, icon: IconName, levels: readonly string[] }} ListOptions */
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
    if (!groups.length && !toolGroups.length) results.replaceChildren(h('p', { class: 'empty' }, failed.some((r) => r.project.name === filters.project) ? 'This project was not audited, so nothing is known about it.'
      : entries.length || tools.entries.length ? 'Nothing matches these filters.' : options.none))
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
  return [h('h1', { tabindex: '-1' }, options.title), coverage(), form, h('div', { class: 'bar' }, status, reset, layout), results]
}

/** @param {Filters} filters */
const vulnerabilitiesView = (filters) => listView(
  { view: 'vulnerabilities', title: 'Vulnerabilities', levelLabel: 'Severity', icon: 'shield', levels: SEVERITIES,
    none: audited.length ? 'No known vulnerabilities in what was checked.' : 'No project could be audited.' },
  // Their severity is unknown. They rank like "high", which has the same color.
  filters, allVulnerabilities, { entries: allTools.filter((e) => isUnsafe(e.item)), byBump: false, rank: () => SEVERITIES.indexOf('high') }, {
    name: (v) => v.name,
    text: (v) => [v.version, ...v.advisories.flatMap((a) => [a.title, a.url]), ...v.usedBy.flatMap((u) => [join(v.root, u.workspace), u.path.join(' > ')])].join(' '),
    level: (v, level) => v.severity === level,
    type: (v, type) => (type === 'unused' ? !v.usedBy.length : v.usedBy.length > 0 && typeOf({ dev: v.usedBy.every((u) => u.dev) }) === type),
    rank: severityRank,
    row: vulnerabilityRow,
  })

/** @param {Filters} filters */
const outdatedView = (filters) => listView(
  { view: 'outdated', title: 'Outdated', levelLabel: 'Update', icon: 'circleUp', levels: [...BUMPS, 'deprecated'],
    none: audited.length ? 'No updates found in what was checked.' : 'No project could be audited.' },
  filters, allOutdated, { entries: allTools.filter((e) => e.item.bump), byBump: true, rank: (t) => (t.bump ? BUMPS.indexOf(t.bump) : BUMPS.length) }, {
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
  const tools = (result.tools ?? []).map((item) => ({ run, item }))
  const unsafeTools = tools.filter((e) => isUnsafe(e.item))
  const unsafe = groupTools(unsafeTools)
  const newerTools = tools.map((e) => e.item).filter((t) => t.bump)
  const found = unsafe.length + vulnerabilities.length
  const versions = unsafeTools.length + result.vulnerabilities.length
  const partly = warnings.length > 0 || !result.tools || tools.some((e) => e.item.state === 'unset')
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
    found ? list : h('p', {}, partly ? 'No known vulnerabilities in what was checked.' : 'No known vulnerabilities.'),
    more,
    result.tools && h('h2', {}, icon('terminal'), 'Node.js and package manager'),
    result.tools && h('p', { class: 'path' }, 'From package.json, version files, Dockerfiles and GitHub workflows. "Version" is the newest release that the project allows.'),
    result.tools && toolTable(tools, false),
    h('h2', {}, icon('circleUp'), `Outdated (${newerTools.length + newer.length})`),
    newerTools.length + newer.length ? outdatedTable(newer, 'Outdated', false, newerTools) : h('p', {}, partly ? 'No updates found in what was checked.' : 'Everything is up to date.'),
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
