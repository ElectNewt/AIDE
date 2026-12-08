import { describe, expect, it } from 'vitest'
import { summarizeTools } from './tools'

const call = (name: string, input: Record<string, unknown> = {}): { name: string; input: Record<string, unknown> } => ({ name, input })

describe('summarizeTools', () => {
  it('counts files once however often they are touched', () => {
    expect(
      summarizeTools([
        call('Read', { file_path: 'C:/shop/cart.ts' }),
        call('Read', { file_path: 'c:/shop/CART.ts' }),
        call('Read', { file_path: 'C:/shop/order.ts' }),
        call('Edit', { file_path: 'C:/shop/cart.ts' }),
        call('Edit', { file_path: 'C:/shop/cart.ts' })
      ])
    ).toBe('Read 2 files, edited a file')
  })

  it('counts every command and search', () => {
    expect(summarizeTools([call('Bash', { command: 'npm test' }), call('PowerShell', { command: 'ls' }), call('Grep'), call('Glob')])).toBe(
      'Ran 2 commands, searched the code 2 times'
    )
  })

  it('names the kinds in a fixed order, whatever order they ran in', () => {
    expect(summarizeTools([call('Agent'), call('WebFetch'), call('Bash'), call('Read', { file_path: 'a.ts' })])).toBe(
      'Read a file, ran a command, looked something up online, handed off a task'
    )
  })

  it('counts tools it has no words for as steps', () => {
    expect(summarizeTools([call('mcp__jira__search')])).toBe('Took a step')
    expect(summarizeTools([call('mcp__jira__search'), call('TodoWrite')])).toBe('Took 2 steps')
    expect(summarizeTools([call('Bash'), call('TodoWrite')])).toBe('Ran a command, one more step')
    expect(summarizeTools([call('Bash'), call('TodoWrite'), call('mcp__jira__search')])).toBe('Ran a command, 2 more steps')
  })
})
