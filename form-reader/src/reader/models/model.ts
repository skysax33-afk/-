import type { ModelInput } from "../prompt";
import type { AiUsage, ReaderInfo } from "../types";

export interface ModelOutput {
  /** 返却されたJSONの文字列。中身の検証は呼び出し元が行う */
  text: string;
  /** この呼び出しの使用量。AIを呼ばないモックでは null */
  usage: AiUsage | null;
}

/** AIの呼び出し口。接続先を増やすときは、これを満たすアダプターを models/ に足す。 */
export interface FormReadingModel {
  readonly mode: ReaderInfo["mode"];
  readonly modelId: string | null;
  /** 失敗したら ReadError を投げる。 */
  read(input: ModelInput, options: { signal?: AbortSignal }): Promise<ModelOutput>;
}
