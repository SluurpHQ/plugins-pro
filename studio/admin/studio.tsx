/**
 * The devices the Storyboard's and Hawkeye's frames are offered, on the admin's Preferences screen.
 */
import { useSignal } from "@sluurp/react"
import { PlusIcon, Trash2Icon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tip } from "@/components/sluurp/tip"
import { Section } from "@/screens/parts"
import { tr } from "@/i18n"
import { DEFAULT_DEVICES, devices, listOf, type Device } from "./lib/devices"

export const title = "Studio"

const size = (v: string) => Math.max(120, Math.min(8000, Math.round(Number(v) || 0)))

export function Preferences() {
  const [kept] = useSignal(devices)
  const list = listOf(kept)
  const set = (i: number, to: Partial<Device>) => devices.change(list.map((d, k) => (k === i ? { ...d, ...to } : d)))
  return (
    <Section
      title={tr("UI testing")}
      description={tr("The devices the Storyboard's Playground and Hawkeye offer their frames as, by their screen's size in CSS pixels: a frame dragged near one of these sizes snaps to it and is named after it. For you only.")}
    >
      <div className="grid gap-1.5">
        {list.map((d, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
            <Input className="h-8 w-52" aria-label={tr("Name")} defaultValue={d.name} onBlur={(e) => set(i, { name: e.target.value.trim() || d.name })} />
            <Input type="number" className="h-8 w-24" aria-label={tr("Width")} defaultValue={d.w} onBlur={(e) => set(i, { w: size(e.target.value) })} />
            <XIcon className="size-3.5 text-muted-foreground" aria-hidden />
            <Input type="number" className="h-8 w-24" aria-label={tr("Height")} defaultValue={d.h} onBlur={(e) => set(i, { h: size(e.target.value) })} />
            <Tip label={tr("Remove")}>
              <Button size="icon-sm" variant="ghost" aria-label={tr("Remove")} onClick={() => devices.change(list.filter((_, k) => k !== i))}>
                <Trash2Icon />
              </Button>
            </Tip>
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" onClick={() => devices.change([...list, { name: tr("New device"), w: 1024, h: 768 }])}>
          <PlusIcon data-icon="inline-start" />
          {tr("Add a device")}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => devices.change(DEFAULT_DEVICES)}>
          {tr("Back to the defaults")}
        </Button>
      </div>
    </Section>
  )
}
