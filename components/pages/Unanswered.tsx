"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ICON } from "../Icon";
import { Filling } from "../Lively";
import { Action } from "../Tools";
import { Empty } from "../ui";

/** Seconds before each try. YouTube rarely fails twice, and someone who left the page open should not go on asking. */
const PAUSES = [2, 5, 15, 30];

/** For a video YouTube did not answer about: asks again by itself, a few times. */
export function Unanswered() {
  const router = useRouter();
  const [tries, setTries] = useState(0);
  const pause = PAUSES[tries];
  useEffect(() => {
    if (pause === undefined) return;
    const next = setTimeout(() => { setTries((n) => n + 1); router.refresh(); }, pause * 1000);
    return () => clearTimeout(next);
  }, [pause, router]);
  if (pause !== undefined) return <Filling size={56} label="YouTube did not answer. Trying again" />;
  return (
    <div style={{ display: "grid", gap: 10, justifyItems: "start" }}>
      <Empty>YouTube does not answer about this video right{"\u00a0"}now.</Empty>
      <Action icon={ICON.again} onClick={() => setTries(0)}>Try{"\u00a0"}again</Action>
    </div>
  );
}
