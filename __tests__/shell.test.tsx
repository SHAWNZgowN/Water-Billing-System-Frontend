import { render } from "@testing-library/react-native";
import Login from "@/app/index";

describe("app shell", () => {
  it("renders the login placeholder", async () => {
    const screen = await render(<Login />);

    expect(screen.getByText("Water Billing")).toBeTruthy();
    expect(screen.getByText(/Login/)).toBeTruthy();
  });
});
