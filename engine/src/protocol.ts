import type { Dir } from "./geometry.ts";

/** Physical pixels per CSS pixel of the top frame, and how far it is panned. */
export interface View {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface VideoState {
  playing: boolean;
  loading: boolean;
  encrypted: boolean;
  ended: boolean;
  muted: boolean;
  time: number;
  /** 0 for live streams and videos that have not loaded yet. */
  duration: number;
  width: number;
  height: number;
  /** Address of the media, often a blob that only this page can read. */
  src: string;
}

/** One item of a native home row. */
export interface Card {
  link: string;
  label: string;
  image: string | null;
}

/** Selectors for one row, see PageRow in cli/src/profile.ts. */
export interface RowQuery {
  items: string;
  link: string;
  label: string;
  image?: string;
}

/** Page to shell. Any page script can send these, so none may be privileged. */
export type ToShell =
  | { t: "hello"; id: string }
  | { t: "tap"; id: string; x: number; y: number; view: View }
  /** Rest the mouse here, so hover menus and hover previews open. */
  | { t: "hover"; id: string; x: number; y: number; view: View }
  /** Focus moves into a frame. With `press`, OK was already pressed for what is in there. `watch`: see "expect". */
  | { t: "enter"; id: string; child: string; x: number; y: number; dir: Dir; press: boolean; watch: boolean; view: View }
  | { t: "exit"; id: string; dir: Dir }
  /** A text field gained or lost the cursor. */
  | { t: "text"; id: string; editing: boolean }
  /** Answer to the Back key: did the page have something to close? */
  | { t: "back"; id: string; handled: boolean }
  /** A key arrived but this frame had nothing to act on. */
  | { t: "idle"; id: string; why: string }
  | { t: "video"; id: string; state: VideoState | null }
  /** Cards found, in the order the rows were asked for. */
  | { t: "rows"; id: string; found: Card[][] };

/** Shell to page. */
export type ToPage =
  | { t: "key"; k: Dir | "ok" | "back" }
  | { t: "enter"; dir: Dir; press?: boolean; watch?: boolean }
  /** This page was opened to watch something: wait for its player. `ok` when OK was already pressed. */
  | { t: "expect"; ok: boolean }
  | { t: "fullscreen"; on: boolean }
  | { t: "rows"; rows: RowQuery[] }
  | { t: "media"; cmd: "toggle" | "play" | "pause" }
  | { t: "media"; cmd: "seek"; by: number }
  | { t: "media"; cmd: "seekTo"; to: number };
