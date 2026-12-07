import { describe, expect, it } from 'vitest'
import { mergePath, pathFrom } from './shellPath'

describe('the PATH of your shell', () => {
  it('is read from between the marks, whatever the shell prints around them', () => {
    expect(pathFrom('Welcome!\n__AIDE_PATH__/opt/tools/bin:/usr/bin__AIDE_PATH__\nbye')).toBe('/opt/tools/bin:/usr/bin')
  })
  it('is nothing when the shell did not print both marks', () => {
    expect(pathFrom('')).toBe('')
    expect(pathFrom('__AIDE_PATH__/usr/bin')).toBe('')
  })
  it('comes first, and keeps what only the app had, each folder once', () => {
    expect(mergePath('/opt/tools/bin:/usr/bin', '/usr/bin:/bin', ':')).toBe('/opt/tools/bin:/usr/bin:/bin')
    expect(mergePath('', '/usr/bin:/bin', ':')).toBe('/usr/bin:/bin')
    expect(mergePath('/a::/b', '', ':')).toBe('/a:/b')
  })
})
