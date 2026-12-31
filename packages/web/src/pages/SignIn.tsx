// Watchtower by marksmanx
import { useState, type FormEvent, type ReactNode } from 'react'
import { api } from '../lib.ts'
import { Button, Field, Logo, Notice } from '../ui.tsx'

function Frame({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return <main className="grid min-h-dvh place-items-center p-4"><div className="panel w-full max-w-sm p-6"><div className="mb-6 flex items-center gap-2.5"><Logo /><span className="font-semibold">Watchtower</span></div><h1 className="title text-2xl">{title}</h1><p className="mt-1 mb-5 text-soft">{text}</p>{children}<p className="mt-5 text-center text-sm text-faint">Made by marksmanx · v{__VERSION__}</p></div></main>
}
function Form({ send, action, children }: { send: () => Promise<void>; action: string; children: ReactNode }) {
  const [busy, set] = useState(false), [err, setErr] = useState('')
  const go = async (e: FormEvent) => { e.preventDefault(); set(true); setErr(''); try { await send() } catch (x: any) { setErr(x.message) } finally { set(false) } }
  return <form onSubmit={go} className="space-y-5">{children}{err && <Notice tone="bad">{err}</Notice>}<Button type="submit" tone="primary" arrow busy={busy} className="w-full">{action}</Button></form>
}
export function Login({ done }: { done: (csrf: string) => void }) {
  const [u, setU] = useState(''), [p, setP] = useState('')
  return <Frame title="Sign in" text="Use the account the server owner gave you."><Form action="Sign in" send={async () => done((await api('POST', '/login', { username: u, password: p })).csrf)}>
    <Field label="Username">{(x) => <input {...x} className="field h-10" value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" autoFocus required />}</Field>
    <Field label="Password">{(x) => <input {...x} className="field h-10" type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="current-password" required />}</Field></Form></Frame>
}
export function Claim({ done }: { done: (csrf: string) => void }) {
  const [pin, setPin] = useState(''), [u, setU] = useState(''), [p, setP] = useState('')
  return <Frame title="Claim your tower" text="This is the first start. The PIN is printed in the Watchtower window. It proves that you are at this PC."><Form action="Create the master account" send={async () => done((await api('POST', '/claim', { pin: pin.trim(), username: u, password: p })).csrf)}>
    <Field label="PIN">{(x) => <input {...x} className="field h-12 text-center font-mono text-2xl tracking-[0.25em]" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} inputMode="numeric" autoComplete="one-time-code" autoFocus required />}</Field>
    <Field label="Username" help="3 to 24 letters, numbers, dots or dashes.">{(x) => <input {...x} className="field h-10" value={u} onChange={(e) => setU(e.target.value)} autoComplete="username" required />}</Field>
    <Field label="Password" help="At least 10 characters.">{(x) => <input {...x} className="field h-10" type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="new-password" minLength={10} required />}</Field></Form></Frame>
}
export function NewPassword({ done }: { done: () => void }) {
  const [c, setC] = useState(''), [p, setP] = useState('')
  return <Frame title="Choose a password" text="You signed in with a temporary password. Choose your own to continue."><Form action="Save and continue" send={async () => { await api('POST', '/password', { current: c, next: p }); done() }}>
    <Field label="Temporary password">{(x) => <input {...x} className="field h-10" type="password" value={c} onChange={(e) => setC(e.target.value)} autoComplete="current-password" autoFocus required />}</Field>
    <Field label="New password" help="At least 10 characters.">{(x) => <input {...x} className="field h-10" type="password" value={p} onChange={(e) => setP(e.target.value)} autoComplete="new-password" minLength={10} required />}</Field></Form></Frame>
}
