"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import { say } from "./say";

/** Something short that shows up after a tap, read out too. A `status` that arrives along with its words often is not. */
export function Aloud(props: ComponentProps<"p">) {
  const p = useRef<HTMLParagraphElement>(null);
  const said = useRef("");
  useEffect(() => {
    const text = p.current!.textContent;
    if (text !== said.current) say(text);
    said.current = text;
  });
  return <p ref={p} {...props} />;
}
