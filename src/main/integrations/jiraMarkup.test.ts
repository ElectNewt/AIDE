import { describe, expect, it } from 'vitest'
import { jiraToMarkdown } from './jiraMarkup'

describe('a Jira description as Markdown', () => {
  it('turns headings into Markdown headings', () => {
    expect(jiraToMarkdown('h3. What\nShow the warning.')).toBe('### What\nShow the warning.')
  })

  it('turns bullet and numbered lists into Markdown lists, with their levels', () => {
    expect(jiraToMarkdown('* One\n** Inside one\n# First\n## First inside\n- Dash')).toBe(
      '- One\n   - Inside one\n1. First\n   1. First inside\n- Dash'
    )
  })

  it('turns bold, italic, struck, monospaced and links into Markdown', () => {
    expect(jiraToMarkdown('A *bold* and _italic_ and -gone- and {{code}} word')).toBe('A **bold** and *italic* and ~~gone~~ and `code` word')
    expect(jiraToMarkdown('See [the cart|https://shop.example/cart] or [https://shop.example]')).toBe(
      'See [the cart](https://shop.example/cart) or <https://shop.example>'
    )
  })

  it('leaves words with dashes, underscores and stars as they are', () => {
    expect(jiraToMarkdown('a well-known snake_case_name and 2*3*4 and SHOP-482-fix')).toBe('a well-known snake_case_name and 2*3*4 and SHOP-482-fix')
  })

  it('keeps code blocks as they are, in a fence', () => {
    expect(jiraToMarkdown('{code:java}\nint *a* = 1;\nh1. not a heading\n{code}\nafter')).toBe('```\nint *a* = 1;\nh1. not a heading\n```\nafter')
    expect(jiraToMarkdown('{noformat}one line{noformat}')).toBe('```\none line\n```')
  })

  it('closes a code block that Jira left open', () => {
    expect(jiraToMarkdown('{code}\nx = 1')).toBe('```\nx = 1\n```')
  })

  it('turns a table with a header row into a Markdown table', () => {
    expect(jiraToMarkdown('||Name||Price||\n|Tea|*2*|')).toBe('| Name | Price |\n| --- | --- |\n| Tea | **2** |')
  })

  it('turns quotes and rules into Markdown', () => {
    expect(jiraToMarkdown('bq. Said once\n----')).toBe('> Said once\n---')
  })

  it('reads Windows line endings', () => {
    expect(jiraToMarkdown('h2. Why\r\nBecause')).toBe('## Why\nBecause')
  })
})
