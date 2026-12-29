/** The devices frames are offered as (the Storyboard's Playground, Hawkeye): each person's own list, kept on their account. */
import { pref } from "@/prefs"

export type Device = { name: string; w: number; h: number }

/** Devices by their CSS viewport, as Polypane and the browsers' device modes name them: what the list starts as. */
export const DEFAULT_DEVICES: Device[] = [
  { name: "iPhone SE", w: 375, h: 667 },
  { name: "iPhone 12/13 mini", w: 375, h: 812 },
  { name: "iPhone 16", w: 393, h: 852 },
  { name: "iPhone 16 Pro Max", w: 440, h: 956 },
  { name: "Pixel 8", w: 412, h: 915 },
  { name: "Galaxy S24", w: 360, h: 780 },
  { name: "iPad mini", w: 744, h: 1133 },
  { name: "iPad Air", w: 820, h: 1180 },
  { name: 'iPad Pro 12.9"', w: 1024, h: 1366 },
  { name: "Laptop", w: 1280, h: 800 },
  { name: "Desktop", w: 1440, h: 900 },
  { name: "Full HD", w: 1920, h: 1080 },
  { name: "2K", w: 2560, h: 1440 },
  { name: "4K", w: 3840, h: 2160 },
  { name: "Dell UltraSharp 34″", w: 3440, h: 1440 },
  { name: "LG UltraWide 34″", w: 2560, h: 1080 },
  { name: "Samsung Odyssey G9", w: 5120, h: 1440 },
]

/** Kept under the first admin's key, so a list made there holds. */
export const devices = pref<Device[]>("kit.devices", DEFAULT_DEVICES)

/** The list as it is now: the defaults when it was emptied. */
export const listOf = (list: Device[]) => (Array.isArray(list) && list.length ? list : DEFAULT_DEVICES)
