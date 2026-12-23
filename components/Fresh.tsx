"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { onStartOver } from "./tabs";

/** The page as it first opens, again each time its own tab is tapped. */
export function Fresh({ children }: { children: ReactNode }) {
  const [times, setTimes] = useState(0);
  useEffect(() => onStartOver(() => setTimes((n) => n + 1)), []);
  return <Fragment key={times}>{children}</Fragment>;
}
