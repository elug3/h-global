import type { Config } from "@react-router/dev/config";

// Server-rendered so a later task can call YouTube from this process.
// The source tree stays under src/.
export default { ssr: true, appDirectory: "src" } satisfies Config;
