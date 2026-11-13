import { Easing } from "react-native-reanimated";

/**
 * Motion contract timing tokens. Every primitive shares these durations and a
 * single restrained ease-out curve, and animates opacity/transform only.
 */
export const MOTION_DURATION = {
  fast: 140,
  standard: 200,
  slow: 300,
} as const;

export type MotionDuration = keyof typeof MOTION_DURATION;

export const MOTION_EASING = Easing.out(Easing.cubic);

/** Entrance stagger: 40ms per item, capped so long lists never feel slow. */
export const MOTION_STAGGER = { step: 40, cap: 240 };
