// Where a workflow script lives. Claude Code lists every file in a plugin's workflows/ as a
// /forge:<name> command, so only workflows with a command of their own sit there. The ones
// a lane drives (feature-pipeline by /forge:build, release-gate by /forge:ship) sit in
// internal-workflows/ and stay out of the menu. Every caller resolves a name through here.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const WORKFLOW_DIRS = ['workflows', 'internal-workflows']

// Absolute path of the named workflow under a harness root, or null.
export function workflowFile(root, name) {
  for (const d of WORKFLOW_DIRS) {
    const f = join(root, d, `${name}.js`)
    if (existsSync(f)) return f
  }
  return null
}
