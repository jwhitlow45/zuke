"use client";

import { useCallback, useState, type ReactNode } from "react";

/** The browser may find out that a picture is missing before this page listens for it. */
export function useMissing() {
  const [missing, setMissing] = useState(false);
  const ref = useCallback((img: HTMLImageElement | null) => { if (img?.complete && !img.naturalWidth) setMissing(true); }, []);
  return { missing, watch: { ref, onError: () => setMissing(true) } };
}

function Drawn({ src, width, height, instead }: { src: string; width?: number; height?: number; instead: ReactNode }) {
  const { missing, watch } = useMissing();
  return missing ? instead : <img {...watch} src={src} alt="" loading="lazy" width={width} height={height} />;
}

/** A picture beside a title that says the same. Where one is missing, what lies behind it shows, or `instead`, and no broken image. */
export const Decoration = ({ instead = null, ...picture }: { src: string; width?: number; height?: number; instead?: ReactNode }) => <Drawn key={picture.src} {...picture} instead={instead} />;
