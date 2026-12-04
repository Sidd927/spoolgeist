import { IconInfo } from "./icons.js";

/**
 * The demo's standing disclosure, shown above the content on every route (the footer is hidden in the
 * workspace, so this strip is the one place every screen states the scope).
 */
export function DemoStrip() {
  return (
    <aside className="demo-strip" aria-label="About this demo">
      <IconInfo />
      <p><strong>Demo workspace.</strong> Synthetic printouts only. Not a medical device. AI drafts are recorded real model responses, replayed with no live AI calls. Everything runs in your browser.</p>
    </aside>
  );
}
