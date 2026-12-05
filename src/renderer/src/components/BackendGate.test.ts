import { describe, expect, it } from 'vitest'
import { explainBackendError } from './BackendGate'

describe('explainBackendError', () => {
  it('explains a library upgraded by a newer Memora', () => {
    const r = explainBackendError(
      'Database schema v3 is newer than this Memora build (supports up to v2). Refusing to modify it.'
    )
    expect(r.title).toMatch(/newer version of Memora/)
    expect(r.body).toMatch(/backups/)
  })

  it('explains a locked database', () => {
    expect(explainBackendError('sqlite3.OperationalError: database is locked').title).toMatch(/couldn’t open/)
  })

  it('falls back to a generic, reassuring message', () => {
    const r = explainBackendError('something odd')
    expect(r.title).toMatch(/stopped/)
    expect(r.body).toMatch(/safe/)
  })
})
