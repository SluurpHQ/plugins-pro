/** The kit's story files as written, asked of the server in development (its Storyboard's Source): kept once read. */
const read = new Map<string, Promise<string>>()
export const storyFile = (name: string) => {
  if (!read.has(name)) read.set(name, fetch(`${location.pathname.replace(/\/$/, "")}/_stories/${name}`).then((r) => (r.ok ? r.text() : ""), () => ""))
  return read.get(name)!
}
