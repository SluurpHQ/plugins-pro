/**
 * A page's contents, at the right edge of the window: a short dash for each
 * heading — longer for the larger ones, darker for the section being read —
 * that opens, on hover or focus, into the headings themselves, to jump to.
 * Out of the way until it is wanted, as Notion has it. Only on wide screens,
 * and only on a page with sections to find.
 */

import * as React from "react";
import { createPortal } from "react-dom";
import { signal } from "@sluurp/twist/signals";
import { useSignal } from "@sluurp/react";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { immersed, t } from "@sluurp-plugins/blocks/client/host.tsx";
// The agent's panel, open at the window's right, and the contents give way to it.
import { agentBeside } from "./agent-state.ts";

interface Heading {
  el: HTMLElement;
  text: string;
  level: number;
}

/** The contents of the page's words inside `root`: its h1–h3 blocks, not its title. */
export function Toc({ root }: { root: () => HTMLElement | null }) {
  const [headings, setHeadings] = React.useState<Heading[]>([]);
  const [active, setActive] = React.useState(0);
  const [open, setOpen] = React.useState(false);
  /** Whether the headings run past one screen: when they all fit, there is nothing to find. */
  const [needed, setNeeded] = React.useState(false);
  const [beside] = useSignal(agentBeside);
  const [reading] = useSignal(immersed);
  const list = React.useRef<Heading[]>([]);

  React.useEffect(() => {
    const read = () => {
      const at = root();
      if (!at) return;
      // The page's heading blocks, or in reading mode the first line of each heading as set.
      const found = [...at.querySelectorAll<HTMLElement>("[data-block] :is(h1, h2, h3), [data-flow-heading]")]
        // Only what is drawn: the page's own blocks are hidden while reading mode sets them.
        .filter((el) => !el.closest("aside") && el.getClientRects().length > 0)
        .map((el) => ({ el, text: (el.dataset.flowTitle ?? el.textContent ?? "").trim(), level: Number(el.dataset.flowHeading ?? el.tagName[1]) }))
        .filter((h) => h.text);
      const was = list.current;
      if (was.length !== found.length || was.some((h, i) => h.el !== found[i]!.el || h.text !== found[i]!.text)) setHeadings((list.current = found));
    };
    const follow = () => {
      const now = list.current;
      // How far down it is on the page as a whole: whichever of the window and the main area scrolls.
      const scrolled = scrollY + ((root()?.closest("main") as HTMLElement | null)?.scrollTop ?? 0);
      const last = now[now.length - 1];
      setNeeded(!!last && last.el.getBoundingClientRect().top + scrolled > innerHeight - 48);
      // The last heading scrolled past the top third: its section is being read.
      let at = 0;
      for (let i = 0; i < now.length; i++) if (now[i]!.el.getBoundingClientRect().top < innerHeight / 3) at = i;
      setActive(at);
    };
    let timer = 0;
    // At most every 250 ms, not after 250 ms of quiet: a page that changes all the time never goes quiet.
    const watch = new MutationObserver(() => {
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        read();
        follow();
      }, 250);
    });
    // The whole page, not the root found now: it is drawn anew (reading mode, another page).
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    const first = requestAnimationFrame(() => {
      read();
      follow();
    });
    addEventListener("scroll", follow, { capture: true, passive: true });
    addEventListener("resize", follow);
    return () => {
      cancelAnimationFrame(first);
      clearTimeout(timer);
      watch.disconnect();
      removeEventListener("scroll", follow, { capture: true });
      removeEventListener("resize", follow);
    };
  }, []);

  // Room for the dashes at the right of the page's column, while they show, so they never sit over its words.
  // The words' own column, not the whole screen: the header above keeps its width.
  React.useEffect(() => {
    const column = headings[0]?.el.closest<HTMLElement>("[data-block]")?.parentElement ?? null;
    if (!column) return;
    const room = () => {
      const showing = headings.length >= 2 && needed && !beside && matchMedia("(min-width: 768px)").matches;
      column.style.paddingRight = showing ? "3rem" : "";
    };
    room();
    addEventListener("resize", room);
    return () => {
      removeEventListener("resize", room);
      column.style.paddingRight = "";
    };
  }, [headings, needed, beside]);

  const go = (h: Heading) => {
    h.el.scrollIntoView({ behavior: "smooth", block: "start" });
    setOpen(false);
  };
  const top = Math.min(...headings.map((h) => h.level));
  // At the end of the body: a page drawn inside something moved or scaled would take "fixed" to mean fixed to that.
  return createPortal(
    <nav
      aria-label={t("blocks.contents")}
      className={`fixed right-4 top-1/3 z-30 max-md:right-1 ${beside ? "hidden" : reading ? "block" : "hidden md:block"}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOpen(false)}
    >
      {headings.length >= 2 && needed && (
        <div className="relative">
          {/* The dashes: always there, faint. */}
          <div className={`grid justify-items-end gap-[7px] py-2 transition-opacity ${open ? "opacity-0" : "opacity-100"}`} aria-hidden="true">
            {headings.map((h, i) => (
              <span key={i} className={`block h-px transition-colors ${i === active ? "bg-foreground/80" : "bg-foreground/30"}`} style={{ width: [16, 11, 7][Math.min(2, h.level - top)] }} />
            ))}
          </div>
          {/* Opened: the headings, as a card. */}
          <div className={`absolute -right-2 -top-4 w-80 origin-top-right rounded-2xl border bg-popover p-2.5 text-[0.8125rem] leading-snug text-popover-foreground shadow-lg transition ${open ? "visible scale-100 opacity-100" : "invisible scale-95 opacity-0"}`}>
            <ul
              // The wheel scrolls the list, never the page behind it — not even at its ends.
              onWheel={(e) => {
                e.preventDefault();
                e.currentTarget.scrollTop += e.deltaY;
              }}
              className="grid max-h-[60vh] min-w-0 gap-0.5 overflow-y-auto overflow-x-hidden overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {headings.map((h, i) => (
                <li key={i} className="min-w-0">
                  <button
                    type="button"
                    className={`block w-full truncate rounded-md px-2 py-[0.3rem] text-left transition-colors hover:bg-accent ${i === active ? "bg-accent font-medium text-primary" : "text-muted-foreground hover:text-foreground"}`}
                    style={{ paddingLeft: `${0.5 + (h.level - top) * 0.875}rem` }}
                    onClick={() => go(h)}
                    data-marquee=""
                  >{h.text}</button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </nav>,
    document.body,
  );
}

/**
 * The contents on a phone, where the edge of the window has no room for
 * them: the headings in a sheet from the bottom, from the page's menu.
 */
export const contentsOpen = signal(false);
export function ContentsSheet({ root, title }: { root: () => HTMLElement | null; title: string }) {
  const [open, setOpen] = useSignal(contentsOpen);
  const list = open
    ? [...(root()?.querySelectorAll<HTMLElement>("[data-block] :is(h1, h2, h3)") ?? [])]
        .filter((el) => !el.closest("aside") && el.textContent?.trim())
        .map((el) => ({ el, text: el.textContent!.trim(), level: Number(el.tagName[1]) }))
    : [];
  const top = Math.min(...list.map((h) => h.level));
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent side="bottom" className="max-h-[75dvh]">
        <SheetHeader><SheetTitle>{title}</SheetTitle></SheetHeader>
        <ul className="grid gap-0.5 overflow-y-auto px-4 pb-4">
          {list.map((h, i) => (
            <li key={i}>
              <button
                type="button"
                className={`w-full rounded-md py-2 pr-2 text-left text-sm hover:bg-accent ${h.level === top ? "font-medium" : "text-muted-foreground"}`}
                style={{ paddingLeft: `${0.5 + (h.level - top) * 1}rem` }}
                onClick={() => {
                  setOpen(false);
                  // Once the sheet has gone, so the page is free to move.
                  setTimeout(() => h.el.scrollIntoView({ behavior: "smooth", block: "start" }), 250);
                }}
              >{h.text}</button>
            </li>
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  );
}

/**
 * Back to the top of a long page: a round button at the window's lower
 * right, once the page has been read past its first screen — on a wide
 * screen, where there is room beside the words for it.
 */
export function ScrollTop({ root }: { root: () => HTMLElement | null }) {
  const [past, setPast] = React.useState(false);
  const [beside] = useSignal(agentBeside);
  const scroller = () => {
    const main = root()?.closest("main") as HTMLElement | null;
    return main && main.scrollHeight > main.clientHeight + 1 ? main : null;
  };
  React.useEffect(() => {
    const check = () => setPast((scroller()?.scrollTop ?? scrollY) > innerHeight);
    addEventListener("scroll", check, { capture: true, passive: true });
    return () => removeEventListener("scroll", check, { capture: true });
  }, []);
  return createPortal(
    <button
      type="button"
      data-scroll-top="true"
      aria-label={t("pages.back-to-top")}
      className={`fixed bottom-6 right-6 z-30 hidden size-10 items-center justify-center rounded-full border bg-background/95 text-muted-foreground shadow-md backdrop-blur transition-colors hover:text-foreground lg:flex ${past && !beside ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-2 opacity-0"}`}
      onClick={() => {
        const s = scroller();
        if (s) s.scrollTo({ top: 0, behavior: "smooth" });
        else scrollTo({ top: 0, behavior: "smooth" });
      }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 7-7 7 7" /><path d="M12 19V5" /></svg>
    </button>,
    document.body,
  );
}
