/**
 * Motion tokens (Emil Kowalski's values): a strong ease-out for anything entering, a strong
 * ease-in-out for things moving on screen, and one spring for indicators that follow a choice.
 * Keep every animation on these so the app moves with one personality: crisp, never bouncy.
 */
export const EASE_OUT = [0.23, 1, 0.32, 1] as const;
export const EASE_IN_OUT = [0.77, 0, 0.175, 1] as const;
export const SPRING = { type: "spring", duration: 0.45, bounce: 0.12 } as const;
