import { Redirect } from "expo-router";

/** Password and personal details live on Profile. */
export default function SettingsScreen() {
  return <Redirect href="/profile" />;
}
