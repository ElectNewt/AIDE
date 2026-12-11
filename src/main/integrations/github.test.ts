import { describe, expect, it } from 'vitest'
import { prFileUrl } from './github'

describe('a file of a pull request', () => {
  it('links to the diff of that file on the pull request page', () => {
    expect(prFileUrl('https://github.com/acme/shop/pull/12', 'src/cart/Checkout.cs')).toBe(
      'https://github.com/acme/shop/pull/12/files#diff-f2a848bbb099b94c2b706bda8d17e107ecaf90eb27d53cf4a6a65629416bf1f1'
    )
  })
})
