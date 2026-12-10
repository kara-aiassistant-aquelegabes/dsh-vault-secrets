/**
 * Catalog test against the real skill registry: a provider entry that the
 * registry refuses fails the whole turn, so this test is the gate that says
 * the shipped provider is acceptable.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { SystemPrompt, TOOL_ORDER_REST } from '@deepseek-ai/dsh-system-prompt'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import { SkillRegistry } from '@deepseek-ai/dsh-skill'
import { createSkillProvider } from '../lib/provider.js'

class Prompt extends SystemPrompt {
  static Config = SystemPrompt.Config.default({ toolOrder: [TOOL_ORDER_REST] })
}
class Registry extends ToolRuntime {}

test('the real catalog accepts the shipped skill entry', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vault-skill-'))
  const configPath = join(root, 'cordis.yml')
  writeFileSync(configPath, '[]\n')
  try {
    const ctx = await boot('vault-skill', configPath, [], async (host) => {
      await host.plugin(Prompt)
      await host.plugin(Registry)
      await host.plugin(SkillRegistry)
    })
    const skills = ctx.get('skills')
    assert.notEqual(skills, undefined, 'the skill registry mounted')
    const dispose = skills.registerProvider(() =>
      createSkillProvider({ file: new URL('../skill/SKILL.md', import.meta.url) }),
    )
    const listed = await skills.list()
    const names = listed.map((entry) => entry.name)
    assert.ok(names.includes('vault-secrets'), `catalog: ${names.join(', ')}`)
    if (typeof dispose === 'function') dispose()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
