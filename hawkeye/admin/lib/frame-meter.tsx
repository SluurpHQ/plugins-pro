/**
 * A frame-rate meter for the screen it is on (Hawkeye's header): off until turned on, since measuring keeps the page
 * rendering every frame. On: frames a second, the typical frame's time and the slowest in the last second, and a bar
 * a frame for the last 120, red past the budget of the display's own rate.
 */
import * as React from "react"
import { GaugeIcon } from "lucide-react"

import { Toggle } from "@/components/ui/toggle"
import { Tip } from "@/components/sluurp/tip"
import { tr } from "@/i18n"

export function FrameMeter() {
  const [on, setOn] = React.useState(false)
  const [said, setSaid] = React.useState("")
  const bars = React.useRef<HTMLCanvasElement>(null)
  React.useEffect(() => {
    if (!on) return setSaid("")
    const times: number[] = []
    let last = 0
    let shown = 0
    let frame = 0
    const tick = (t: number) => {
      frame = requestAnimationFrame(tick)
      if (last) times.push(t - last)
      last = t
      if (times.length > 600) times.splice(0, times.length - 600)
      if (t - shown < 250) return
      shown = t
      // The last second's frames: how many, the middle one, the slowest.
      let sum = 0
      let i = times.length
      while (i > 0 && sum < 1000) sum += times[--i]!
      const second = times.slice(i).sort((a, b) => a - b)
      if (!second.length) return
      const typical = second[second.length >> 1]!
      const worst = second[second.length - 1]!
      setSaid(`${second.length} fps · ${typical.toFixed(1)} ms · ${tr("slowest")} ${worst.toFixed(1)} ms`)
      const g = bars.current?.getContext("2d")
      if (!g) return
      g.clearRect(0, 0, 120, 20)
      times.slice(-120).forEach((ms, k) => {
        g.fillStyle = ms > typical * 1.5 ? "#ef4444" : "#22c55e"
        const h = Math.max(1, Math.min(20, (ms / 16.7) * 20))
        g.fillRect(k, 20 - h, 1, h)
      })
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [on])
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
      {on && (
        <>
          <span className="max-sm:hidden" role="status">{said}</span>
          <canvas ref={bars} width={120} height={20} className="h-5 w-[120px] rounded-sm bg-muted" />
        </>
      )}
      <Tip label={tr("Frame rate: how smoothly this screen draws")}>
        <Toggle size="sm" className="size-8 px-0" aria-label={tr("Frame rate")} pressed={on} onPressedChange={setOn}>
          <GaugeIcon />
        </Toggle>
      </Tip>
    </div>
  )
}
