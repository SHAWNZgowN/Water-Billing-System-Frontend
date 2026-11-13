import { Children, useLayoutEffect, useState, type ReactNode } from "react";
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  FadeOut as ReanimatedFadeOut,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { MOTION_DURATION, MOTION_EASING, MOTION_STAGGER, type MotionDuration } from "./tokens";
import { useMotionReduced } from "./preference";

/**
 * App-owned motion primitives, built on react-native-reanimated only. All are
 * state-driven and interruptible: re-assigning an animation cancels the
 * obsolete one toward the newest state. Dialogs, sheets and overlays added
 * later should compose these instead of introducing new animation code.
 */

type MotionProps = {
  duration?: MotionDuration;
  delay?: number;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  testID?: string;
};

const timingConfig = (duration: MotionDuration) => ({
  duration: MOTION_DURATION[duration],
  easing: MOTION_EASING,
});

/** Entrance fade. Reduced motion keeps the fade but collapses delays. */
export function FadeIn({ duration = "standard", delay = 0, style, children, testID }: MotionProps) {
  const reduced = useMotionReduced();
  const opacity = useSharedValue(1);
  useLayoutEffect(() => {
    opacity.value = 0;
    opacity.value = withDelay(
      reduced ? 0 : delay,
      withTiming(1, timingConfig(reduced ? "fast" : duration))
    );
  }, [delay, duration, opacity, reduced]);
  const animated = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View testID={testID} style={[style, animated]}>
      {children}
    </Animated.View>
  );
}

/** Exit fade, applied automatically when the view leaves the tree. */
export function FadeOut({ duration = "standard", style, children, testID }: MotionProps) {
  return (
    <Animated.View
      testID={testID}
      style={style}
      exiting={ReanimatedFadeOut.duration(MOTION_DURATION[duration]).easing(MOTION_EASING)}
    >
      {children}
    </Animated.View>
  );
}

/**
 * Entrance slide (opacity + one-axis translate). Reduced motion drops the
 * movement and keeps only the minimal opacity transition.
 */
export function SlideIn({
  direction = "up",
  distance = 12,
  duration = "standard",
  delay = 0,
  style,
  children,
  testID,
}: MotionProps & { direction?: "up" | "down" | "left" | "right"; distance?: number }) {
  const reduced = useMotionReduced();
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const opacity = useSharedValue(1);
  useLayoutEffect(() => {
    const config = timingConfig(reduced ? "fast" : duration);
    const step = reduced ? 0 : distance * (direction === "down" || direction === "right" ? -1 : 1);
    x.value = reduced ? 0 : direction === "left" || direction === "right" ? step : 0;
    y.value = reduced ? 0 : direction === "up" || direction === "down" ? step : 0;
    opacity.value = 0;
    x.value = withDelay(reduced ? 0 : delay, withTiming(0, config));
    y.value = withDelay(reduced ? 0 : delay, withTiming(0, config));
    opacity.value = withDelay(reduced ? 0 : delay, withTiming(1, config));
  }, [delay, direction, distance, duration, opacity, reduced, x, y]);
  const animated = useAnimatedStyle(() =>
    reduced
      ? { opacity: opacity.value }
      : {
          opacity: opacity.value,
          transform: [{ translateX: x.value }, { translateY: y.value }],
        }
  );
  return (
    <Animated.View testID={testID} style={[style, animated]}>
      {children}
    </Animated.View>
  );
}

/**
 * Press feedback: a restrained scale-down while pressed. Reduced motion:
 * no scale at all. Kept as a wrapper so the pressable itself stays a plain
 * RN Pressable (className/styling untouched).
 */
export function PressScale({
  amount = 0.98,
  style,
  children,
  testID,
  ...pressable
}: Omit<PressableProps, "style" | "testID"> & {
  amount?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const reduced = useMotionReduced();
  const [pressed, setPressed] = useState(false);
  const scale = useSharedValue(1);
  useLayoutEffect(() => {
    scale.value = withTiming(pressed && !reduced ? amount : 1, timingConfig("fast"));
  }, [amount, pressed, reduced, scale]);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Animated.View testID={testID} style={reduced ? style : [style, animated]}>
      <Pressable
        {...pressable}
        onPressIn={(event) => {
          setPressed(true);
          pressable.onPressIn?.(event);
        }}
        onPressOut={(event) => {
          setPressed(false);
          pressable.onPressOut?.(event);
        }}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

/** Fades a status label in when its value changes; the text stays rendered. */
export function StatusTransition({
  value,
  duration = "fast",
  style,
  children,
  testID,
}: MotionProps & { value: string | number }) {
  const reduced = useMotionReduced();
  const opacity = useSharedValue(1);
  useLayoutEffect(() => {
    if (reduced) return;
    opacity.value = 0;
    opacity.value = withTiming(1, timingConfig(duration));
  }, [duration, opacity, reduced, value]);
  const animated = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View testID={testID} style={[style, animated]}>
      {children}
    </Animated.View>
  );
}

/** Stagger delay for the item at index, capped so long lists finish quickly. */
export function staggerDelay(
  index: number,
  step = MOTION_STAGGER.step,
  cap = MOTION_STAGGER.cap
): number {
  return Math.min(index * step, cap);
}

/**
 * Capped entrance stagger for a list. Pass enabled=false to render children
 * unchanged — the worklist uses this so background refreshes, focus returns
 * and drill-down back-navigation never replay the entrance.
 */
export function Stagger({
  enabled = true,
  step = MOTION_STAGGER.step,
  cap = MOTION_STAGGER.cap,
  children,
}: {
  enabled?: boolean;
  step?: number;
  cap?: number;
  children?: ReactNode;
}) {
  const reduced = useMotionReduced();
  if (!enabled || reduced) return <>{children}</>;
  return (
    <>
      {Children.map(children, (child, index) =>
        child == null ? (
          child
        ) : (
          <FadeIn delay={staggerDelay(index, step, cap)} duration="fast">
            {child}
          </FadeIn>
        )
      )}
    </>
  );
}
