/** Those to tell when something changes that is kept outside of React, in the form `useSyncExternalStore` asks for. */
export function hearers() {
  let all: (() => void)[] = [];
  return {
    listen: (hear: () => void) => {
      all = [...all, hear];
      return () => { all = all.filter((h) => h !== hear); };
    },
    tell: () => { for (const hear of all) hear(); },
  };
}
