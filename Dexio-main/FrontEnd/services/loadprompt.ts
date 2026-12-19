//FrontEnd/services/loadprompt.ts
import { Asset } from "expo-asset";

export async function loadPrompt(): Promise<string> {
  const asset = Asset.fromModule(require("../prompts/systemprompt.md"));
  await asset.downloadAsync();
  const response = await fetch(asset.localUri || "");
  return await response.text();
}