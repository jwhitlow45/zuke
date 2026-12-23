"use client";

/**
 * Picture in picture: the system shows the video in a small window of its own,
 * over other apps. Safari on an iPhone has it under older names. A Zuke on the
 * iPhone's home screen does not get it at all: iOS says yes there and then does
 * nothing (WebKit bug 303885).
 */

type AppleVideo = HTMLVideoElement & { webkitPresentationMode?: string; webkitSupportsPresentationMode?: (mode: string) => boolean; webkitSetPresentationMode?: (mode: string) => void };

const PIP = "picture-in-picture";
const onHomeScreen = () => (navigator as Navigator & { standalone?: boolean }).standalone === true;

export const hasSystemWindow = (video: AppleVideo) => !onHomeScreen() && (Boolean(document.pictureInPictureEnabled) || Boolean(video.webkitSupportsPresentationMode?.(PIP)));

export const inSystemWindow = (video: AppleVideo) => document.pictureInPictureElement === video || video.webkitPresentationMode === PIP;

export function toggleSystemWindow(video: AppleVideo): void {
  const inside = inSystemWindow(video);
  if (document.pictureInPictureEnabled) void (inside ? document.exitPictureInPicture() : video.requestPictureInPicture()).catch(() => {});
  else video.webkitSetPresentationMode?.(inside ? "inline" : PIP);
}

/** Calls back when the video goes into a window of its own, and when it comes back. */
export function onSystemWindow(video: AppleVideo, listen: (inside: boolean) => void): () => void {
  const events = ["enterpictureinpicture", "leavepictureinpicture", "webkitpresentationmodechanged"];
  const changed = () => listen(inSystemWindow(video));
  for (const name of events) video.addEventListener(name, changed);
  return () => { for (const name of events) video.removeEventListener(name, changed); };
}
