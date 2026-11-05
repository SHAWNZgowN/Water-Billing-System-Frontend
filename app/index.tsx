import { useState } from "react";
import { TextInput, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useAuth } from "@/lib/auth/AuthProvider";

export default function Login() {
  const { signIn, message, clearMessage } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    if (!username.trim() || !password || submitting) return;
    setSubmitting(true);
    await signIn({ username: username.trim(), password });
    setSubmitting(false);
  };

  return (
    <View className="flex-1 justify-center gap-4 bg-background px-6">
      <Text variant="h1" className="text-foreground">Water Billing</Text>
      <Text className="text-center text-muted">Meter Reader sign in</Text>
      <TextInput
        accessibilityLabel="Username"
        autoCapitalize="none"
        autoCorrect={false}
        className="h-12 rounded-md border border-border bg-card px-4 text-foreground"
        onChangeText={(value) => { setUsername(value); clearMessage(); }}
        onSubmitEditing={submit}
        placeholder="Username"
        placeholderTextColor="#718198"
        returnKeyType="next"
        textContentType="username"
        value={username}
      />
      <TextInput
        accessibilityLabel="Password"
        className="h-12 rounded-md border border-border bg-card px-4 text-foreground"
        onChangeText={(value) => { setPassword(value); clearMessage(); }}
        onSubmitEditing={submit}
        placeholder="Password"
        placeholderTextColor="#718198"
        returnKeyType="go"
        secureTextEntry
        textContentType="password"
        value={password}
      />
      {message ? <Text accessibilityRole="alert" className="text-center text-destructive">{message}</Text> : null}
      <Button accessibilityLabel="Sign in" disabled={submitting || !username.trim() || !password} onPress={submit}>
        <Text>{submitting ? "Signing in…" : "Sign in"}</Text>
      </Button>
    </View>
  );
}
