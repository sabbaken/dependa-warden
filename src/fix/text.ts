import { homedir } from 'node:os'

const SECRET_NAME = /TOKEN|SECRET|PASSW|_KEY$|APIKEY|CREDENTIAL/i

/** Removes local paths and secret values of the environment from a text that will be published. */
export function scrub(text: string, folders: string[]): string {
  let clean = text
  for (const [name, value] of Object.entries(process.env)) {
    if (SECRET_NAME.test(name) && value && value.length >= 8) clean = clean.replaceAll(value, '[removed]')
  }
  // The longest first: the project lies inside the home folder.
  for (const folder of [...folders].filter((f) => f.length > 1).sort((a, b) => b.length - a.length)) {
    clean = clean.replaceAll(`${folder}/`, '').replaceAll(folder, '.')
  }
  return clean.replaceAll(homedir(), '~').replace(/(\/Users|\/home|[A-Z]:\\Users)[/\\][^/\\\s'"`]+/g, '~')
}

/** Without line breaks, control characters and characters that reorder text. */
const flat = (text: string, limit: number) => {
  const line = text.replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim()
  return line.length > limit ? `${line.slice(0, limit - 1).trimEnd()}…` : line
}

const plain = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/[\\`*_{}[\]()|~!]/g, '\\$&')
    .replace(/</g, '&lt;').replace(/>/g, '&gt;')
    // An invisible character stops GitHub from making a mention, a reference or a link.
    .replace(/[@#]/g, '$&&#8203;')
    .replace(/\bGH-(?=\d)/gi, '$&&#8203;')
    .replace(/:\/\/|\bwww\./gi, '$&&#8203;')

/** Untrusted text for GitHub Markdown: code spans stay, but no other markup, HTML, mentions, references or links. */
export const md = (text: string, limit = 500) =>
  flat(text, limit).split(/`([^`]+)`/).map((part, i) => (i % 2 ? code(part) : plain(part))).join('')
    .replace(/^([-+=]|\d+(?=[.)]))/, (start) => (/\d/.test(start) ? `${start}\\` : `\\${start}`))

/** Untrusted text as a code span; safe in a table too. */
export const code = (text: string) => `\`${flat(text, 200).replace(/`/g, "'").replace(/\\/g, '/').replace(/\|/g, '\\|') || ' '}\``

/** A link for an advisory; the address is untrusted as well. */
export function link(title: string, url: string): string {
  const safe = /^https:\/\/(github\.com\/advisories\/[\w-]+|(www\.)?npmjs\.com\/advisories\/\d+)$/.test(url)
  return safe ? `[${md(title, 200)}](${url})` : md(title, 200)
}
