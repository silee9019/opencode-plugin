import { promises as fs } from "node:fs"
import { join, basename } from "node:path"

import { parseFrontmatter } from "./utils/frontmatter.js"
import { getClaudeConfigDir, getOpenCodeConfigDir } from "./utils/config-dir.js"
import { isMarkdownFile, resolveSymlinkAsync } from "./utils/file-utils.js"
import type { Scope, CommandFrontmatter, LoadedCommand, CommandDefinition } from "./types.js"

/**
 * Sanitize model field based on scope.
 * Claude Code scope commands drop the model field (let OpenCode decide).
 * OpenCode scope commands pass through the model field as-is.
 */
function sanitizeModel(model: unknown, scope: Scope): string | undefined {
  if (scope === "user" || scope === "project") {
    return undefined
  }
  if (typeof model === "string" && model.trim().length > 0) {
    return model.trim()
  }
  return undefined
}

/**
 * Recursively load command .md files from a directory.
 *
 * Subdirectories are traversed and their names become namespace prefixes
 * separated by colons:
 *   commands/db/migrate.md  →  command name "db:migrate"
 *
 * Uses a visited set (resolved real paths) to prevent symlink cycles.
 *
 * @param commandsDir - Directory to scan
 * @param scope - Which scope this directory represents
 * @param visited - Set of already-visited real paths (cycle prevention)
 * @param prefix - Accumulated namespace prefix from parent directories
 */
async function loadCommandsFromDir(
  commandsDir: string,
  scope: Scope,
  visited: Set<string> = new Set(),
  prefix: string = "",
): Promise<LoadedCommand[]> {
  // Check directory exists
  try {
    await fs.access(commandsDir)
  } catch {
    return []
  }

  // Resolve real path for cycle detection
  let realPath: string
  try {
    realPath = await fs.realpath(commandsDir)
  } catch {
    return []
  }

  if (visited.has(realPath)) return []
  visited.add(realPath)

  let entries: import("node:fs").Dirent[]
  try {
    entries = await fs.readdir(commandsDir, { withFileTypes: true }) as import("node:fs").Dirent[]
  } catch {
    return []
  }

  const commands: LoadedCommand[] = []

  for (const entry of entries) {
    // Recurse into subdirectories (namespace prefix), including symlinked directories.
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      if (entry.name.startsWith(".")) continue
      const subDir = await resolveSymlinkAsync(join(commandsDir, entry.name))
      const subPrefix = prefix ? `${prefix}:${entry.name}` : entry.name
      const subCommands = await loadCommandsFromDir(subDir, scope, visited, subPrefix)
      commands.push(...subCommands)
      continue
    }

    if (!isMarkdownFile(entry)) continue

    const commandPath = join(commandsDir, entry.name)
    const baseCommandName = basename(entry.name, ".md")
    const commandName = prefix ? `${prefix}:${baseCommandName}` : baseCommandName

    try {
      const content = await fs.readFile(commandPath, "utf-8")
      const { data, body } = parseFrontmatter<CommandFrontmatter>(content)

      const templateContent = `<command-instruction>
${body.trim()}
</command-instruction>

<user-request>
$ARGUMENTS
</user-request>`

      const definition: CommandDefinition = {
        description: data.description ? `(${scope}) ${data.description}` : undefined,
        template: templateContent,
        agent: data.agent,
        model: sanitizeModel(data.model, scope),
        subtask: data.subtask,
      }

      commands.push({
        name: commandName,
        path: commandPath,
        definition,
        scope,
      })
    } catch {
      continue
    }
  }

  return commands
}

// ─── Public discovery functions ─────────────────────────────────────────────

/**
 * Discover commands from ~/.claude/commands/ (user scope).
 */
export async function discoverUserClaudeCommands(): Promise<LoadedCommand[]> {
  const dir = join(getClaudeConfigDir(), "commands")
  return loadCommandsFromDir(dir, "user")
}

/**
 * Discover commands from .claude/commands/ (project scope).
 */
export async function discoverProjectClaudeCommands(projectDir: string): Promise<LoadedCommand[]> {
  const dir = join(projectDir, ".claude", "commands")
  return loadCommandsFromDir(dir, "project")
}

/**
 * Discover commands from ~/.config/opencode/command/ (opencode global scope).
 * Note: OpenCode uses singular "command" directory name.
 */
export async function discoverOpencodeGlobalCommands(): Promise<LoadedCommand[]> {
  const dir = join(getOpenCodeConfigDir(), "command")
  return loadCommandsFromDir(dir, "opencode-global")
}

/**
 * Discover commands from .opencode/command/ (opencode project scope).
 * Note: OpenCode uses singular "command" directory name.
 */
export async function discoverOpencodeProjectCommands(projectDir: string): Promise<LoadedCommand[]> {
  const dir = join(projectDir, ".opencode", "command")
  return loadCommandsFromDir(dir, "opencode-project")
}

/**
 * Discover commands from all 4 directories in parallel.
 *
 * @param projectDir - The project root directory (typically ctx.directory)
 * @returns All discovered commands, unmerged (caller should use mergeCommands)
 */
export async function discoverAllCommands(projectDir: string): Promise<LoadedCommand[]> {
  const [userCmds, projectCmds, globalCmds, opcProjectCmds] = await Promise.all([
    discoverUserClaudeCommands(),
    discoverProjectClaudeCommands(projectDir),
    discoverOpencodeGlobalCommands(),
    discoverOpencodeProjectCommands(projectDir),
  ])

  return [...userCmds, ...projectCmds, ...globalCmds, ...opcProjectCmds]
}
