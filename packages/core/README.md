# @ownables/core

Core Ownables domain types and runtime services.

## Install

```bash
yarn add @ownables/core
```

## Main exports

- Interfaces: `AnchorProvider`, `StateStore`, `PackageAssetIO`, `RuntimeSourceProvider`, `RuntimeRPCProvider`
- Services: `AnchorValidationService`, `EventChainService`, `OwnableService`, `ProgressService`, `PublicEventReplayService`, `ReplayAuthorityService`, `WorkerRPC`, `PollingService` (legacy)
- Utility: `calculateOwnablePackageCid` and `OwnablePackageCidEntry`, available exclusively from `@ownables/core/utils`
- Types: `TypedPackage`, `TypedOwnableInfo`, `OwnableRuntime`, `MessageInfo`, `SIWE`, `Archive`, `Replay`, and related runtime types

## Quick start

```ts
import {
  EventChainService,
  AnchorValidationService,
  OwnableService,
  PublicEventReplayService,
  type AnchorProvider,
  type StateStore,
  type PackageAssetIO,
  type RuntimeSourceProvider,
  type RuntimeRPCProvider,
} from "@ownables/core";

const stateStore: StateStore = /* your implementation */;
const anchorProvider: AnchorProvider = /* your implementation */;
const packageAssetIO: PackageAssetIO = /* your implementation */;
const runtimeSource: RuntimeSourceProvider = /* your platform provider */;
const runtimeRpc: RuntimeRPCProvider = /* your platform provider */;

const anchorValidation = new AnchorValidationService(anchorProvider);
const replay = new PublicEventReplayService();
const chains = new EventChainService(stateStore, anchorProvider, anchorValidation);
const ownables = new OwnableService({
  stateStore,
  eventChains: chains,
  anchorProvider,
  packages: packageAssetIO,
  runtimeSource,
  runtimeRpc,
  replay,
});
```

## Notes

- `PackageAssetIO` is responsible for loading package assets such as `ownable_bg.wasm`.
- Anchor providers may accept optional anchor tx options on `submitAnchors()`, including EVM `value`.
- Dynamic ownables using `ownable-std` v0.8 are expected to expose the split runtime ABI: `register`, `ingest`, and `encode_public_event`.
- `OwnableService.consume()` replays cross-ownable semantic events through `ingest()`.
- `OwnableService.emitPublicEvent()` encodes the ownable-defined payload, submits `emitPublicEvent()` on Anchor, then immediately replays the canonical on-chain event locally through `register()`.
- `PollingService`/Relay flows are still available but legacy.

## NFT contract calls

`NftFlowService` reads the contract ABI through its `packages` dependency. The
package's `contract-actions.json` names the ABI asset in `abi`, declares a `mint`
function and maps widget action names to contract functions in `actions`.
Every declaration targets `bound_nft`. Arguments select a named widget input
or the bound `nft.id`. The adapter matches the function signature against the
packaged ABI and validates argument types before constructing the transaction.

For a payable function, the adapter looks in the package ABI for `quote` followed
by the capitalized function name. The quote takes the same arguments and caller,
must be view or pure, and returns one `uint256` ETH amount. A matching quote with
an incompatible signature or a failed quote stops execution. Without a quote,
the transaction value is zero. Nonpayable functions send zero ETH without
requesting a quote. Explicit `payment.quote` declarations remain supported as a
fallback for older packages and custom mappings without a conventional quote.

`NftChainAdapter.execute` returns every canonical public event for the bound
NFT and subject from the receipt. `NftFlowService` replays these events together
through `registerPublicEvents`. The flow also supports calls emitting no public
events. Mint functions are package-declared and their ERC-721 receipt and holder
are verified after execution.

New ABI-bearing packages bind the NFT network and collection through their
`package.json` metadata. Both creation and import reject an init message that
supplies a different binding. Older signature-only declarations remain readable
for existing packages.

## Development

```bash
yarn workspace @ownables/core run build
yarn workspace @ownables/core run typecheck
```

NFT deployment and genesis verification happen at forging and explicit import
(`NftFlowService.verifyImport`). The verified collection/issuer/genesis binding
and deployment block are stored in `nft-verifications`. Reading NFT ownership
through `state` does not repeat those deployment checks. Callers must validate
new imports before installing them. Contract actions and transfers always read
current ownership again before submitting a transaction.
