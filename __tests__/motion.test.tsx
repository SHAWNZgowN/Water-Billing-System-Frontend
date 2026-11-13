import { render, fireEvent } from "@testing-library/react-native";
import { Text } from "@/components/ui/text";
import {
  FadeIn,
  PressScale,
  SlideIn,
  Stagger,
  StatusTransition,
  staggerDelay,
} from "@/components/motion";
import { MOTION_DURATION, MOTION_STAGGER } from "@/components/motion/tokens";

let mockReduced = false;
jest.mock("@/components/motion/preference", () => ({
  useMotionReduced: () => mockReduced,
}));

beforeEach(() => {
  mockReduced = false;
});

function flatten(style: unknown): object[] {
  if (style == null) return [];
  if (Array.isArray(style)) return style.flatMap(flatten);
  return [style as object];
}

const hasTransform = (element: { props: Record<string, unknown> }) =>
  flatten(element.props.style).some((entry) => entry != null && "transform" in entry);

describe("motion tokens", () => {
  it("uses the motion contract durations", () => {
    expect(MOTION_DURATION).toEqual({ fast: 140, standard: 200, slow: 300 });
  });

  it("caps stagger delays so long lists finish quickly", () => {
    expect(staggerDelay(0)).toBe(0);
    expect(staggerDelay(3)).toBe(3 * MOTION_STAGGER.step);
    expect(staggerDelay(99)).toBe(MOTION_STAGGER.cap);
  });
});

describe("primitives render their final state", () => {
  it("FadeIn leaves its content visible", async () => {
    const screen = await render(
      <FadeIn>
        <Text>Ready</Text>
      </FadeIn>
    );
    expect(screen.getByText("Ready")).toBeTruthy();
  });

  it("Stagger shows every item", async () => {
    const screen = await render(
      <Stagger>
        <Text>One</Text>
        <Text>Two</Text>
        <Text>Three</Text>
      </Stagger>
    );
    expect(screen.getByText("One")).toBeTruthy();
    expect(screen.getByText("Two")).toBeTruthy();
    expect(screen.getByText("Three")).toBeTruthy();
  });

  it("Stagger disabled renders children unchanged", async () => {
    const screen = await render(
      <Stagger enabled={false}>
        <Text>One</Text>
        <Text>Two</Text>
      </Stagger>
    );
    expect(screen.getByText("One")).toBeTruthy();
    expect(screen.getByText("Two")).toBeTruthy();
  });

  it("StatusTransition keeps the newest label readable", async () => {
    const Host = ({ status }: { status: string }) => (
      <StatusTransition value={status}>
        <Text>status: {status}</Text>
      </StatusTransition>
    );
    const screen = await render(<Host status="queued" />);
    expect(screen.getByText("status: queued")).toBeTruthy();
    await screen.rerender(<Host status="conflict" />);
    expect(screen.getByText("status: conflict")).toBeTruthy();
    expect(screen.queryByText("status: queued")).toBeNull();
  });

  it("PressScale keeps the press working", async () => {
    const onPress = jest.fn();
    const screen = await render(
      <PressScale testID="card" onPress={onPress}>
        <Text>Card</Text>
      </PressScale>
    );
    expect(hasTransform(screen.getByTestId("card"))).toBe(true);
    fireEvent.press(screen.getByText("Card"));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("SlideIn animates opacity and transform with normal motion", async () => {
    const screen = await render(
      <SlideIn testID="slide">
        <Text>Panel</Text>
      </SlideIn>
    );
    expect(screen.getByText("Panel")).toBeTruthy();
    expect(hasTransform(screen.getByTestId("slide"))).toBe(true);
  });
});

describe("reduced motion", () => {
  beforeEach(() => {
    mockReduced = true;
  });

  it("SlideIn keeps opacity only, dropping the movement", async () => {
    const screen = await render(
      <SlideIn testID="slide">
        <Text>Panel</Text>
      </SlideIn>
    );
    expect(screen.getByText("Panel")).toBeTruthy();
    expect(hasTransform(screen.getByTestId("slide"))).toBe(false);
  });

  it("PressScale never scales", async () => {
    const onPress = jest.fn();
    const screen = await render(
      <PressScale testID="card" onPress={onPress}>
        <Text>Card</Text>
      </PressScale>
    );
    fireEvent.press(screen.getByText("Card"));
    expect(hasTransform(screen.getByTestId("card"))).toBe(false);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("Stagger still renders every item, unanimated", async () => {
    const screen = await render(
      <Stagger>
        <Text>One</Text>
        <Text>Two</Text>
      </Stagger>
    );
    expect(screen.getByText("One")).toBeTruthy();
    expect(screen.getByText("Two")).toBeTruthy();
  });

  it("StatusTransition updates the label with no animation", async () => {
    const Host = ({ status }: { status: string }) => (
      <StatusTransition value={status}>
        <Text>status: {status}</Text>
      </StatusTransition>
    );
    const screen = await render(<Host status="queued" />);
    await screen.rerender(<Host status="needs_attention" />);
    expect(screen.getByText("status: needs_attention")).toBeTruthy();
  });
});
