// Minimal reanimated mock for Jest: the official `react-native-reanimated/mock`
// pulls in native worklets, which fail under jest-expo on Reanimated 4.
// Covers exactly what components/motion uses; animations resolve instantly so
// tests assert final states.
jest.mock("react-native-reanimated", () => {
  const { View, ScrollView, Text, Image, FlatList } = require("react-native");

  const identity = (value) => value;
  const chainable = {
    duration: () => chainable,
    delay: () => chainable,
    easing: () => chainable,
    reduceMotion: () => chainable,
    build: () => () => ({}),
    getReduceMotion: () => "system",
    getDuration: () => 300,
  };

  return {
    __esModule: true,
    default: {
      View,
      ScrollView,
      Text,
      Image,
      FlatList,
      createAnimatedComponent: identity,
      addWhitelistedUIProps: identity,
      addWhitelistedNativeProps: identity,
    },
    Easing: {
      out: identity,
      in: identity,
      cubic: identity,
      bezier: identity,
      linear: identity,
      ease: identity,
    },
    ReduceMotion: { System: "system", Never: "never", Always: "always" },
    FadeIn: chainable,
    FadeOut: chainable,
    FadeInDown: chainable,
    FadeOutDown: chainable,
    useSharedValue: (initial) => ({ value: initial }),
    useAnimatedStyle: (factory) => factory(),
    useReducedMotion: () => false,
    withTiming: (target) => target,
    withDelay: (_delay, animation) => animation,
    withSpring: (target) => target,
    withSequence: (target) => target,
    cancelAnimation: () => {},
  };
});
