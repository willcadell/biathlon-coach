// The three ways to reach the camera trainer's board: Bluetooth from a browser (Web Bluetooth), the USB cable from a
// computer (Web Serial), and Bluetooth inside the iPhone app, where the native side does the radio work because iOS
// web views have no Web Bluetooth. An iPhone app cannot read the USB cable at all.

export const SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e'
const RECEIVE = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'
const SEND = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'

export type LinkKind = 'bluetooth' | 'usb' | 'native'
export type LinkState = 'connecting' | 'connected' | 'lost' | 'closed'

export interface LinkEvents {
  text: (chunk: string) => void
  state: (state: LinkState, message?: string) => void
}

/** 'g': send me where things stand. 'n': the same, and forget the shots of the last session. 'c' take this target,
 *  'z' calibrate on all five, 'q' quick zero on Charlie. */
export type Command = 'n' | 'g' | 'c' | 'z' | 'q' | 'v' | 'm'

export interface CameraLink {
  readonly kind: LinkKind
  /** Resolves once connected and listening. Rejects if it could not connect. */
  connect(): Promise<void>
  send(command: Command): Promise<void>
  close(): Promise<void>
}

// ---- the parts of Web Bluetooth and Web Serial used here (lib.dom does not ship them) ----
interface Characteristic extends EventTarget {
  value?: DataView
  startNotifications(): Promise<unknown>
  writeValueWithResponse(data: Uint8Array): Promise<void>
}
interface Gatt {
  connected: boolean
  connect(): Promise<{ getPrimaryService(id: string): Promise<{ getCharacteristic(id: string): Promise<Characteristic> }> }>
  disconnect(): void
}
interface Device extends EventTarget { gatt: Gatt }
interface Bluetooth { requestDevice(options: { filters: { services: string[] }[] }): Promise<Device> }
interface SerialPort {
  open(options: { baudRate: number; bufferSize?: number }): Promise<void>
  close(): Promise<void>
  setSignals?(signals: { dataTerminalReady: boolean }): Promise<void>
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
}
interface Serial { requestPort(): Promise<SerialPort>; getPorts?(): Promise<SerialPort[]> }
interface NativeHandler { postMessage(message: unknown): Promise<unknown> }

declare global {
  interface Window {
    webkit?: { messageHandlers?: { trainer?: NativeHandler; auth?: NativeHandler } }
    /** The iPhone app calls this with everything the board says and every change in the connection. */
    trainerNative?: (event: { type: 'text'; text: string } | { type: 'state'; state: LinkState; message?: string }) => void
  }
}

const bluetooth = (): Bluetooth | undefined => (typeof navigator === 'undefined' ? undefined : (navigator as unknown as { bluetooth?: Bluetooth }).bluetooth)
const serial = (): Serial | undefined => (typeof navigator === 'undefined' ? undefined : (navigator as unknown as { serial?: Serial }).serial)
export const nativeTrainer = (): NativeHandler | undefined => (typeof window === 'undefined' ? undefined : window.webkit?.messageHandlers?.trainer)

/** The ways offered here, best first. Empty (an iPhone's browser, say) means the trainer is not shown. */
export function linkKinds(): LinkKind[] {
  if (nativeTrainer()) return ['native']
  const out: LinkKind[] = []
  if (serial()) out.push('usb')
  if (bluetooth()) out.push('bluetooth')
  return out
}

export function openLink(kind: LinkKind, events: LinkEvents, silentAfter?: number): CameraLink {
  return kind === 'usb' ? usbLink(events, silentAfter) : kind === 'native' ? nativeLink(events) : bluetoothLink(events)
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))
const within = <T,>(what: string, promise: Promise<T>, seconds: number): Promise<T> =>
  Promise.race([promise, new Promise<never>((_, fail) => setTimeout(() => fail(new Error(`No answer from the trainer (${what}).`)), seconds * 1000))])

function bluetoothLink(events: LinkEvents): CameraLink {
  let device: Device | null = null
  let toBoard: Characteristic | null = null
  let closed = false
  let retrying = false
  const decoder = new TextDecoder()
  const heard = (e: Event) => { const v = (e.target as Characteristic).value; if (v) events.text(decoder.decode(v)) }

  async function join(hello: Command) {
    const server = await within('connecting', device!.gatt.connect(), 25)      // a weak signal can take 15 seconds
    const service = await within('finding the service', server.getPrimaryService(SERVICE), 8)
    const from = await within('finding messages', service.getCharacteristic(SEND), 8)
    const to = await within('finding commands', service.getCharacteristic(RECEIVE), 8)
    from.addEventListener('characteristicvaluechanged', heard)
    await within('asking for messages', from.startNotifications(), 8)
    await within('saying hello', to.writeValueWithResponse(new TextEncoder().encode(hello)), 8)
    toBoard = to
    events.state('connected')
  }

  async function dropped() {
    if (closed || retrying) return
    retrying = true
    toBoard = null
    events.state('lost')
    for (let attempt = 1; !closed; attempt++) {
      await sleep(attempt < 10 ? 1000 : 3000)
      if (closed) break
      try {
        await join('g')
        if (device!.gatt.connected) break
        events.state('lost')
      } catch { if (device?.gatt.connected) device.gatt.disconnect() }
    }
    retrying = false
  }

  return {
    kind: 'bluetooth',
    async connect() {
      events.state('connecting')
      device = await bluetooth()!.requestDevice({ filters: [{ services: [SERVICE] }] })
      retrying = true                                   // the first connection reports its own failure
      device.addEventListener('gattserverdisconnected', () => void dropped())
      try { await join('n') } catch (e) { closed = true; device.gatt.disconnect(); throw e }
      retrying = false
    },
    async send(command) {
      if (!toBoard) throw new Error('Not connected.')
      await toBoard.writeValueWithResponse(new TextEncoder().encode(command))
    },
    async close() {
      closed = true
      toBoard = null
      if (device?.gatt.connected) device.gatt.disconnect()
      events.state('closed')
    },
  }
}

/** The board says something every second, so this long without a word means the link is broken, not quiet. */
export const USB_SILENT_MS = 8000

function usbLink(events: LinkEvents, silentAfter = USB_SILENT_MS): CameraLink {
  let port: SerialPort | null = null
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  let closed = false
  let lost = false
  let recovering = false
  let heardAt = 0
  let watch: ReturnType<typeof setInterval> | undefined

  async function open(p: SerialPort) {
    // Any speed except OpenMV's own, which would switch the board into the mode its editor uses. The big buffer is for
    // the camera's pictures: the browser's own 255 bytes overruns as soon as the page is busy for a moment.
    await p.open({ baudRate: 115200, bufferSize: 1 << 20 })
    // The board only sends on the cable while this signal says someone is listening.
    try { await p.setSignals?.({ dataTerminalReady: true }) } catch { /* the system raises it on opening anyway */ }
  }

  async function read(from: SerialPort) {
    const decoder = new TextDecoder()
    // A hiccup (an overrun, say) finishes one reader; the port carries on and hands out another.
    while (!closed && port === from && from.readable) {
      try {
        reader = from.readable.getReader()
      } catch { return }
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) return
          heardAt = Date.now()
          if (lost) { lost = false; events.state('connected') }
          events.text(decoder.decode(value, { stream: true }))
        }
      } catch {
        events.text('\n')            // whatever was half said is finished with
      } finally {
        reader.releaseLock()
      }
      await sleep(20)
    }
  }

  async function write(command: Command) {
    if (!port?.writable) throw new Error('Not connected.')
    const writer = port.writable.getWriter()
    try { await writer.write(new TextEncoder().encode(command)) } finally { writer.releaseLock() }
  }

  async function shut() {
    try { await reader?.cancel() } catch { /* already gone */ }
    await sleep(20)
    try { await port?.close() } catch { /* already gone */ }
  }

  /** Silence: close the port and open it again, the same board if it has been away and come back. No click is needed for
   *  a port the athlete has already chosen. Tried again each time the silence lasts, for as long as it takes. */
  async function recover() {
    if (closed || recovering) return
    recovering = true
    if (!lost) { lost = true; events.state('lost') }
    await shut()
    const known = (await serial()?.getPorts?.().catch(() => [])) ?? []
    for (const p of known.length ? known : port ? [port] : []) {
      if (closed) break
      try {
        await open(p)
        port = p
        void read(p)
        await write('g')            // carry on: send again anything that was missed
        break
      } catch { /* not back yet */ }
    }
    heardAt = Date.now()
    recovering = false
  }

  return {
    kind: 'usb',
    async connect() {
      events.state('connecting')
      port = await serial()!.requestPort()
      try { await open(port) } catch { throw new Error('The USB port is busy. Close OpenMV IDE, then try again.') }
      void read(port)
      await write('n')
      events.state('connected')
      heardAt = Date.now()
      watch = setInterval(() => { if (Date.now() - heardAt > silentAfter) void recover() }, Math.min(1000, silentAfter / 2))
    },
    send: write,
    async close() {
      closed = true
      clearInterval(watch)
      await shut()
      events.state('closed')
    },
  }
}

function nativeLink(events: LinkEvents): CameraLink {
  const post = (message: unknown) => nativeTrainer()!.postMessage(message)
  let joined = false
  return {
    kind: 'native',
    async connect() {
      events.state('connecting')
      await new Promise<void>((done, fail) => {
        const timer = setTimeout(() => fail(new Error('No trainer found. Check it is on, running and close to the phone.')), 45_000)
        window.trainerNative = (e) => {
          if (e.type === 'text') { events.text(e.text); return }
          events.state(e.state, e.message)
          if (e.state === 'connected') {
            // A new session the first time; after a lost link, only ask where things stand.
            void post({ type: 'send', data: joined ? 'g' : 'n' })
            joined = true
            clearTimeout(timer)
            done()
          } else if (e.state === 'closed') { clearTimeout(timer); fail(new Error(e.message ?? 'Disconnected.')) }
        }
        post({ type: 'connect' }).catch((error) => { clearTimeout(timer); fail(error) })
      })
    },
    async send(command) { await post({ type: 'send', data: command }) },
    async close() {
      await post({ type: 'disconnect' }).catch(() => undefined)
      delete window.trainerNative
      events.state('closed')
    },
  }
}
