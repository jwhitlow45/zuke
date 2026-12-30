import { cancelReload } from "./components/reload";
import { unlockOnFirstTap } from "./components/useLockedSound";
import { waitForZuke } from "./components/waitForZuke";

unlockOnFirstTap();
waitForZuke();

export const onRouterTransitionStart = cancelReload;
