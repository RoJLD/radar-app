// @hub/web-kit/ai: the app server's AI entry, the artifact runtime's sample contract (ADR-027). No Node import:
// Workers takes it. The Claude CLI runner and the brain's usage guard, which spawn programs, are in ./ai/node.
export * from "./contract.ts";
export * from "./cap.ts";
export * from "./runner.ts";
export * from "./handler.ts";
export * from "./providers.ts";
export { memoryVault, settingIn, type AiVault } from "./setting.ts";
export * from "./choice.ts";
