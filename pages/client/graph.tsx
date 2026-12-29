/**
 * The wiki as a map: a dot for every page one may read, a line for every
 * link between two of them (see drawGraph).
 */
import * as React from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { complain, go, sluurp, t } from "@sluurp-plugins/blocks/client/host.tsx";
import { Empty } from "./ui.tsx";

/**
 * The wiki as a map: a dot for every page one may read, a line for every
 * link between two of them.
 *
 * Laid out by d3-force (vendored, `vendored/`): pages pull on what they link
 * to, push everything else away and keep out of each other's names, so what
 * is linked sits together and what stands alone drifts to the edge. It is
 * alive — a dot can be dragged and the rest make room — unless the reader
 * asked for less motion, in which case it is simply rendered where it settles.
 *
 * A dot is as big as the number of pages that link to it: the ones
 * everything points at are the ones worth seeing first. Hovering one lights
 * it and its neighbours; pressing it without dragging goes there.
 *
 * Drawn by hand rather than through JSX: a few hundred attributes change on
 * every tick, and nothing else on the page should be asked to notice.
 */
export function PageGraph() {
  const [state, setState] = React.useState<"loading" | "empty" | "ready">("loading");
  const holder = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    let current = true;
    const set = (s: "loading" | "empty" | "ready") => current && setState(s);
    const host = holder.current!;
    const stop = drawGraph(host, set);
    return () => {
      current = false;
      stop();
    };
  }, []);
  return (
    <div className="overflow-hidden rounded-xl border bg-card" ref={holder}>
      {state === "loading" && <Skeleton className="h-[28rem] rounded-none bg-muted/40" />}
      {state === "empty" && <div className="p-8"><Empty message={t("pages.graph-empty")} /></div>}
    </div>
  );
}

/** The map, drawn into `host`: what it says of itself told to `set`; what it returns stops it. */
function drawGraph(host: HTMLElement, set: (s: "loading" | "empty" | "ready") => void): () => void {
  type Node = { id: string; name: string; icon: string; r: number; x?: number; y?: number; fx?: number | null; fy?: number | null };
  type Link = { source: string | Node; target: string | Node };
  // The frame is the box's own size in pixels, measured when it is drawn,
  // so a name is twelve pixels on a phone as on a desk.
  let W = 800;
  let H = 520;
  let sim: { stop(): void } | null = null;
  const NS = "http://www.w3.org/2000/svg";
  const make = (tag: string, attrs: Record<string, string> = {}) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };
  const svg = make("svg", {
    viewBox: `${-W / 2} ${-H / 2} ${W} ${H}`,
    class: "block h-[28rem] w-full touch-none select-none sm:h-[34rem]",
    role: "img",
    "aria-label": t("pages.graph"),
  }) as SVGSVGElement;

  void Promise.all([sluurp.pages.graph(), import("d3-force")])
    .then(([g, d3]) => {
      if (!g.edges.length) return set("empty");
      if (host?.clientWidth) {
        W = host.clientWidth;
        H = W >= 640 ? 544 : 448;
        svg.setAttribute("viewBox", `${-W / 2} ${-H / 2} ${W} ${H}`);
      }
      const inbound = new Map<string, number>();
      for (const e of g.edges) inbound.set(e.to, (inbound.get(e.to) ?? 0) + 1);
      const nodes: Node[] = g.nodes.map((n) => ({ ...n, r: 6 + Math.min(10, (inbound.get(n.id) ?? 0) * 2) }));
      const links: Link[] = g.edges.map((e) => ({ source: e.from, target: e.to }));
      const neighbours = new Map<string, Set<string>>(nodes.map((n) => [n.id, new Set([n.id])]));
      for (const e of g.edges) {
        neighbours.get(e.from)?.add(e.to);
        neighbours.get(e.to)?.add(e.from);
      }

      const lines = links.map(() => svg.appendChild(make("line", { stroke: "currentColor", "stroke-width": "1.5", class: "text-muted-foreground/40" })));
      const dots = nodes.map((n) => {
        const group = make("g", { role: "link", tabindex: "0", "aria-label": n.name, class: " outline-none transition-opacity" });
        const circle = group.appendChild(make("circle", { r: String(n.r), class: "fill-primary/70" }));
        const label = group.appendChild(make("text", {
          "text-anchor": "middle",
          y: String(n.r + 14),
          class: "fill-foreground text-[12px]",
          style: "paint-order: stroke; stroke: var(--card); stroke-width: 4px",
        }));
        label.textContent = n.name.length > 28 ? `${n.name.slice(0, 27)}…` : n.name;
        svg.appendChild(group);
        return { group, circle };
      });

      // Lit: the dot, its neighbours and the lines between them; the rest faded.
      const light = (id: string | null) => {
        const near = id ? neighbours.get(id)! : null;
        nodes.forEach((n, i) => {
          dots[i]!.group.classList.toggle("opacity-25", !!near && !near.has(n.id));
          dots[i]!.circle.setAttribute("class", n.id === id ? "fill-primary" : "fill-primary/70");
        });
        links.forEach((l, i) => {
          const on = id && ((l.source as Node).id === id || (l.target as Node).id === id);
          lines[i]!.setAttribute("class", on ? "text-primary" : id ? "text-muted-foreground/15" : "text-muted-foreground/40");
        });
      };

      const simulation = d3
        .forceSimulation(nodes)
        .force("link", d3.forceLink<Node, Link>(links).id((n) => n.id).distance(Math.min(150, W / 4)))
        .force("charge", d3.forceManyBody().strength(-600).distanceMax(500))
        .force("collide", d3.forceCollide<Node>((n) => n.r + (W < 640 ? 24 : 40)))
        .force("x", d3.forceX(0).strength(W < 640 ? 0.08 : 0.03))
        .force("y", d3.forceY(0).strength(0.06));

      // Kept inside the frame: what links to nothing would otherwise be
      // pushed out of sight.
      const draw = () => {
        for (const n of nodes) {
          n.x = Math.max(-W / 2 + 90, Math.min(W / 2 - 90, n.x ?? 0));
          n.y = Math.max(-H / 2 + 24, Math.min(H / 2 - 30, n.y ?? 0));
        }
        links.forEach((l, i) => {
          const a = l.source as Node;
          const b = l.target as Node;
          lines[i]!.setAttribute("x1", String(a.x));
          lines[i]!.setAttribute("y1", String(a.y));
          lines[i]!.setAttribute("x2", String(b.x));
          lines[i]!.setAttribute("y2", String(b.y));
        });
        nodes.forEach((n, i) => dots[i]!.group.setAttribute("transform", `translate(${n.x},${n.y})`));
      };

      sim = simulation;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        simulation.stop().tick(300);
        draw();
      } else {
        simulation.on("tick", draw);
      }

      // Where the pointer is, in the rendering's own units.
      const at = (e: PointerEvent) => {
        const m = svg.getScreenCTM();
        if (!m) return { x: 0, y: 0 };
        const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
        return { x: p.x, y: p.y };
      };
      nodes.forEach((n, i) => {
        const { group } = dots[i]!;
        let start: { x: number; y: number } | null = null;
        let dragged = false;
        group.addEventListener("pointerenter", () => light(n.id));
        group.addEventListener("pointerleave", () => { if (!start) light(null); });
        group.addEventListener("focus", () => light(n.id));
        group.addEventListener("blur", () => light(null));
        group.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") go("pages", n.id); });
        group.addEventListener("pointerdown", (e) => {
          const ev = e as PointerEvent;
          group.setPointerCapture(ev.pointerId);
          start = { x: ev.clientX, y: ev.clientY };
          dragged = false;
          n.fx = n.x;
          n.fy = n.y;
          light(n.id);
        });
        group.addEventListener("pointermove", (e) => {
          const ev = e as PointerEvent;
          if (!start) return;
          if (!dragged && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
          if (!dragged) simulation.alphaTarget(0.3).restart();
          dragged = true;
          const p = at(ev);
          n.fx = p.x;
          n.fy = p.y;
        });
        group.addEventListener("pointerup", () => {
          start = null;
          n.fx = null;
          n.fy = null;
          simulation.alphaTarget(0);
          if (!dragged) go("pages", n.id);
          else if (!group.matches(":hover")) light(null);
        });
      });
      host.append(svg);
      set("ready");
    })
    .catch((error) => {
      complain(error);
      set("empty");
    });

  return () => {
    sim?.stop();
    svg.remove();
  };
}
