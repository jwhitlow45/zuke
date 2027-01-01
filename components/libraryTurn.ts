"use client";

import { useSyncExternalStore } from "react";
import { hearers } from "./hearers";

/** What was watched, saved, or logged shows in several places of the library, and each of them asks for itself. */

const { listen, tell } = hearers();
let turn = 0;
/** Something was marked, taken off a list, or logged, so what shows such things asks again. */
export const libraryChanged = () => { turn++; tell(); };
/** Goes up with every such change. */
export const useLibraryTurn = () => useSyncExternalStore(listen, () => turn, () => 0);
