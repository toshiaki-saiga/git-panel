import type { ClientModule, ClientSurface } from 'claude-code'

// 入力欄の横に出す「📂 Git」。押すと、パネルを開くよう本体（register.tsx）に知らせる
const listening = new WeakSet<ClientSurface>()

const Reopen: ClientModule<string> = (label, surface) => {
  if (!listening.has(surface)) {
    listening.add(surface)
    surface.onPointer(event => {
      if (event.type === 'up') surface.post({ open: true })
    })
  }
  const { Text } = surface.elements
  return <Text dimColor>{label}</Text>
}

export default Reopen
