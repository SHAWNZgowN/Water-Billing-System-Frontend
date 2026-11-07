import { render } from "@testing-library/react-native";
import Login from "@/app/index";

jest.mock("@/lib/auth/AuthProvider", () => ({
  useAuth: () => ({
    signIn: jest.fn(),
    signOut: jest.fn(),
    message: null,
    clearMessage: jest.fn(),
  }),
}));

describe("app shell", () => {
  it("renders the login screen", async () => {
    const screen = await render(<Login />);

    expect(screen.getByText("Water Billing")).toBeTruthy();
    expect(screen.getByText(/Meter Reader sign in/)).toBeTruthy();
  });
});
