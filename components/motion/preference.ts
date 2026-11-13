import { useReducedMotion } from "react-native-reanimated";

/**
 * OS reduce-motion preference as reanimated reads it. Isolated in its own
 * module so tests can mock the preference without mocking all of reanimated.
 */
export const useMotionReduced = useReducedMotion;
