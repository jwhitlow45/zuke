"use client";

import { useEffect, useState } from "react";
import { C } from "@/lib/theme";
import { Aloud } from "./Aloud";

/** For whatever changes the icon. An iPhone keeps the one an app was added with. `standalone` only exists there, and says whether Zuke was opened from the home screen. */
export function HomeScreenNote() {
  const [shown, setShown] = useState(false);
  useEffect(() => setShown((navigator as { standalone?: boolean }).standalone === true), []);
  return shown && <Aloud style={{ fontSize: 13, color: C.muted, marginTop: 6 }}>To update the Home{"\u00a0"}Screen icon, remove Zuke and add it{"\u00a0"}again.</Aloud>;
}
