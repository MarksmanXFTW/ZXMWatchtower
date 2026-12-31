// Watchtower by marksmanx
import { useState } from 'react'
import { Archive, DownloadSimple, Plus, Trash } from '@phosphor-icons/react'
import { api, can, getMe, size, useApi, when } from '../lib.ts'
import { Button, Confirm, Dialog, Empty, IconButton, Loaded, Page, Switch, Table, Td, Th, toast } from '../ui.tsx'

const KIND = { manual: 'Made by hand', scheduled: 'Daily', pre_save: 'Before a config change', pre_restore: 'Before a restore' }
export function Backups() {
  const q = useApi<any[]>('/backups'), [restore, setRestore] = useState<any>(null), [del, setDel] = useState<any>(null)
  return <Page title="Backups" intro="Your config files and everything Watchtower knows: players, bans, warnings, notes and logs. Files with passwords, such as sixm-secrets.cfg, and the ZEX database are not included." actions={<Button tone="primary" icon={Plus} onClick={() => api('POST', '/backups').then(() => { toast('Backup made.'); void q.reload() })}>Back up now</Button>}>
    <section className="panel overflow-hidden"><Loaded q={q}>{(l) => l.length ? <Table head={<><Th>Made</Th><Th>Why</Th><Th className="hidden md:table-cell">Contents</Th><Th>Size</Th><Th /></>}>{l.map((b) => <tr key={b.id}><Td className="whitespace-nowrap">{when(b.created_at)}</Td><Td className="text-soft">{KIND[b.kind as 'manual']}{b.author && `, ${b.author}`}</Td><Td className="hidden text-soft md:table-cell">{b.contents.map((c: string) => (c === 'watchtower.sqlite' ? 'database' : c)).join(', ')}</Td><Td className="text-soft">{size(b.size_bytes)}</Td><Td><div className="flex items-center justify-end"><Button small onClick={() => setRestore(b)}>Restore</Button>{getMe().isMaster && <IconButton icon={DownloadSimple} label="Download" onClick={() => { location.href = `/api/backups/${b.id}/file` }} />}<IconButton icon={Trash} label="Delete" danger onClick={() => setDel(b)} /></div></Td></tr>)}</Table> : <Empty icon={Archive} title="No backups yet">One is made every day, and before each config change.</Empty>}</Loaded></section>
    <Dialog open={!!restore} onClose={() => setRestore(null)} title="Restore a backup">{restore && <Restore b={restore} close={() => setRestore(null)} />}</Dialog>
    <Confirm open={!!del} onClose={() => setDel(null)} title="Delete this backup?" action="Delete" run={() => api('DELETE', `/backups/${del.id}`).then(q.reload)}><p>The backup of {del && when(del.created_at)} is erased. This cannot be undone.</p></Confirm>
  </Page>
}
function Restore({ b, close }: { b: any; close: () => void }) {
  const hasDb = b.contents.includes('watchtower.sqlite'), hasCfg = b.contents.some((c: string) => c.endsWith('.cfg')), [cfg, setCfg] = useState(hasCfg && can('config.write')), [db, setDb] = useState(false)
  return <div className="space-y-4"><p className="text-soft">From {when(b.created_at)}. The current state is backed up first, so you can go back.</p><Switch label="Config files" help="The server uses them after a restart." on={cfg} disabled={!hasCfg || !can('config.write')} onChange={setCfg} /><Switch label="Watchtower database" help={!hasDb ? 'This backup does not contain it.' : getMe().isMaster ? 'Bans, warnings, notes, logs and admin accounts go back to that day. Everyone may have to sign in again.' : 'Only the master admin can restore it.'} on={db} disabled={!hasDb || !getMe().isMaster} onChange={setDb} /><div className="foot"><Button tone="ghost" onClick={close}>Cancel</Button><Button tone="danger" disabled={!cfg && !db} onClick={async () => { await api('POST', `/backups/${b.id}/restore`, { config: cfg, database: db }); toast('Restored.'); if (db) setTimeout(() => location.reload(), 800); else close() }}>Restore</Button></div></div>
}
