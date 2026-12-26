// Checked by the compiler only: the web version must offer everything the interface imports.
import type * as tauriFeatures from "./tauri/features";
import type * as tauriRoot from "./tauri/Root";
import type * as tauriSync from "./tauri/sync";
import type * as tauriSystem from "./tauri/system";
import type * as webFeatures from "./web/features";
import type * as webRoot from "./web/Root";
import type * as webSync from "./web/sync";
import type * as webSystem from "./web/system";

type Offers<Web extends Tauri, Tauri> = Web;

export type Parity = [
  Offers<typeof webFeatures, typeof tauriFeatures>,
  Offers<typeof webRoot, typeof tauriRoot>,
  Offers<typeof webSync, Pick<typeof tauriSync, "useSync">>,
  Offers<typeof webSystem, typeof tauriSystem>,
];
