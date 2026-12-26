import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renderIndex, summarizePage, type IndexReport } from './html.ts'
import { HOME, listPages, saveIndex, stampDate } from './store.ts'

/** Writes the contents page from the reports that are in the folder now. */
export async function updateIndex(): Promise<void> {
  const reports: IndexReport[] = []
  for (const file of await listPages()) {
    try {
      reports.push({ file, date: stampDate(file), projects: summarizePage(await readFile(join(HOME, 'reports', file), 'utf8')) })
    } catch (error) {
      // Another start may have just deleted it. Any other unreadable report stays in the list and says so.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') reports.push({ file, date: stampDate(file), projects: null })
    }
  }
  await saveIndex(await renderIndex({ reports }))
}
