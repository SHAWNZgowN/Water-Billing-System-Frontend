import { render, waitFor } from "@testing-library/react-native";
import { Text } from "react-native";
import { AuthProvider, useAuth } from "@/lib/auth/AuthProvider";
import { apiClient } from "@/lib/api/client";

jest.mock("@/lib/api/client", () => {
  class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  }
  return {
    ApiError,
    apiClient: {
      setSessionExpiredHandler: jest.fn(),
      restoreSession: jest.fn(),
      signIn: jest.fn(),
      signOut: jest.fn(),
    },
  };
});

function Probe() {
  const { status, message } = useAuth();
  return <Text>{`status=${status} message=${message ?? ""}`}</Text>;
}

describe("AuthProvider session restore", () => {
  it("stays signed in with an offline notice when restore hits a network failure", async () => {
    (apiClient.restoreSession as jest.Mock).mockRejectedValue(
      new TypeError("Network request failed")
    );

    const screen = await render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText(/status=signed-in/)).toBeTruthy());
    expect(screen.getByText(/Working offline/)).toBeTruthy();
  });

  it("signs out when there is no stored session", async () => {
    (apiClient.restoreSession as jest.Mock).mockResolvedValue(false);

    const screen = await render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText(/status=signed-out/)).toBeTruthy());
    expect(screen.queryByText(/Working offline/)).toBeNull();
  });
});
