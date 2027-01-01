"use client";

import { LARGEST_PICTURE, LONGEST_SIDE, type PictureRow } from "@/lib/pictureText";
import { api } from "./api";

/** Has the server read the text in a picture: the frame a video stopped at, a screenshot, or a page of a manga. */

/** How sharp it is sent, and how sharp when that is too much. */
const SHARP = 0.92, LESS_SHARP = 0.7;

/** What is on screen now, to show and to send. What it is copied from can go on, and the outlines still fit. */
export function copyOf(what: CanvasImageSource, width: number, height: number): HTMLCanvasElement {
  const share = Math.min(1, LONGEST_SIDE / Math.max(width, height)), canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [Math.max(1, Math.round(width * share)), Math.max(1, Math.round(height * share))];
  canvas.getContext("2d")!.drawImage(what, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function readText(canvas: HTMLCanvasElement, signal: AbortSignal): Promise<PictureRow[]> {
  const jpeg = (sharp: number) => new Promise<Blob>((done, fail) => canvas.toBlob((made) => (made ? done(made) : fail(new Error("This browser could not copy the picture."))), "image/jpeg", sharp));
  let sent = await jpeg(SHARP);
  if (sent.size > LARGEST_PICTURE) sent = await jpeg(LESS_SHARP);
  return (await api<{ rows: PictureRow[] }>("picture", { raw: sent, signal })).rows;
}
