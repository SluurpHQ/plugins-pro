/**
 * Video calls straight between the people in them: WebRTC, each browser to each other one, with no media server.
 * The server only passes the first words between them (the socket's `emit`), and each side signs its connection's
 * fingerprint with its end-to-end keys, so not even the server can step into the middle unseen.
 *
 *     import { openCall } from "plugin:calls";
 *
 *     openCall(sluurp, { topic: `slots:${slot.id}`, people: [slot.teacher, slot.booked_by], title: "Parents' evening" });
 *
 * `topic` is a record (`collection:id`) the people may view: who may join is that record's view rule, and `people`
 * narrows it to who is expected. Made for small calls, up to five or six people: each sends to each.
 *
 * Drawn in React with the app's own components (`@/components/ui/…`, as shadcn has an app own them).
 */
import * as React from "react";
import { createRoot } from "react-dom/client";
import { computed, effect, signal, type Signal } from "@sluurp/twist/signals";
import { useSignal } from "@sluurp/react";
import type { Sluurp } from "@sluurp/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tip } from "@/components/sluurp/tip";
import { SplitButton } from "@/components/sluurp/split-button";

export interface CallOptions {
  /** A record the people may view, `collection:id`: the call's room. */
  topic: string;
  /** Who is expected (user ids); anybody else who can view the record is not connected. Everyone when left out. */
  people?: string[];
  /** The window's title. */
  title?: string;
  /** A line under it: when, what about. */
  description?: string;
  /** A person's name from their id, for their tile. */
  nameOf?: (user: string) => string;
  /** STUN and TURN servers; the server's own relay is asked for at /api/relay/ice and added. */
  iceServers?: RTCIceServer[];
  /** The words shown, for another language. */
  words?: Partial<typeof WORDS>;
  /** False for a voice call: the camera starts off (it can be turned on). */
  video?: boolean;
  /** Start by sharing the screen, to present: call it from a click, as browsers ask for one. */
  present?: boolean;
  /**
   * A board to think on together, as a tool of the call (a page's board, say, live for everyone on it). Who opens
   * it `make`s it, or finds the one made before, and says what it is to the others, who `show` the same; it
   * takes everyone's stage, as a shared screen does.
   */
  board?: { make: () => Promise<string>; show: (ref: string) => React.ReactNode | Promise<React.ReactNode> };
  /**
   * The call's own chat room, kept after it (a conversation of the app's): shown in the chat panel instead of
   * the messages said straight between the people, which go when the call does. Made as the call starts, so
   * it hears what is said while hidden: it calls `heard` for each message from somebody else, counted on the
   * chat button until the chat is opened.
   */
  chat?: (heard: () => void) => React.ReactNode | Promise<React.ReactNode>;
  /**
   * Pages to work on together during the call: `pick` asks which (the app's own picker), and the others are
   * given a link to it. Opening one makes the call small, so the page can be edited with the call going on.
   */
  pages?: { pick: () => Promise<{ id: string; name: string; url: string } | null> };
  /**
   * Who runs the call (a user id): they may mute everyone, and what the call makes is theirs. The board is made
   * on their side, whoever asks for it first. Each person may unmute themselves after a mute.
   */
  owner?: string;
  /** Called once the call is left. */
  onLeave?: () => void;
}

const WORDS = {
  call: "Video call",
  you: "You",
  waiting: "Waiting for the others to join…",
  mute: "Mute",
  unmute: "Unmute",
  cameraOff: "Turn camera off",
  cameraOn: "Turn camera on",
  share: "Share screen",
  stopSharing: "Stop sharing",
  chat: "Chat",
  hand: "Raise hand",
  lowerHand: "Lower hand",
  leave: "Leave",
  muteAll: "Mute everyone",
  mutedBy: "{0} muted everyone. Unmute to speak.",
  boardOwner: "The whiteboard is {0}'s: it opens once they are in the call.",
  minimize: "Make the call small",
  microphone: "Microphone",
  speaker: "Speaker",
  devices: "{0} settings",
  noise: "Reduce background noise",
  view: "View",
  gallery: "Gallery",
  speakerView: "Speaker",
  defaultDevice: "Default",
  restore: "Make the call large",
  sharePage: "Share a page",
  shared: "Shared by {0}",
  open: "Open",
  board: "Whiteboard",
  closeBoard: "Close board",
  message: "Message",
  send: "Send",
  unverified: "Not verified",
  unverifiedSays: "This person's connection is not signed with their keys: the call is encrypted, but who is on the other end is not proved.",
  refused: "A connection that claimed to be from {0} was refused: its signature did not match.",
  noDevices: "No camera or microphone could be used. Others will not see or hear you.",
  people: "People",
  react: "React",
  more: "More",
  camera: "Camera",
  mic: "Mic",
  inCall: "In this call ({0})",
  organizer: "Organizer",
  pin: "Pin for me",
  unpin: "Unpin",
  spotlight: "Spotlight for everyone",
  stopSpotlight: "Stop the spotlight",
  muteOne: "Mute",
  remove: "Remove from the call",
  removed: "{0} removed you from the call.",
  mutedYou: "{0} muted you. Unmute to speak.",
  speaking: "Speaking",
  shareShort: "Share",
};

const CAMERA: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 720 } };
const STUN: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];

interface Peer {
  pid: string;
  user: string;
  stream: Signal<MediaStream | null>;
  verified: Signal<"checking" | "yes" | "no">;
  mic: Signal<boolean>;
  cam: Signal<boolean>;
  hand: Signal<boolean>;
  screen: Signal<boolean>;
  pc: RTCPeerConnection;
  chat: RTCDataChannel;
}

interface Said {
  id: string;
  user: string;
  text: string;
}

/** The certificate fingerprints a description commits to: what a signature over it proves. */
const fingerprints = (sdp = "") => [...sdp.matchAll(/^a=fingerprint:(.+)$/gm)].map((m) => m[1]!.trim()).sort().join(",");

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d.split("|").map((p) => <path key={p} d={p} />)}
  </svg>
);
const CHEVRON = "m6 9 6 6 6-6";
const MIC = "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z|M19 10v2a7 7 0 0 1-14 0v-2|M12 19v3";
const MIC_OFF = "M2 2l20 20|M18.9 13.4A7 7 0 0 0 19 12v-2|M5 10v2a7 7 0 0 0 12 5|M15 9.3V5a3 3 0 0 0-5.7-1.3|M9 9v3a3 3 0 0 0 5.1 2.1|M12 19v3";
const CAM = "M16 13l5.2 3.1a.5.5 0 0 0 .8-.4V8.3a.5.5 0 0 0-.8-.4L16 11|M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z";
const CAM_OFF = "M2 2l20 20|M10.7 6H14a2 2 0 0 1 2 2v3.3l1 1L22 8v8|M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2";
const SCREEN = "M3 4h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z|M8 21h8|M12 17v4|M9 10l3-3 3 3|M12 7v6";
const CHAT = "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z";
const HAND = "M18 11V6a2 2 0 0 0-4 0v5|M14 10V4a2 2 0 0 0-4 0v6|M10 10.5V6a2 2 0 0 0-4 0v8|M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15";
const BOARD = "M3 3h18v14H3z|M8 21l4-4 4 4|M7 8l3 3 4-4 3 3";
const SHRINK = "M4 14h6v6|M20 10h-6V4|M14 10l7-7|M3 21l7-7";
const GROW = "M15 3h6v6|M9 21H3v-6|M21 3l-7 7|M3 21l7-7";
const PAGE = "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z|M14 2v4a2 2 0 0 0 2 2h4|M10 9H8|M16 13H8|M16 17H8";
const PEOPLE = "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2|M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z|M22 21v-2a4 4 0 0 0-3-3.9|M16 3.1a4 4 0 0 1 0 7.8";
const SMILE = "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z|M8 14s1.5 2 4 2 4-2 4-2|M9 9h.01|M15 9h.01";
const DOTS = "M5 12h.01|M12 12h.01|M19 12h.01";
const PIN = "M12 17v5|M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9a2 2 0 0 1-1.1-1.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z";
const SPOT = "M3 4h18v12H3z|M12 7l1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.2-2.4 1.2.5-2.6-1.9-1.8 2.6-.4z|M8 20h8";
const REMOVE = "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2|M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z|M17 8l5 5|M22 8l-5 5";
const LEVEL = "M6 18v-4|M12 18V8|M18 18v-7";
/** What may be sent as a reaction: these, not any text. */
const REACTIONS = ["👍", "❤️", "👏", "😆", "😮"];
const LEAVE = "M10.7 13.3a16 16 0 0 0 3.4 2.6l1.3-1.3a2 2 0 0 1 2.1-.5 12.8 12.8 0 0 0 2.8.7 2 2 0 0 1 1.7 2v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3.2 4.2 2 2 0 0 1 5.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.9.7 2.8a2 2 0 0 1-.5 2.1L9 9.9|M22 2L2 22";

/** The speaker calls play through (a device id; "" for the system's), where the browser lets a page choose. */
const output = signal("");

/** A video, its stream set when it comes (and again when it changes). */
function Video({ stream, mirrored, muted, contain }: { stream: MediaStream | null; mirrored?: boolean; muted?: boolean; contain?: boolean }) {
  const [sink] = useSignal(output);
  const ref = React.useRef<HTMLVideoElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // A property, not the attribute: the attribute only says how a video starts.
    el.muted = !!muted;
    if (el.srcObject !== stream) el.srcObject = stream;
    if ("setSinkId" in el && (el as any).sinkId !== sink) (el as any).setSinkId(sink).catch(() => {});
  }, [stream, muted, sink]);
  return <video ref={ref} autoPlay playsInline className={`size-full ${contain ? "bg-black object-contain" : "object-cover"} ${mirrored ? "-scale-x-100" : ""}`} />;
}

/** Everyone on the stage, this person first. */
interface Seat {
  key: string;
  user: string;
  name: () => string;
  stream: () => MediaStream | null;
  mic: () => boolean;
  cam: () => boolean;
  screen: () => boolean;
  hand: () => boolean;
  peer?: Peer;
}

/** A call in a window over the page; closing it leaves the call. */
export function openCall(client: Sluurp, options: CallOptions): void {
  const w = { ...WORDS, ...options.words };
  const say = (text: string, ...args: string[]) => text.replace(/\{(\d)\}/g, (_, i) => args[Number(i)] ?? "");
  const nameOf = options.nameOf ?? ((u: string) => u);
  const me = (client as any).authStore?.record?.id as string;
  const pid = crypto.randomUUID();
  const { topic } = options;
  const expected = options.people?.filter(Boolean);

  const open = signal(true);
  const peers = signal<Peer[]>([]);
  const local = signal<MediaStream | null>(null);
  const mic = signal(true);
  const cam = signal(options.video !== false);
  const hand = signal(false);
  const sharing = signal(false);
  // The side panel: the chat, the people in the call, or none.
  const panel = signal<"" | "chat" | "people">("");
  const chatOpen = computed(() => panel() === "chat");
  const said = signal<Said[]>([]);
  const unread = signal(0);
  const draft = signal("");
  // Small: the window closed, the call going on in a corner, over whatever page is open.
  const small = signal(false);
  const pages = signal<{ id: string; name: string; url: string; by: string }[]>([]);
  const pageShared = (x: { id: string; name: string; url: string; by: string }) => {
    if (!pages.peek().some((y) => y.id === x.id)) pages.set([...pages.peek(), x]);
  };
  const room = signal<React.ReactNode>(null);
  const openChat = () => {
    panel.set(panel.peek() === "chat" ? "" : "chat");
    unread.set(0);
  };
  const openPeople = () => panel.set(panel.peek() === "people" ? "" : "people");
  // Who is on the stage: pinned here, or spotlit by the owner for everyone (a seat's key: "me" or a peer's id).
  const pinned = signal("");
  const spotlit = signal("");
  // Reactions floating up over a seat for a few seconds.
  const reactions = signal<{ id: string; key: string; e: string }[]>([]);
  const reacted = (key: string, e: string) => {
    const id = crypto.randomUUID();
    reactions.set([...reactions.peek(), { id, key, e }]);
    setTimeout(() => reactions.set(reactions.peek().filter((r) => r.id !== id)), 3200);
  };
  // How long the call has gone on, told every second.
  const began = Date.now();
  const now = signal(began);
  const clock = setInterval(() => now.set(Date.now()), 1000);
  const notice = signal("");
  if (options.chat) {
    const heard = () => {
      if (!chatOpen.peek()) unread.set(unread.peek() + 1);
    };
    Promise.resolve(options.chat(heard)).then((v) => room.set(v)).catch((e) => notice.set(String(e?.message ?? e)));
  }
  let screen: MediaStream | null = null;
  // The board: shown to everyone or no one, the newest word on it winning; built here the first time it shows.
  const boardOpen = signal(false);
  let boardAt = 0;
  let boardRef = "";
  const boardView = signal<React.ReactNode>(null);
  const failed = (error: unknown) => notice.set(String((error as Error)?.message ?? error));
  const showBoard = (on: boolean, at: number, ref: string) => {
    if (at < boardAt) return;
    boardAt = at;
    boardOpen.set(on);
    if (on && ref && ref !== boardRef && options.board) {
      boardRef = ref;
      boardView.set(null);
      Promise.resolve(options.board.show(ref)).then((v) => boardView.set(v)).catch(failed);
    }
  };
  let iceServers = options.iceServers ?? STUN;
  let left = false;

  const socket = (client as any).socket();
  const send = (event: string, data: Record<string, unknown>) => socket.emit(topic, event, { pid, ...data });
  let beat: ReturnType<typeof setInterval> | undefined;
  const track = (kind: "audio" | "video") => (kind === "video" && screen ? screen.getVideoTracks()[0] : local.peek()?.getTracks().find((t) => t.kind === kind)) ?? null;
  const state = () => JSON.stringify({ type: "state", mic: mic.peek(), cam: cam.peek(), hand: hand.peek(), screen: sharing.peek() });
  /** What is said before a person's channel is open: sent to them as it opens, not lost. */
  const waiting = new WeakMap<RTCDataChannel, string[]>();
  const tell = (text: string) =>
    peers.peek().forEach((p) => {
      if (p.chat.readyState === "open") p.chat.send(text);
      else if (p.chat.readyState === "connecting") waiting.set(p.chat, [...(waiting.get(p.chat) ?? []), text]);
    });

  const sign = async (desc: RTCSessionDescriptionInit, to: string) => {
    const { e2e } = await import("@sluurp/client/e2e");
    return e2e.sign(`${topic}|${desc.type}|${pid}|${to}|${fingerprints(desc.sdp)}`).catch(() => null);
  };
  const check = async (user: string, from: string, desc: RTCSessionDescriptionInit, sig: string | null) => {
    if (!sig) return "no" as const;
    const { e2e } = await import("@sluurp/client/e2e");
    return (await e2e.verify(user, `${topic}|${desc.type}|${from}|${pid}|${fingerprints(desc.sdp)}`, sig)) ? ("yes" as const) : ("bad" as const);
  };

  function peer(theirs: string, user: string): Peer {
    const known = peers.peek().find((p) => p.pid === theirs);
    if (known) return known;
    const pc = new RTCPeerConnection({ iceServers });
    const chat = pc.createDataChannel("chat", { negotiated: true, id: 0 });
    const p: Peer = {
      pid: theirs, user, pc, chat,
      stream: signal(null), verified: signal("checking"), mic: signal(true), cam: signal(true), hand: signal(false), screen: signal(false),
    };
    // One side offers, the other answers: the one whose id sorts first answers. Nothing after needs a new offer
    // (a shared screen swaps the track), so the two never offer at once.
    const polite = pid > theirs;
    let making = false;
    let ignoring = false;
    let answered = false;
    // Candidates that come while the description they belong to is still being checked: added once it is set.
    let early: RTCIceCandidateInit[] | null = [];
    // The offering side sets out what is sent; the other side sends on what it is offered.
    if (!polite) for (const kind of ["audio", "video"] as const) pc.addTransceiver(track(kind) ?? kind, { direction: "sendrecv" });
    pc.onnegotiationneeded = async () => {
      if (polite) return;
      try {
        making = true;
        await pc.setLocalDescription();
        send("sdp", { to: theirs, description: pc.localDescription!.toJSON(), sig: await sign(pc.localDescription!, theirs) });
      } finally {
        making = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => candidate && send("ice", { to: theirs, candidate: candidate.toJSON() });
    pc.ontrack = ({ track: t }) => {
      const tracks = [...(p.stream.peek()?.getTracks() ?? []).filter((x) => x.kind !== t.kind), t];
      p.stream.set(new MediaStream(tracks));
    };
    pc.onconnectionstatechange = () => !polite && pc.connectionState === "failed" && pc.restartIce();
    chat.onopen = () => {
      chat.send(state());
      if (boardAt) chat.send(JSON.stringify({ type: "board", open: boardOpen.peek(), at: boardAt, ref: boardRef }));
      if (muting.peek()) chat.send(JSON.stringify({ type: "mute-all", on: true }));
      if (options.owner === me && spotlit.peek()) chat.send(JSON.stringify({ type: "spotlight", key: spotlit.peek() === "me" ? pid : spotlit.peek() }));
      for (const x of pages.peek()) chat.send(JSON.stringify({ type: "page", id: x.id, name: x.name, url: x.url }));
      for (const said of waiting.get(chat) ?? []) chat.send(said);
      waiting.delete(chat);
    };
    chat.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.type === "state") {
        p.mic.set(!!m.mic);
        p.cam.set(!!m.cam);
        p.hand.set(!!m.hand);
        p.screen.set(!!m.screen);
      } else if (m.type === "page" && typeof m.id === "string" && typeof m.url === "string" && /^(#|\/|https?:)/.test(m.url)) {
        pageShared({ id: m.id, name: String(m.name ?? "").slice(0, 200), url: m.url, by: user });
      } else if (m.type === "board-ask") {
        // Asked for the board by another: made here, the owner's, and opened for everyone.
        if (options.owner === me && !boardOpen.peek()) void toggleBoard();
      } else if (m.type === "mute-all") {
        // Only from the owner, whose connection is the owner's: anybody else saying it is not heard.
        if (m.on && options.owner && user === options.owner && p.verified.peek() !== "no" && mic.peek()) {
          setMic(false);
          notice.set(say(w.mutedBy, nameOf(user)));
        }
      } else if (m.type === "mute-one" || m.type === "remove" || m.type === "spotlight") {
        // The owner's alone, as a mute for everyone is.
        if (!options.owner || user !== options.owner || p.verified.peek() === "no") return;
        if (m.type === "mute-one" && mic.peek()) {
          setMic(false);
          notice.set(say(w.mutedYou, nameOf(user)));
        } else if (m.type === "remove") {
          notice.set(say(w.removed, nameOf(user)));
          leave();
          open.set(false);
        } else if (m.type === "spotlight") {
          const key = String(m.key ?? "");
          spotlit.set(key === pid ? "me" : key);
        }
      } else if (m.type === "react" && typeof m.e === "string" && REACTIONS.includes(m.e)) {
        reacted(p.pid, m.e);
      } else if (m.type === "board") {
        showBoard(!!m.open, Number(m.at) || 0, String(m.ref ?? ""));
      } else if (m.type === "chat" && typeof m.text === "string") {
        said.set([...said.peek(), { id: crypto.randomUUID(), user, text: m.text.slice(0, 2000) }]);
        if (!chatOpen.peek()) unread.set(unread.peek() + 1);
      }
    };
    (p as any).negotiate = async (description: RTCSessionDescriptionInit, sig: string | null) => {
      const collision = description.type === "offer" && (making || pc.signalingState !== "stable");
      ignoring = !polite && collision;
      if (ignoring) return;
      const verdict = await check(user, theirs, description, sig);
      if (verdict === "bad") {
        notice.set(say(w.refused, nameOf(user)));
        drop(theirs);
        return;
      }
      if (p.verified.peek() !== "yes") p.verified.set(verdict);
      await pc.setRemoteDescription(description);
      for (const c of early ?? []) await pc.addIceCandidate(c).catch(() => {});
      early = null;
      if (description.type === "offer") {
        if (!answered) {
          answered = true;
          for (const t of pc.getTransceivers()) {
            const kind = t.receiver.track.kind as "audio" | "video";
            t.direction = "sendrecv";
            await t.sender.replaceTrack(track(kind));
          }
        }
        await pc.setLocalDescription();
        send("sdp", { to: theirs, description: pc.localDescription!.toJSON(), sig: await sign(pc.localDescription!, theirs) });
      }
    };
    (p as any).candidate = async (c: RTCIceCandidateInit) => {
      if (early) return void early.push(c);
      try {
        await pc.addIceCandidate(c);
      } catch (error) {
        if (!ignoring) throw error;
      }
    };
    peers.set([...peers.peek(), p]);
    return p;
  }

  function drop(theirs: string) {
    const p = peers.peek().find((x) => x.pid === theirs);
    if (!p) return;
    p.pc.close();
    peers.set(peers.peek().filter((x) => x !== p));
  }

  const welcome = (user: string | undefined) => !!user && (!expected || expected.includes(user));

  socket.on("emit", (m: { topic: string; event: string; from?: string; data: any }) => {
    const d = m.data ?? {};
    if (m.topic !== topic || !d.pid || d.pid === pid || !welcome(m.from)) return;
    if (d.to && d.to !== pid) return;
    const user = m.from!;
    if (m.event === "hello") {
      peer(d.pid, user);
      send("here", { to: d.pid });
    } else if (m.event === "here") peer(d.pid, user);
    else if (m.event === "sdp") (peer(d.pid, user) as any).negotiate(d.description, d.sig ?? null).catch(() => {});
    else if (m.event === "ice") (peer(d.pid, user) as any).candidate(d.candidate).catch(() => {});
    else if (m.event === "bye") drop(d.pid);
  });

  const start = async () => {
    try {
      const r = await (client as any).send("/relay/ice");
      if (Array.isArray(r?.iceServers)) iceServers = [...iceServers, ...r.iceServers];
    } catch {
      // No relay on this server: direct connections only.
    }
    try {
      local.set(await navigator.mediaDevices.getUserMedia({ audio: true, video: cam.peek() ? CAMERA : false }));
    } catch {
      try {
        local.set(await navigator.mediaDevices.getUserMedia({ audio: true }));
        cam.set(false);
      } catch {
        mic.set(false);
        cam.set(false);
        notice.set(w.noDevices);
      }
    }
    if (left) return local.peek()?.getTracks().forEach((t) => t.stop());
    // Said straight after joining, on the same socket, so it reaches the room; and again after a reconnect.
    socket.join(topic);
    send("hello", {});
    // Said to the topic now and every 10s, for whoever watches it without being in the call (a chat room's header):
    // that a call is on, and how this one is in it. Gone with "bye", or when it stops being said.
    const inCall = () => send("in-call", { kind: sharing.peek() ? "present" : cam.peek() ? "video" : "voice" });
    inCall();
    beat = setInterval(inCall, 10_000);
    socket.on("joined", () => send("hello", {}));
  };

  const swap = async (kind: "audio" | "video") => {
    for (const p of peers.peek()) {
      for (const t of p.pc.getTransceivers()) if (t.receiver.track.kind === kind) await t.sender.replaceTrack(track(kind));
    }
  };
  const setMic = (on: boolean) => {
    mic.set(on);
    local.peek()?.getAudioTracks().forEach((t) => (t.enabled = on));
    tell(state());
  };
  const toggleMic = () => {
    setMic(!mic.peek());
    if (mic.peek() && notice.peek() === say(w.mutedBy, nameOf(options.owner ?? ""))) notice.set("");
  };
  // On, everyone is muted, and so is each who joins after; off, newcomers are not. Nobody is unmuted by it.
  const muting = signal(false);
  const muteAll = () => {
    muting.set(!muting.peek());
    tell(JSON.stringify({ type: "mute-all", on: muting.peek() }));
  };
  const to = (key: string, m: object) => {
    const p = peers.peek().find((x) => x.pid === key);
    if (p?.chat.readyState === "open") p.chat.send(JSON.stringify(m));
  };
  const muteOne = (key: string) => to(key, { type: "mute-one" });
  const removeOne = (key: string) => {
    to(key, { type: "remove" });
    setTimeout(() => drop(key), 300);
  };
  const spotlight = (key: string) => {
    const next = spotlit.peek() === key ? "" : key;
    spotlit.set(next);
    tell(JSON.stringify({ type: "spotlight", key: next === "me" ? pid : next }));
  };
  const react = (e: string) => {
    reacted("me", e);
    tell(JSON.stringify({ type: "react", e }));
  };
  const toggleCam = async () => {
    const stream = local.peek();
    if (!cam.peek() && !stream?.getVideoTracks().length) {
      // A voice call turning its camera on: the camera asked for now, and sent from here on.
      try {
        const got = (await navigator.mediaDevices.getUserMedia({ video: CAMERA })).getVideoTracks()[0]!;
        local.set(new MediaStream([...(stream?.getTracks() ?? []), got]));
      } catch {
        return;
      }
      cam.set(true);
      await swap("video");
      return tell(state());
    }
    cam.set(!cam.peek());
    stream?.getVideoTracks().forEach((t) => (t.enabled = cam.peek()));
    tell(state());
  };
  const stopSharing = async () => {
    screen?.getTracks().forEach((t) => t.stop());
    screen = null;
    sharing.set(false);
    await swap("video");
    tell(state());
  };
  const toggleShare = async () => {
    if (sharing.peek()) return stopSharing();
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({ video: true });
    } catch {
      return;
    }
    screen.getVideoTracks()[0]!.onended = () => stopSharing();
    sharing.set(true);
    await swap("video");
    tell(state());
  };
  const toggleBoard = async () => {
    const on = !boardOpen.peek();
    let ref = boardRef;
    // Not made yet, and not ours to make: the owner's side makes it, if they are here.
    if (on && !ref && options.owner && options.owner !== me) {
      if (peers.peek().some((p) => p.user === options.owner)) tell(JSON.stringify({ type: "board-ask" }));
      else notice.set(say(w.boardOwner, nameOf(options.owner)));
      return;
    }
    if (on && !ref) {
      try {
        ref = await options.board!.make();
      } catch (error) {
        return failed(error);
      }
    }
    const at = Date.now();
    showBoard(on, at, ref);
    tell(JSON.stringify({ type: "board", open: on, at, ref }));
  };
  const shrink = () => {
    small.set(true);
    open.set(false);
  };

  // The machine's microphones, cameras and speakers, known again whenever one is plugged in or out.
  const devices = signal<MediaDeviceInfo[]>([]);
  const knowDevices = () => navigator.mediaDevices?.enumerateDevices?.().then((d) => devices.set(d)).catch(() => {});
  void knowDevices();
  navigator.mediaDevices?.addEventListener?.("devicechange", knowDevices);
  const using = (kind: "audio" | "video") => local.peek()?.getTracks().find((t) => t.kind === kind)?.getSettings().deviceId ?? "";
  const noise = signal(true);
  /** Another microphone or camera: its track in place of the old one, for this window and everyone in the call. */
  const useDevice = async (kind: "audio" | "video", deviceId: string) => {
    let got: MediaStreamTrack;
    try {
      const wanted = kind === "video" ? { ...CAMERA, deviceId: { exact: deviceId } } : { deviceId: { exact: deviceId }, noiseSuppression: noise.peek() };
      got = (await navigator.mediaDevices.getUserMedia({ [kind]: wanted }))[kind === "video" ? "getVideoTracks" : "getAudioTracks"]()[0]!;
    } catch {
      return;
    }
    const stream = local.peek();
    for (const t of stream?.getTracks().filter((t) => t.kind === kind) ?? []) t.stop();
    got.enabled = kind === "video" ? cam.peek() : mic.peek();
    local.set(new MediaStream([...(stream?.getTracks().filter((t) => t.kind !== kind) ?? []), got]));
    await swap(kind);
    void knowDevices();
  };
  const setNoise = (on: boolean) => {
    noise.set(on);
    local.peek()?.getAudioTracks().forEach((t) => t.applyConstraints({ noiseSuppression: on }).catch(() => {}));
  };
  const named = (d: MediaDeviceInfo, n: number) => d.label || `${d.kind === "videoinput" ? w.camera : d.kind === "audiooutput" ? w.speaker : w.microphone} ${n + 1}`;
  const canChooseSpeaker = "setSinkId" in HTMLMediaElement.prototype;

  // Everyone alike, or the one speaking large: who spoke last, the others in the strip.
  const layout = signal<"gallery" | "speaker">("gallery");
  const lastSpoke = signal("");
  const grow = () => {
    small.set(false);
    open.set(true);
  };
  const sharePage = async () => {
    try {
      const x = await options.pages!.pick();
      if (!x) return;
      pageShared({ ...x, by: me });
      tell(JSON.stringify({ type: "page", id: x.id, name: x.name, url: x.url }));
    } catch (error) {
      failed(error);
    }
  };
  /** A page shared: opened here, the call made small so it can be worked on. */
  const openPage = (url: string) => {
    shrink();
    location.assign(url);
  };
  const toggleHand = () => {
    hand.set(!hand.peek());
    tell(state());
  };
  const post = (event?: React.FormEvent) => {
    event?.preventDefault();
    const text = draft.peek().trim();
    if (!text) return;
    tell(JSON.stringify({ type: "chat", text }));
    said.set([...said.peek(), { id: crypto.randomUUID(), user: me, text }]);
    draft.set("");
  };

  const mine = computed(() => (sharing() && screen ? screen : local()));
  const self: Seat = { key: "me", user: me, name: () => w.you, stream: mine, mic, cam: () => cam() || sharing(), screen: sharing, hand };
  const seats = computed<Seat[]>(() => [
    self,
    ...peers().map((p) => ({ key: p.pid, user: p.user, name: () => nameOf(p.user), stream: p.stream, mic: p.mic, cam: () => p.cam() || p.screen(), screen: p.screen, hand: p.hand, peer: p })),
  ]);

  // Who is speaking: each seat's sound measured a few times a second, a ring round whoever is loud enough.
  const speaking = signal<Set<string>>(new Set());
  let audio: AudioContext | null = null;
  const meters = new Map<string, { stream: MediaStream; analyser: AnalyserNode }>();
  const stopMeters = effect(() => {
    for (const x of seats()) {
      const stream = x.key === "me" ? local() : x.stream();
      if (!stream?.getAudioTracks().length || meters.get(x.key)?.stream === stream) continue;
      audio ??= new AudioContext();
      const analyser = audio.createAnalyser();
      analyser.fftSize = 512;
      audio.createMediaStreamSource(stream).connect(analyser);
      meters.set(x.key, { stream, analyser });
    }
  });
  const samples = new Uint8Array(512);
  const listen = setInterval(() => {
    const loud = new Set<string>();
    for (const [key, { analyser }] of meters) {
      if (key === "me" ? !mic.peek() : !peers.peek().find((p) => p.pid === key)?.mic.peek()) continue;
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const v of samples) sum += (v - 128) ** 2;
      if (Math.sqrt(sum / samples.length) > 6) loud.add(key);
    }
    const was = speaking.peek();
    if (loud.size !== was.size || [...loud].some((k) => !was.has(k))) speaking.set(loud);
    const other = [...loud].find((k) => k !== "me");
    if (other && other !== lastSpoke.peek()) lastSpoke.set(other);
  }, 200);

  // The stage: the board, a shared screen, the owner's spotlight, the one pinned here; else everyone alike.
  const shown = computed(() => {
    if (boardOpen()) return "board";
    const sharer = seats().find((x) => x.screen())?.key;
    if (sharer) return sharer;
    const keys = new Set(seats().map((x) => x.key));
    if (spotlit() && keys.has(spotlit())) return spotlit();
    if (pinned() && keys.has(pinned())) return pinned();
    if (layout() === "speaker" && seats().length > 1) return keys.has(lastSpoke()) ? lastSpoke() : (seats().find((x) => x.key !== "me")?.key ?? "");
    return "";
  });
  const elapsed = computed(() => {
    const t = Math.floor((now() - began) / 1000);
    const two = (n: number) => String(n).padStart(2, "0");
    return t >= 3600 ? `${Math.floor(t / 3600)}:${two(Math.floor(t / 60) % 60)}:${two(t % 60)}` : `${two(Math.floor(t / 60))}:${two(t % 60)}`;
  });

  // Drawn in a root of its own, over the page: the window, or the call made small in a corner. Its ids
  // prefixed, so none is the same as one of the app's (a dialog would be named for another's title).
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host, { identifierPrefix: "call-" });

  const leave = () => {
    if (left) return;
    left = true;
    send("bye", {});
    clearInterval(beat);
    for (const p of peers.peek()) p.pc.close();
    peers.set([]);
    local.peek()?.getTracks().forEach((t) => t.stop());
    screen?.getTracks().forEach((t) => t.stop());
    removeEventListener("pagehide", leave);
    navigator.mediaDevices?.removeEventListener?.("devicechange", knowDevices);
    clearInterval(clock);
    clearInterval(listen);
    stopMeters();
    audio?.close().catch(() => {});
    small.set(false);
    open.set(false);
    // After the window's closing has played.
    setTimeout(() => {
      root.unmount();
      host.remove();
    }, 300);
    setTimeout(() => socket.close(), 200);
    options.onLeave?.();
  };
  addEventListener("pagehide", leave);

  if (options.present) toggleShare().finally(start);
  else void start();

  const call: Call = {
    w, say, nameOf, me, options, open, small, peers, local, mic, cam, hand, sharing, panel, chatOpen, said, unread, draft, pages, room,
    reactions, notice, boardOpen, boardView, muting, pinned, spotlit, layout, devices, noise, speaking, seats, shown, elapsed,
    canChooseSpeaker, using, useDevice, setNoise, named, openChat, openPeople, toggleHand, toggleBoard, sharePage, toggleCam, toggleMic,
    toggleShare, shrink, grow, leave, react, post, muteAll, muteOne, removeOne, spotlight, openPage,
  };
  root.render(<CallView call={call} />);
  // The reactions' rise and fade, once per page.
  if (!document.getElementById("sluurp-react-style")) {
    document.head.append(Object.assign(document.createElement("style"), {
      id: "sluurp-react-style",
      textContent: "@keyframes sluurp-react { 0% { opacity: 0; transform: translateY(12px) scale(.6) } 15% { opacity: 1; transform: translateY(0) scale(1.1) } 80% { opacity: 1; transform: translateY(-40px) scale(1) } 100% { opacity: 0; transform: translateY(-60px) scale(.9) } }",
    }));
  }
}

/** What the window draws from: the call's state and what can be done in it. */
interface Call {
  w: typeof WORDS;
  say: (text: string, ...args: string[]) => string;
  nameOf: (user: string) => string;
  me: string;
  options: CallOptions;
  open: Signal<boolean>;
  small: Signal<boolean>;
  peers: Signal<Peer[]>;
  local: Signal<MediaStream | null>;
  mic: Signal<boolean>;
  cam: Signal<boolean>;
  hand: Signal<boolean>;
  sharing: Signal<boolean>;
  panel: Signal<"" | "chat" | "people">;
  chatOpen: () => boolean;
  said: Signal<Said[]>;
  unread: Signal<number>;
  draft: Signal<string>;
  pages: Signal<{ id: string; name: string; url: string; by: string }[]>;
  room: Signal<React.ReactNode>;
  reactions: Signal<{ id: string; key: string; e: string }[]>;
  notice: Signal<string>;
  boardOpen: Signal<boolean>;
  boardView: Signal<React.ReactNode>;
  muting: Signal<boolean>;
  pinned: Signal<string>;
  spotlit: Signal<string>;
  layout: Signal<"gallery" | "speaker">;
  devices: Signal<MediaDeviceInfo[]>;
  noise: Signal<boolean>;
  speaking: Signal<Set<string>>;
  seats: () => Seat[];
  shown: () => string;
  elapsed: () => string;
  canChooseSpeaker: boolean;
  using: (kind: "audio" | "video") => string;
  useDevice: (kind: "audio" | "video", id: string) => Promise<void>;
  setNoise: (on: boolean) => void;
  named: (d: MediaDeviceInfo, n: number) => string;
  openChat: () => void;
  openPeople: () => void;
  toggleHand: () => void;
  toggleBoard: () => Promise<void>;
  sharePage: () => Promise<void>;
  toggleCam: () => Promise<void>;
  toggleMic: () => void;
  toggleShare: () => Promise<void>;
  shrink: () => void;
  grow: () => void;
  leave: () => void;
  react: (e: string) => void;
  post: (event?: React.FormEvent) => void;
  muteAll: () => void;
  muteOne: (key: string) => void;
  removeOne: (key: string) => void;
  spotlight: (key: string) => void;
  openPage: (url: string) => void;
}

const initials = (name: string) => name.split(/\s+/).map((x) => x[0] ?? "").join("").slice(0, 2).toUpperCase();

function Badge({ d, label }: { d: string; label?: string }) {
  return <span className="rounded-md bg-black/60 p-1 text-white [&_svg]:size-3" aria-label={label}><Icon d={d} /></span>;
}

/** Where a reaction rises on a tile: its own place across it, a little higher or lower, a little turned; the same for
 * its whole flight, from its id. */
function spot(id: string): React.CSSProperties {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  const at = (shift: number) => ((h >>> shift) & 255) / 255;
  return { left: `${12 + at(0) * 76}%`, bottom: `${at(8) * 28}px`, rotate: `${(at(16) - 0.5) * 24}deg` };
}

/** One person's tile: their video, or their initials; what they show (muted, a hand, speaking, reactions). */
function Tile({ call: c, seat: x, main = false }: { call: Call; seat: Seat; main?: boolean }) {
  const [stream] = useSignal(x.stream);
  const [camOn] = useSignal(x.cam);
  const [micOn] = useSignal(x.mic);
  const [hand] = useSignal(x.hand);
  const [screen] = useSignal(x.screen);
  // With who is in the call: this person's own name and standing read no signal of their own.
  const [name] = useSignal(() => (c.peers(), x.name()));
  const [speaks] = useSignal(() => c.speaking().has(x.key));
  const [mine] = useSignal(() => c.reactions().filter((r) => r.key === x.key));
  const [sharing] = useSignal(c.sharing);
  const [verified] = useSignal(() => (c.peers(), x.peer?.verified() ?? "yes"));
  return (
    <div className={`relative min-h-0 min-w-0 overflow-hidden rounded-lg bg-muted ring-offset-2 ring-offset-background transition-shadow duration-150 ${speaks ? "ring-2 ring-primary" : ""}`}>
      <Video stream={stream} mirrored={x.key === "me" && !sharing} muted={x.key === "me"} contain={screen} />
      {!camOn && (
        <div className="absolute inset-0 grid place-items-center bg-muted">
          <span className={`grid place-items-center rounded-full bg-background font-medium text-muted-foreground ${main ? "size-20 text-2xl" : "size-12 text-sm"}`}>{initials(name)}</span>
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-10 top-0 text-3xl" aria-live="polite">
        {mine.map((r) => (
          <span key={r.id} className="absolute -translate-x-1/2" style={spot(r.id)}>
            <span className="inline-block animate-[sluurp-react_3.2s_ease-out_forwards] motion-reduce:animate-none">{r.e}</span>
          </span>
        ))}
      </div>
      <div className="absolute inset-x-2 bottom-2 flex min-w-0 items-center gap-1.5">
        <span className="truncate rounded-md bg-black/60 px-2 py-0.5 text-xs text-white">{name}</span>
        {speaks && <Badge d={LEVEL} label={c.w.speaking} />}
        {!micOn && <Badge d={MIC_OFF} />}
        {hand && <span className="rounded-md bg-amber-400 p-1 text-black [&_svg]:size-3" aria-label={c.w.hand}><Icon d={HAND} /></span>}
        {verified === "no" && (
          <Tip label={c.w.unverifiedSays}>
            <span className="rounded-md bg-black/60 px-1.5 py-0.5 text-xs text-amber-300" tabIndex={0}>{c.w.unverified}</span>
          </Tip>
        )}
      </div>
    </div>
  );
}

/**
 * A tool of the bar: its icon over a short name, the full one read out. On a phone only the tools a call needs at hand
 * stay in the bar (`phone`); the others are in More.
 */
const Tool = React.forwardRef<HTMLButtonElement, { label: string; d: string; onClick?: () => void; on?: boolean; count?: number; short?: string; phone?: boolean } & React.ComponentProps<typeof Button>>(
  function Tool({ label, d, onClick, on, count, short, phone, className, ...rest }, ref) {
    return (
      <Button
        ref={ref}
        variant="ghost"
        className={`relative h-auto min-w-14 shrink-0 flex-col gap-1 px-2 py-1.5 text-xs font-normal aria-pressed:bg-accent [&_svg]:size-5 ${phone ? "" : "max-md:hidden"} ${className ?? ""}`}
        aria-label={label}
        aria-pressed={on === undefined ? undefined : on}
        onClick={onClick}
        {...rest}
      >
        <Icon d={d} />
        <span className="max-md:sr-only" aria-hidden="true">{short ?? label}</span>
        {!!count && count > 0 && (
          <span className="absolute right-1.5 top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] text-primary-foreground tabular-nums">{count}</span>
        )}
      </Button>
    );
  },
);

/** A person in the People panel: who, whether they speak, and what may be done about them. */
function PersonRow({ call: c, seat: x }: { call: Call; seat: Seat }) {
  const [speaks] = useSignal(() => c.speaking().has(x.key));
  const [name] = useSignal(() => (c.peers(), x.name()));
  const [hand] = useSignal(x.hand);
  const [micOn] = useSignal(x.mic);
  const [pinned] = useSignal(c.pinned);
  const [spotlit] = useSignal(c.spotlit);
  const isOwner = !!c.options.owner && c.options.owner === c.me;
  return (
    <li className="flex min-w-0 items-center gap-2.5 py-1.5">
      <span className={`grid size-8 shrink-0 place-items-center rounded-full bg-muted text-xs font-medium ${speaks ? "ring-2 ring-primary" : ""}`}>{initials(x.user === c.me ? c.nameOf(c.me) : name)}</span>
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-sm">{x.key === "me" ? `${c.nameOf(c.me)} (${c.w.you})` : name}</span>
        {x.user === c.options.owner && <span className="text-xs text-muted-foreground">{c.w.organizer}</span>}
      </span>
      {hand && <span className="text-amber-500 [&_svg]:size-4" aria-label={c.w.hand}><Icon d={HAND} /></span>}
      <span className="text-muted-foreground [&_svg]:size-4" aria-label={micOn ? c.w.mic : c.w.unmute}><Icon d={micOn ? MIC : MIC_OFF} /></span>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`${c.w.more}: ${name}`} />}>
          <Icon d={DOTS} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => c.pinned.set(pinned === x.key ? "" : x.key)}>
            <Icon d={PIN} />
            {pinned === x.key ? c.w.unpin : c.w.pin}
          </DropdownMenuItem>
          {isOwner && (
            <DropdownMenuItem onClick={() => c.spotlight(x.key)}>
              <Icon d={SPOT} />
              {spotlit === x.key ? c.w.stopSpotlight : c.w.spotlight}
            </DropdownMenuItem>
          )}
          {isOwner && x.peer && (
            <>
              <DropdownMenuItem disabled={!micOn} onClick={() => c.muteOne(x.key)}>
                <Icon d={MIC_OFF} />
                {c.w.muteOne}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => c.removeOne(x.key)}>
                <Icon d={REMOVE} />
                {c.w.remove}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** A device chooser beside the camera or the microphone. */
function DeviceMenu({ call: c, kind }: { call: Call; kind: "audio" | "video" }) {
  const [devices] = useSignal(c.devices);
  const [sink] = useSignal(output);
  const [noise] = useSignal(c.noise);
  const list = (k: MediaDeviceKind) => devices.filter((d) => d.kind === k && d.deviceId !== "communications");
  const label = (d: MediaDeviceInfo, n: number) => (d.deviceId === "default" ? `${c.w.defaultDevice}: ${c.named(d, n).replace(/^Default - /, "")}` : c.named(d, n));
  const chosen = (now: string, list: MediaDeviceInfo[]) => now || (list.some((d) => d.deviceId === "default") ? "default" : "");
  const inputs = list(kind === "video" ? "videoinput" : "audioinput");
  const outputs = list("audiooutput");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" data-split="menu" className="h-auto self-stretch px-0.5 max-md:hidden [&_svg]:size-3.5" aria-label={c.say(c.w.devices, kind === "video" ? c.w.camera : c.w.microphone)} />}>
        <Icon d={CHEVRON} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{kind === "video" ? c.w.camera : c.w.microphone}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={chosen(c.using(kind), inputs)} onValueChange={(id) => void c.useDevice(kind, String(id))}>
            {inputs.map((d, n) => <DropdownMenuRadioItem key={d.deviceId} value={d.deviceId}>{label(d, n)}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        {kind === "audio" && c.canChooseSpeaker && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>{c.w.speaker}</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={chosen(sink, outputs)} onValueChange={(id) => output.set(id === "default" ? "" : String(id))}>
                {outputs.map((d, n) => <DropdownMenuRadioItem key={d.deviceId} value={d.deviceId}>{label(d, n)}</DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </>
        )}
        {kind === "audio" && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem checked={noise} onCheckedChange={(on) => c.setNoise(!!on)}>{c.w.noise}</DropdownMenuCheckboxItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The call's window, or, made small, the call in a corner over the app. */
function CallView({ call: c }: { call: Call }) {
  const { w, options } = c;
  const [open] = useSignal(c.open);
  const [small] = useSignal(c.small);
  const [elapsed] = useSignal(c.elapsed);
  const [hand] = useSignal(c.hand);
  const [mic] = useSignal(c.mic);
  const [cam] = useSignal(c.cam);
  const [sharing] = useSignal(c.sharing);
  const [panel] = useSignal(c.panel);
  const [unread] = useSignal(c.unread);
  const [seats] = useSignal(c.seats);
  const [peers] = useSignal(c.peers);
  const [boardOpen] = useSignal(c.boardOpen);
  const [boardView] = useSignal(c.boardView);
  const [shown] = useSignal(c.shown);
  const [layout] = useSignal(c.layout);
  const [notice] = useSignal(c.notice);
  const [pages] = useSignal(c.pages);
  const [room] = useSignal(c.room);
  const [said] = useSignal(c.said);
  const [draft] = useSignal(c.draft);
  const [muting] = useSignal(c.muting);
  const canShare = "getDisplayMedia" in (navigator.mediaDevices ?? {});
  const isOwner = !!options.owner && options.owner === c.me;
  const n = seats.length + (peers.length ? 0 : 1);
  const columns = { wide: n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4, narrow: n <= 2 ? 1 : 2 };
  const sidePanel = "flex max-h-[40dvh] min-h-48 flex-col gap-2 md:max-h-full md:w-72";
  const title = options.title ?? w.call;
  const waiting = <p className="grid min-h-0 place-items-center rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">{w.waiting}</p>;
  const seat = (key: string) => seats.find((x) => x.key === key);

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !next && !c.small.peek() && c.shrink()}>
        <DialogContent className="sm:max-w-6xl" showCloseButton={false}>
          <DialogTitle className="sr-only">{title}</DialogTitle>
          <header className="-mt-1 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 pr-8">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <h2 className="truncate text-base font-medium">{title}</h2>
              <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{elapsed}</span>
            </div>
            <nav className="flex max-w-full items-center gap-0.5 max-md:w-full max-md:justify-between" aria-label={title}>
              <Tool label={w.chat} d={CHAT} onClick={c.openChat} on={panel === "chat"} count={unread} phone />
              <Tool label={w.people} d={PEOPLE} onClick={c.openPeople} on={panel === "people"} count={seats.length} phone />
              <Tool label={hand ? w.lowerHand : w.hand} d={HAND} onClick={c.toggleHand} on={hand} />
              <span className="max-md:hidden">
                <Popover>
                  <PopoverTrigger render={<Tool label={w.react} d={SMILE} />} />
                  <PopoverContent side="bottom" className="flex w-auto gap-1 p-2">
                    {REACTIONS.map((e) => (
                      <Button key={e} variant="ghost" size="icon-lg" className="text-2xl" aria-label={e} onClick={() => c.react(e)}>{e}</Button>
                    ))}
                  </PopoverContent>
                </Popover>
              </span>
              {options.board && <Tool label={w.board} d={BOARD} onClick={() => void c.toggleBoard()} on={boardOpen} />}
              {options.pages && <Tool label={w.sharePage} d={PAGE} onClick={() => void c.sharePage()} />}
              <DropdownMenu>
                <DropdownMenuTrigger render={<Tool label={w.more} d={DOTS} phone />} />
                <DropdownMenuContent align="end" className="min-w-52">
                  {/* On a phone, the tools the bar has no room for. */}
                  <div className="md:hidden">
                    <DropdownMenuItem onClick={c.toggleHand}><Icon d={HAND} />{hand ? w.lowerHand : w.hand}</DropdownMenuItem>
                    {options.board && <DropdownMenuItem onClick={() => void c.toggleBoard()}><Icon d={BOARD} />{boardOpen ? w.closeBoard : w.board}</DropdownMenuItem>}
                    {options.pages && <DropdownMenuItem onClick={() => void c.sharePage()}><Icon d={PAGE} />{w.sharePage}</DropdownMenuItem>}
                    {canShare && <DropdownMenuItem onClick={() => void c.toggleShare()}><Icon d={SCREEN} />{sharing ? w.stopSharing : w.share}</DropdownMenuItem>}
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>{w.react}</DropdownMenuLabel>
                      {REACTIONS.map((e) => <DropdownMenuItem key={e} onClick={() => c.react(e)}>{e}</DropdownMenuItem>)}
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                  </div>
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{w.view}</DropdownMenuLabel>
                    <DropdownMenuRadioGroup value={layout} onValueChange={(v) => c.layout.set(v as "gallery" | "speaker")}>
                      <DropdownMenuRadioItem value="gallery">{w.gallery}</DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="speaker">{w.speakerView}</DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <span className="mx-1 h-8 w-px shrink-0 bg-border max-md:hidden" aria-hidden="true" />
              <SplitButton>
                <Tool data-split="main" label={cam ? w.cameraOff : w.cameraOn} d={cam ? CAM : CAM_OFF} onClick={() => void c.toggleCam()} on={!cam} short={w.camera} phone />
                <DeviceMenu call={c} kind="video" />
              </SplitButton>
              <SplitButton>
                <Tool data-split="main" label={mic ? w.mute : w.unmute} d={mic ? MIC : MIC_OFF} onClick={c.toggleMic} on={!mic} short={w.mic} phone />
                <DeviceMenu call={c} kind="audio" />
              </SplitButton>
              {canShare && <Tool label={sharing ? w.stopSharing : w.share} d={SCREEN} onClick={() => void c.toggleShare()} on={sharing} short={w.shareShort} />}
              <Button variant="destructive" className="ml-1 h-auto min-w-14 shrink-0 flex-col gap-1 px-3 py-1.5 text-xs font-normal [&_svg]:size-5" aria-label={w.leave} onClick={c.leave}>
                <Icon d={LEAVE} />
                <span className="max-md:sr-only" aria-hidden="true">{w.leave}</span>
              </Button>
              <Button variant="ghost" size="icon-sm" className="ml-1 shrink-0 self-start text-muted-foreground" aria-label={w.minimize} onClick={c.shrink}>
                <Icon d={SHRINK} />
              </Button>
            </nav>
          </header>
          <div className="grid min-h-0 gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
            <div className={`min-h-0 ${pages.length || notice ? "h-[min(64dvh,calc(100dvh-17.5rem))]" : "h-[min(70dvh,calc(100dvh-14rem))]"}`}>
              {shown ? (
                // The people in a strip across the top, what is shown under it, as large as there is room.
                <div className="grid size-full grid-rows-[5.5rem_minmax(0,1fr)] gap-2">
                  <div className="flex min-w-0 gap-2 overflow-x-auto">
                    {seats.filter((x) => x.key !== shown).map((x) => (
                      <div key={x.key} className="grid w-36 shrink-0"><Tile call={c} seat={x} /></div>
                    ))}
                  </div>
                  {shown === "board" ? (
                    <div className="grid min-h-0 overflow-hidden rounded-lg border bg-background">{boardView}</div>
                  ) : seat(shown) ? (
                    <Tile call={c} seat={seat(shown)!} main />
                  ) : null}
                </div>
              ) : (
                <div
                  className="grid size-full auto-rows-[minmax(0,1fr)] gap-2 grid-cols-[repeat(var(--narrow),minmax(0,1fr))] sm:grid-cols-[repeat(var(--wide),minmax(0,1fr))]"
                  style={{ "--wide": columns.wide, "--narrow": columns.narrow } as React.CSSProperties}
                >
                  {seats.map((x) => <Tile key={x.key} call={c} seat={x} />)}
                  {peers.length === 0 && waiting}
                </div>
              )}
            </div>
            {/* Kept while hidden, so it goes on hearing what is said and the button can count it. */}
            {options.chat && <div className={`max-h-[40dvh] min-h-48 flex-col md:max-h-[min(70dvh,calc(100dvh-14rem))] md:w-72 ${panel === "chat" ? "flex" : "hidden"}`}>{room}</div>}
            {panel === "chat" && !options.chat && (
              <form className={sidePanel} onSubmit={c.post}>
                <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
                  {said.map((m) => (
                    <p key={m.id} className="text-sm [overflow-wrap:anywhere]">
                      <span className="font-medium">{m.user === c.me ? w.you : c.nameOf(m.user)}</span> {m.text}
                    </p>
                  ))}
                </div>
                <div className="flex gap-2">
                  <Input value={draft} onChange={(e) => c.draft.set(e.currentTarget.value)} placeholder={w.message} aria-label={w.message} className="flex-1" />
                  <Button type="submit">{w.send}</Button>
                </div>
              </form>
            )}
            {panel === "people" && (
              <section className={sidePanel} aria-label={w.people}>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">{c.say(w.inCall, String(seats.length))}</h3>
                  {isOwner && <Button size="sm" variant="outline" aria-pressed={muting} className="aria-pressed:bg-accent" onClick={c.muteAll}>{w.muteAll}</Button>}
                </div>
                <ul className="min-h-0 flex-1 overflow-y-auto">
                  {seats.map((x) => <PersonRow key={x.key} call={c} seat={x} />)}
                </ul>
              </section>
            )}
          </div>
          {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
          {pages.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {pages.map((x) => (
                <li key={x.id} className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border bg-muted/40 py-1 pl-2.5 pr-1 text-sm">
                  <span className="shrink-0 text-muted-foreground [&_svg]:size-4"><Icon d={PAGE} /></span>
                  <span className="min-w-0 truncate font-medium">{x.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground max-sm:hidden">{c.say(w.shared, x.by === c.me ? w.you : c.nameOf(x.by))}</span>
                  <Button size="xs" variant="outline" onClick={() => c.openPage(x.url)}>{w.open}</Button>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
      {small && (
        // The call made small: in a corner, over the app, the people in it and the few controls a call needs then.
        <section className="fixed bottom-4 right-4 z-50 grid w-72 gap-2 rounded-xl border bg-background p-2 shadow-lg max-sm:inset-x-4 max-sm:w-auto" aria-label={title}>
          <div className="grid h-36 auto-rows-[minmax(0,1fr)] grid-cols-2 gap-1.5">
            {seats.slice(0, 4).map((x) => <Tile key={x.key} call={c} seat={x} />)}
          </div>
          <div className="flex items-center justify-center gap-1.5">
            <Button variant="outline" size="icon-lg" className="rounded-full aria-pressed:bg-secondary" aria-label={mic ? w.mute : w.unmute} aria-pressed={!mic} onClick={c.toggleMic}><Icon d={mic ? MIC : MIC_OFF} /></Button>
            <Button variant="outline" size="icon-lg" className="rounded-full aria-pressed:bg-secondary" aria-label={cam ? w.cameraOff : w.cameraOn} aria-pressed={!cam} onClick={() => void c.toggleCam()}><Icon d={cam ? CAM : CAM_OFF} /></Button>
            <Button variant="outline" size="icon-lg" className="rounded-full" aria-label={w.restore} onClick={c.grow}><Icon d={GROW} /></Button>
            <Button variant="destructive" size="icon-lg" className="rounded-full" aria-label={w.leave} onClick={c.leave}><Icon d={LEAVE} /></Button>
          </div>
        </section>
      )}
    </>
  );
}
