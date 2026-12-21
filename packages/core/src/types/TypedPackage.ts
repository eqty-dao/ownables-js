export interface TypedPackageCapabilities {
  isDynamic: boolean;
  hasMetadata: boolean;
  hasWidgetState: boolean;
  hasAttachments: boolean;
  isClosable: boolean;
  isConsumable: boolean;
  isConsumer: boolean;
  isTransferable: boolean;
}

import type { NftContractActions } from "./Nft.js";

export interface TypedPackage extends TypedPackageCapabilities {
  contractActions?: NftContractActions;
  title: string;
  detail?: unknown;
  name: string;
  version?: string;
  ownablesAbi?: string;
  wireFormat?: string;
  description?: string;
  cid: string;
  chain?: unknown;
  isNotLocal?: boolean;
  uniqueMessageHash?: string;
  versions: Array<{ date: Date; cid: string; uniqueMessageHash?: string }>;
  keywords?: string[];
}

export interface TypedPackageStub {
  title: string;
  name: string;
  description?: string;
  keywords?: string[];
  stub: true;
  isNotLocal?: boolean;
}
