import { contextBridge, ipcRenderer } from 'electron'
import type { AideEvent } from '../shared/types'

contextBridge.exposeInMainWorld('aide', {
  invoke: (method: string, ...args: unknown[]): Promise<unknown> =>
    ipcRenderer.invoke('aide:call', method, ...args),
  onEvent: (callback: (event: AideEvent) => void): (() => void) => {
    const handler = (_: unknown, event: AideEvent): void => callback(event)
    ipcRenderer.on('aide:event', handler)
    return () => ipcRenderer.removeListener('aide:event', handler)
  },
  platform: process.platform
})
