// 差し替えるファイルが、元のファイルと同じ使い方のままかを型検査で確かめる。実行はしない。
import type * as config from "../src/server/config";
import type * as formStore from "../src/server/form-store";
import * as webConfig from "./config";
import * as webFormStore from "./form-store";
import * as webPdfjsFiles from "./pdfjs-files";
import * as webPhoto from "./photo";
import * as webPlatform from "./platform";

webConfig satisfies Pick<typeof config, "createAiModel" | "createModel" | "describeReader">;
webFormStore satisfies Pick<typeof formStore, "deleteForm" | "listForms" | "loadFormTemplate" | "loadLayout" | "loadSamplePhoto" | "saveForm">;
webPdfjsFiles satisfies typeof import("../src/components/register/pdfjs-files");
webPhoto satisfies typeof import("../src/reader/photo");
webPlatform satisfies typeof import("../src/components/platform");
