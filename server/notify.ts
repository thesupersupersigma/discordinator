// Windows toast through the built-in PowerShell, no dependencies. The text is fixed per alert kind, so
// nothing anyone wrote on Discord ever reaches a command line.
import { spawn } from "node:child_process";
import type { Alert } from "../shared/types.ts";

// no quotes, < or & in these: they go straight into the script's XML string
const TEXT: Record<Alert["kind"], string> = {
  pressing: "People are pressing it about being a bot. The AI is paused there.",
  question: "Someone is asking if it is a bot. The AI is still on there.",
  crisis: "Possible crisis message. The reply is waiting for you in Drafts.",
  minor: "Someone says they are under 18.",
  dm: "Someone sent a DM and DMs are off for this run.",
  filter: "The filter dropped an AI reply.",
  loop: "This looks like another bot, or the AI hit its rate cap. The AI is paused there.",
};

const script = (text: string) => `
$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
$x = New-Object Windows.Data.Xml.Dom.XmlDocument
$x.LoadXml('<toast scenario="reminder"><visual><binding template="ToastGeneric"><text>discordinator needs you</text><text>${text}</text></binding></visual><actions><action activationType="system" arguments="dismiss" content="OK"/></actions></toast>')
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show((New-Object Windows.UI.Notifications.ToastNotification $x))
`;

const last = new Map<Alert["kind"], number>();

export function notify(kind: Alert["kind"]) {
  if (process.platform !== "win32" || Date.now() - (last.get(kind) ?? 0) < 5000) return; // the banner shows every alert, toasts needn't pile up
  last.set(kind, Date.now());
  spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script(TEXT[kind])], { stdio: "ignore", windowsHide: true }).on("error", () => {});
}
