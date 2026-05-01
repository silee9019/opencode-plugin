import { homedir } from "node:os"
import { join, resolve } from "node:path"

/**
 * Resolve the Claude Code config directory.
 * Respects CLAUDE_CONFIG_DIR env override, defaults to ~/.claude.
 */
export function getClaudeConfigDir(): string {
  const envDir = process.env.CLAUDE_CONFIG_DIR?.trim()
  if (envDir) return resolve(envDir)
  return join(homedir(), ".claude")
}

/**
 * Resolve the OpenCode config directory.
 * Respects OPENCODE_CONFIG_DIR env override, defaults to ~/.config/opencode (XDG).
 */
export function getOpenCodeConfigDir(): string {
  const envDir = process.env.OPENCODE_CONFIG_DIR?.trim()
  if (envDir) return resolve(envDir)

  if (process.platform === "win32") {
    const appData = process.env.APPDATA || join(homedir(), "AppData", "Roaming")
    return join(appData, "opencode")
  }

  const xdgConfig = process.env.XDG_CONFIG_HOME || join(homedir(), ".config")
  return join(xdgConfig, "opencode")
}
