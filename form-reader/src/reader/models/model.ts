import type { ModelInput } from "../prompt";
import type { ReaderInfo } from "../types";

/** AIの呼び出し口。接続先を増やすときは、これを満たすアダプターを models/ に足す。 */
export interface FormReadingModel {
  readonly mode: ReaderInfo["mode"];
  readonly modelId: string | null;
  /** 返却されたJSONの文字列をそのまま返す。失敗したら ReadError を投げる。 */
  read(input: ModelInput, options: { signal?: AbortSignal }): Promise<string>;
}
