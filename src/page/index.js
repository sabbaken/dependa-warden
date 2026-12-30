// Inlined into the contents page by html.ts, after common.js. Project names are untrusted.
/** @import { Child, IconName } from './common.js' */
/** @import { IndexData, IndexProject, IndexReport } from '../html.ts' */
import { emptyState, BUMPS, SEVERITIES, STATUS, count, exactTime, externalLink, h, icon, levelCount, pullNumber, table, tag, timeAgo, unique, KIND_ICONS, logo, githubLink } from './common.js'

/** @type {IndexData} */
const { reports } = JSON.parse(/** @type {HTMLElement} */ (document.getElementById('data')).textContent ?? '')
/** Pull requests in one row; the report has all of them. */
const PULLS = 6

/** Kept in the URL hash, so a bookmark and the Back button keep them too. */
const filters = { project: '', status: '' }

/** @param {IndexReport} report @param {string} [project] */
const address = ({ file }, project) => `${file}${project ? `#/project/${encodeURIComponent(project)}` : ''}`

/** Numbers by level. No numbers is good news only if everything was checked. @template {string} T @param {readonly T[]} levels @param {IndexProject[]} projects @param {(project: IndexProject) => Partial<Record<T, number>> | null} numbers */
function levelsCell(levels, projects, numbers) {
  const audited = projects.flatMap((p) => numbers(p) ?? [])
  if (!audited.length) return 'not audited'
  const found = levels.map((level) => ({ level, n: audited.reduce((sum, x) => sum + (x[level] ?? 0), 0) })).filter(({ n }) => n)
  if (found.length) return h('div', { class: 'chips' }, ...found.map(({ level, n }) => levelCount(level, n)))
  return projects.some((p) => p.status === 'failed' || p.status === 'incomplete') ? 'none in what was checked' : 'none'
}

/** @param {IndexProject[]} projects */
function pullsCell(projects) {
  const pulls = projects.flatMap((p) => p.pulls.map((url) => ({ url, project: p.name })))
  if (!pulls.length) return '-'
  return h('div', { class: 'chips' }, ...pulls.slice(0, PULLS).map(({ url, project }) => {
    const link = externalLink(url, pullNumber(url), 'pull')
    link.setAttribute('title', `Pull request ${pullNumber(url)} of ${project}`)
    return link
  }), pulls.length > PULLS && `and ${pulls.length - PULLS} more`)
}

/** @param {{ report: IndexReport, shown: IndexProject[] }} row @returns {Child[]} */
function cells({ report, shown }) {
  const when = h('td', {}, h('a', { href: address(report, filters.project && shown[0]?.name) }, exactTime(report.date)), timeAgo(report.date))
  if (!report.projects) return [when, h('td', { colspan: '4' }, tag('failed', 'Unreadable'), ' The contents of this report cannot be read.')]
  const others = report.projects.length - shown.length
  return [
    when,
    h('td', {}, h('div', { class: 'chips' }, ...shown.map(({ name, status }) => {
      const link = h('a', { class: `tag ${status}`, href: address(report, name), title: `${name}: ${STATUS[status]}`, 'aria-label': `${name}: ${STATUS[status]}` }, icon(KIND_ICONS[status] ?? 'info'), name)
      return link
    }), others > 0 && `and ${count(others, 'other')}`)),
    levelsCell([...SEVERITIES, /** @type {const} */ ('waiting')], shown, (p) => p.vulnerable),
    levelsCell(BUMPS, shown, (p) => p.outdated),
    pullsCell(shown),
  ]
}

const results = h('div', { class: 'reports' })
const status = h('p', { class: 'count', role: 'status' })
const reset = h('button', { type: 'button', click: () => { filters.project = filters.status = ''; change() } }, icon('x'), 'Clear filters')
const form = h('form', { class: 'filters', submit: (event) => event.preventDefault() })

function update() {
  const filtered = Boolean(filters.project || filters.status)
  const rows = reports
    .map((report) => ({ report, shown: (report.projects ?? []).filter((p) => (!filters.project || p.name === filters.project) && (!filters.status || p.status === filters.status)) }))
    // Nobody knows what an unreadable report contains, so no filter hides it.
    .filter(({ report, shown }) => !filtered || !report.projects || shown.length)
  status.textContent = rows.length === reports.length ? count(reports.length, 'report') : `${rows.length} of ${count(reports.length, 'report')}`
  reset.toggleAttribute('hidden', !filtered)
  results.replaceChildren(rows.length ? table('Reports', ['Audited', 'Projects', 'Vulnerable packages', 'Outdated dependencies', 'Pull requests'], rows, cells)
    : reports.length ? emptyState('none', 'No report matches these filters') : emptyState('none', 'No reports yet', 'Run an audit to get one.'))
}

/** @param {keyof typeof filters} key @param {string} label @param {IconName} name @param {[string, string][]} choices */
const select = (key, label, name, choices) => h('label', { class: 'field', title: label }, icon(name), h('select', {
  'aria-label': label,
  change: (event) => { filters[key] = /** @type {HTMLSelectElement} */ (event.target).value; change() },
}, ...choices.map(([value, text]) => h('option', { value, selected: filters[key] === value }, text))), icon('chevronDown'))

/** Shows the filters of the URL. */
function render() {
  const params = new URLSearchParams(location.hash.slice(1))
  filters.project = params.get('project') ?? ''
  filters.status = Object.hasOwn(STATUS, params.get('status') ?? '') ? params.get('status') ?? '' : ''
  // A bookmarked project stays a choice after its last report is deleted.
  const names = unique([...reports.flatMap((r) => (r.projects ?? []).map((p) => p.name)), ...(filters.project ? [filters.project] : [])]).sort((a, b) => a.localeCompare(b))
  form.replaceChildren(
    select('project', 'Project', 'folder', [['', 'All projects'], .../** @type {[string, string][]} */ (names.map((name) => [name, name]))]),
    select('status', 'Status', 'shield', [['', 'Any status'], ...Object.entries(STATUS)]),
    reset)
  update()
}

function change() {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString()
  history.replaceState(null, '', query ? `#${query}` : location.pathname)
  render()
}

document.body.append(
  h('header', {}, h('span', { class: 'title' }, logo(), 'Dependa Warden'), githubLink()),
  h('main', {}, h('h1', {}, 'Reports'), h('p', { class: 'path' }, 'Newest first. The numbers are from the time of the audit, before any update.'), form, status, results))
render()
addEventListener('hashchange', render)
